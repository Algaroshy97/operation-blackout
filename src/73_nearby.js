// ============ NEARBY 1v1 — two browser peers, no signaling server =============
const NEARBY_PROTOCOL = 'ob-nearby-1';
const NEARBY_CODE_MAX = 12288;
let nearbySession = null;
const nearEl = id => lanEl('nearby-' + id);
const nearShow = (id, show) => { nearEl(id).hidden = !show; };
const nearStatus = text => { nearEl('status').textContent = text; };

function nearbyCandidate(line) {
  // Exchange only host UDP candidates. No STUN, TURN, or external HTTP requests.
  return /^a=candidate:\S+ 1 udp \d+ [\da-f.:]+ \d+ typ host(?: |$)/i.test(line) ||
    /^a=candidate:\S+ 1 udp \d+ [\w-]+\.local \d+ typ host(?: |$)/i.test(line);
}

function nearbySdp(sdp, isLocal) {
  const lines = sdp.split(/\r?\n/);
  if (sdp.length > 8192 || !sdp.startsWith('v=0\r\n') ||
      lines.filter(line => line.startsWith('m=')).length !== 1 ||
      !lines.some(line => /^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(line))) {
    throw new Error('Invalid duel description.');
  }
  const candidates = lines.filter(line => line.startsWith('a=candidate:'));
  const usable = candidates.filter(nearbyCandidate);
  if (!usable.length) throw new Error('No local peer address. Check Wi-Fi and browser local network permissions.');
  if (!isLocal && candidates.length !== usable.length) throw new Error('Only local peer candidates are supported.');
  return lines.filter(line => !line.startsWith('a=candidate:') || nearbyCandidate(line)).join('\r\n');
}

function nearbyEncode(description) {
  return 'OB1' + (description.type === 'offer' ? 'I' : 'R') + '.' + btoa(nearbySdp(description.sdp, true));
}

function nearbyDecode(text, type) {
  const prefix = type === 'offer' ? 'OB1I.' : 'OB1R.';
  const code = text.trim();
  if (code.length > NEARBY_CODE_MAX || !code.startsWith(prefix) || !/^[A-Za-z0-9+/]+=*$/.test(code.slice(prefix.length))) {
    throw new Error(type === 'offer' ? 'Use the host’s invite code.' : 'Use the guest’s reply code.');
  }
  return { type: type, sdp: nearbySdp(atob(code.slice(prefix.length)), false) };
}

function nearbyGather(session) {
  const pc = session.pc;
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      session.abort.signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve();
    };
    const check = () => { if (pc.iceGatheringState === 'complete') finish(); };
    const abort = () => finish(new Error('Pairing cancelled.'));
    const timer = setTimeout(() => finish(new Error('Local address gathering timed out. Try again on the same Wi-Fi.')), 10000);
    pc.addEventListener('icegatheringstatechange', check);
    session.abort.signal.addEventListener('abort', abort, { once: true });
    if (session.abort.signal.aborted) abort(); else check();
  });
}

function nearbyReset(session) {
  if (!session || nearbySession !== session) return;
  nearbySession = null;
  nearbyStopScan(session);
  session.abort.abort();
  clearTimeout(session.timer);
  LAN.channel = null;
  session.pc.close();
  if (!session.deployed) return;
  const ffa = MODES.ffa;
  ffa.targetScore = session.ffa.targetScore;
  ffa.matchDuration = session.ffa.matchDuration;
  if (session.ffa.lanDuel === undefined) delete ffa.lanDuel;
  else ffa.lanDuel = session.ffa.lanDuel;
  stopMusic();
  nearEl('back').textContent = 'BACK';
  lanEl('pause-menu').style.display = 'none';
  lanEl('btn-lan-rematch').style.display = '';
  setActiveMap(SETTINGS.gameMap);
  lanQuit();
}

function nearbyLobby(message) {
  nearbyReset(nearbySession);
  nearShow('screen', true);
  nearShow('choices', true);
  for (const id of ['send', 'receive', 'deploy', 'qr', 'video']) nearShow(id, false);
  nearEl('in').value = '';
  nearEl('out').value = '';
  nearEl('screen').scrollTop = 0;
  nearStatus(message || 'Choose Host on one phone and Join on the other.');
  const offline = navigator.serviceWorker && navigator.serviceWorker.controller;
  nearShow('offline', !!offline);
  if (offline) nearEl('offline').textContent = 'Offline cache ready on this phone.';
}

function nearbyQuitMatch() {
  if (!nearbySession) return false;
  nearbyReset(nearbySession);
  nearShow('screen', false);
  return true;
}

function nearbyFail(session, message) {
  if (nearbySession === session) nearbyLobby(message);
}

function nearbyDeadline(session, ms, message) {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => nearbyFail(session, message), ms);
}

function nearbyActivate(session) {
  if (!session.deployed || !session.peerReady || LAN.connected) return;
  clearTimeout(session.timer);
  LAN.connected = true;
  if (session.host) lanSpawnGuest();
  nearShow('screen', false);
}

function nearbyBind(session, channel) {
  if (channel.label !== NEARBY_PROTOCOL || session.channel) { channel.close(); return; }
  session.channel = channel;
  const onOpen = () => {
    if (nearbySession !== session || session.open) return;
    session.open = true;
    nearbyStopScan(session);
    for (const id of ['send', 'receive', 'qr', 'video']) nearShow(id, false);
    nearShow('deploy', true);
    nearEl('screen').scrollTop = 0;
    nearStatus('Paired. Both players: tap Deploy. Rotate to landscape to play.');
    nearbyDeadline(session, 90000, 'Deploy timed out. Start a new duel.');
  };
  channel.onopen = onOpen;
  if (channel.readyState === 'open') onOpen();
  channel.onclose = () => nearbyFail(session, 'Other player disconnected. Start a new duel.');
  channel.onerror = () => nearbyFail(session, 'Direct connection failed. Check that both phones share the same network.');
  channel.onmessage = event => {
    if (nearbySession !== session || typeof event.data !== 'string' || event.data.length > 4096) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch (error) { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'nearby-ready') { session.peerReady = true; nearbyActivate(session); return; }
    if (!LAN.connected) return;
    // Do not pass relay-only welcome/peer control messages from an RTC peer.
    if (session.host && (msg.type === 'input' || msg.type === 'shot')) lanOnMessage(msg, 1);
    if (!session.host && msg.type === 'state') lanOnMessage(msg, null);
  };
}

function nearbyDisplayCode(session, code) {
  if (nearbySession !== session || session.open) return;
  nearEl('out-label').textContent = session.host ? 'Invite code for the guest' : 'Reply code for the host';
  nearEl('out').value = code;
  nearShow('send', true);
  try {
    const qr = qrcode(0, 'L');
    qr.addData(code, 'Byte');
    qr.make();
    const canvas = nearEl('qr');
    const count = qr.getModuleCount(), unit = 4, margin = 4;
    canvas.width = canvas.height = (count + 2 * margin) * unit;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) ctx.fillRect((col + margin) * unit, (row + margin) * unit, unit, unit);
    }
    nearShow('qr', true);
  } catch (error) {
    // QR capacity can be exceeded on devices with many local interfaces.
    nearShow('qr', false);
  }
}

function nearbyStopScan(session) {
  const scan = session.scan;
  if (!scan) return;
  session.scan = null;
  clearTimeout(scan.timer);
  if (scan.stream) scan.stream.getTracks().forEach(track => track.stop());
  nearEl('video').srcObject = null;
  nearEl('scan').textContent = 'SCAN QR';
  nearShow('video', false);
}

async function nearbyScan() {
  const session = nearbySession;
  if (!session || session.phase !== 'code') return;
  if (session.scan) { nearbyStopScan(session); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    nearStatus('Camera requires a secure page. Open the HTTPS game, or paste the code instead.');
    return;
  }
  const scan = { stream: null, timer: 0 };
  session.scan = scan;
  nearEl('scan').textContent = 'STOP SCAN';
  const current = () => nearbySession === session && session.scan === scan;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    if (!current()) { stream.getTracks().forEach(track => track.stop()); return; }
    scan.stream = stream;
    const video = nearEl('video');
    video.srcObject = stream;
    nearShow('video', true);
    await video.play();
    if (!current()) return;
    video.scrollIntoView({ block: 'nearest' });
    const frame = document.createElement('canvas');
    const ctx = frame.getContext('2d', { willReadFrequently: true });
    const deadline = Date.now() + 45000;
    const read = () => {
      if (!current()) return;
      if (Date.now() > deadline) {
        nearbyStopScan(session);
        nearStatus('No code detected. Try scanning again or paste the code.');
        return;
      }
      if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
        frame.width = Math.max(1, Math.round(video.videoWidth * scale));
        frame.height = Math.max(1, Math.round(video.videoHeight * scale));
        ctx.drawImage(video, 0, 0, frame.width, frame.height);
        const pixels = ctx.getImageData(0, 0, frame.width, frame.height);
        const code = jsQR(pixels.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
        if (code && code.data.startsWith(session.host ? 'OB1R.' : 'OB1I.')) {
          nearEl('in').value = code.data;
          nearbyStopScan(session);
          nearbyApply();
          return;
        }
      }
      scan.timer = setTimeout(read, 175);
    };
    read();
  } catch (error) {
    if (!current()) return;
    nearbyStopScan(session);
    nearStatus('Camera unavailable. Allow camera access or paste the code.');
  }
}

async function nearbyBegin(host) {
  if (nearbySession) return;
  if (!assetsReady) { nearStatus('Still loading game assets. Try again in a moment.'); return; }
  if (typeof RTCPeerConnection !== 'function') { nearStatus('This browser does not support direct pairing. Use Chrome or Safari.'); return; }
  let pc;
  try { pc = new RTCPeerConnection({ iceServers: [] }); }
  catch (error) { nearStatus('Could not start direct pairing in this browser.'); return; }
  const session = { host, pc, abort: new AbortController(), phase: host ? 'gather' : 'code' };
  nearbySession = session;
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') nearbyFail(session, 'Could not connect directly. Check local network permissions and try normal Wi-Fi if the hotspot isolates devices.');
  };
  nearShow('choices', false);
  nearEl('in-label').textContent = host ? 'Paste the guest’s reply code' : 'Paste the host’s invite code';
  if (!host) {
    pc.ondatachannel = event => nearbyBind(session, event.channel);
    nearShow('receive', true);
    nearStatus('Scan the host’s invite, or paste the code below.');
    return;
  }
  nearStatus('Preparing the invite…');
  try {
    nearbyBind(session, pc.createDataChannel(NEARBY_PROTOCOL));
    await pc.setLocalDescription(await pc.createOffer());
    await nearbyGather(session);
    if (nearbySession !== session) return;
    nearbyDisplayCode(session, nearbyEncode(pc.localDescription));
    session.phase = 'code';
    nearShow('receive', true);
    nearStatus('Show your invite to the guest. Then scan or paste their reply.');
  } catch (error) { nearbyFail(session, error.message); }
}

async function nearbyApply() {
  const session = nearbySession;
  if (!session || session.phase !== 'code') return;
  let description;
  try { description = nearbyDecode(nearEl('in').value, session.host ? 'answer' : 'offer'); }
  catch (error) { nearStatus(error.message || 'That pairing code is not valid.'); return; }
  session.phase = 'connecting';
  nearbyStopScan(session);
  nearShow('receive', false);
  nearStatus(session.host ? 'Connecting directly…' : 'Preparing the reply…');
  const pc = session.pc;
  try {
    await pc.setRemoteDescription(description);
    if (!session.host) {
      await pc.setLocalDescription(await pc.createAnswer());
      await nearbyGather(session);
      if (nearbySession !== session || session.open) return;
      nearbyDisplayCode(session, nearbyEncode(pc.localDescription));
      nearStatus('Show your reply to the host. Keep this page open.');
    }
    if (nearbySession === session && !session.open) {
      nearbyDeadline(session, session.host ? 30000 : 90000, 'Pairing timed out. Check both phones are on the same network, then retry.');
    }
  } catch (error) { nearbyFail(session, 'Pairing failed. Create a new invite and reply. ' + error.message); }
}

function nearbyDeploy() {
  const session = nearbySession;
  if (!session || !session.open || session.deployed || !assetsReady) return;
  session.deployed = true;
  session.ffa = { targetScore: MODES.ffa.targetScore, matchDuration: MODES.ffa.matchDuration, lanDuel: MODES.ffa.lanDuel };
  LAN.role = session.host ? 'host' : 'guest';
  LAN.channel = session.channel;
  LAN.slot = session.host ? 0 : 1;
  LAN.guestSlot = 1;
  LAN.tick = 0; LAN.seq = 0; LAN.snapAcc = 0; LAN.sendAcc = 0;
  LAN.shotWinT = 0; LAN.shots = 0;
  LAN.input = null; LAN.guestActor = null; LAN.hostAvatar = null;
  LAN.over = false; LAN.winner = null;
  lanEl('btn-lan-rematch').style.display = 'none';
  lanPrepareDuel(false);
  lanStartMatch(false);
  nearShow('deploy', false);
  nearEl('back').textContent = 'LEAVE DUEL';
  nearStatus('Waiting for the other player to tap Deploy…');
  if (!lanSend({ type: 'nearby-ready' })) { nearbyFail(session, 'Connection lost. Start a new duel.'); return; }
  nearbyActivate(session);
}

if (typeof document !== 'undefined') {
  const bindNearby = (id, fn) => nearEl(id).addEventListener('click', fn);
  lanEl('btn-nearby').addEventListener('click', () => nearbyLobby());
  bindNearby('host', () => nearbyBegin(true));
  bindNearby('join', () => nearbyBegin(false));
  bindNearby('apply', nearbyApply);
  bindNearby('scan', nearbyScan);
  bindNearby('deploy', nearbyDeploy);
  bindNearby('back', () => { nearbyReset(nearbySession); nearShow('screen', false); });
  bindNearby('copy', async () => {
    const field = nearEl('out');
    try { await navigator.clipboard.writeText(field.value); }
    catch (error) { field.focus(); field.select(); field.setSelectionRange(0, field.value.length); }
  });
  lanEl('btn-lan-quit-result').addEventListener('click', event => {
    if (nearbyQuitMatch()) event.stopImmediatePropagation();
  }, true);
  window.addEventListener('pagehide', () => { nearbyReset(nearbySession); nearShow('screen', false); });
}
