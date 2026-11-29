// ============ NEARBY 1v1 — offline direct browser peers =============
const NEARBY_PROTOCOL = 'ob-nearby-2';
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

async function nearbyEncode(description) {
  const sdp = nearbySdp(description.sdp, true);
  const kind = description.type === 'offer' ? 'I' : 'R';
  if (typeof CompressionStream !== 'function') return 'OB1' + kind + '.' + btoa(sdp);
  const compressed = new Blob([sdp]).stream().pipeThrough(new CompressionStream('deflate'));
  const bytes = new Uint8Array(await new Response(compressed).arrayBuffer());
  return 'OB2' + kind + '.' + btoa(String.fromCharCode(...bytes));
}

async function nearbyDecode(text, type) {
  const kind = type === 'offer' ? 'I' : 'R';
  const code = text.trim();
  if (code.length > NEARBY_CODE_MAX ||
      !new RegExp('^OB[12]' + kind + '\\.[A-Za-z0-9+/]+=*$').test(code)) {
    throw new Error(type === 'offer' ? 'Use the host’s invite code.' : 'Use the guest’s reply code.');
  }
  let sdp = atob(code.slice(5));
  if (code[2] === '2') {
    const bytes = Uint8Array.from(sdp, char => char.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    sdp = '';
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (sdp.length + value.length > 8192) {
          await reader.cancel();
          throw new Error('Pairing code is too large.');
        }
        sdp += String.fromCharCode(...value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  return {type, sdp: nearbySdp(sdp, false)};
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
  if (session.stateChannel) session.stateChannel.close();
  LAN.channel = null;
  LAN.stateChannel = null;
  LAN.metrics = null;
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
  setActiveMode(SETTINGS.gameMode);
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
  if (session && nearbySession === session) nearbyLobby(message);
}

function nearbyTransportStalled() {
  const session = nearbySession;
  queueMicrotask(() => nearbyFail(session, 'The direct connection stalled. Start a new duel.'));
}

function nearbyDeadline(session, ms, message) {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => nearbyFail(session, message), ms);
}

function nearbyActivate(session) {
  if (!session.deployed || !session.peerReady || LAN.connected) return;
  clearTimeout(session.timer);
  LAN.connected = true;
  LAN.deadline = performance.now() + getActiveMode().matchDuration * 1000;
  if (session.host) lanSpawnGuest();
  nearShow('screen', false);
}

function nearbyReceive(session, event, transient) {
  if (nearbySession !== session || typeof event.data !== 'string' || event.data.length > 4096) return;
  let msg;
  try { msg = JSON.parse(event.data); } catch { return; }
  if (!msg || typeof msg !== 'object') return;
  if (!transient && msg.type === 'nearby-ready') {
    session.peerReady = true;
    nearbyActivate(session);
    return;
  }
  if (!LAN.connected) return;
  if (!transient && msg.type === 'shot-ack' && LAN.metrics && !session.host &&
      Number.isFinite(msg.at) && msg.at <= performance.now()) {
    lanSample('shotAckMs', performance.now() - msg.at);
    return;
  }
  if (LAN.over) return;
  if (msg.type === 'state' && !session.host && LAN.metrics && LAN.lastRtt !== null &&
      msg.tick > LAN.tick && msg.actors?.some?.(a => a.slot === LAN.slot && a.hp < player.health)) {
    lanSample('damageAgeMs', Math.max(0, performance.now() + LAN.clockOffset - msg.sentAt));
  }
  if (msg.type === 'pose-action') {
    if (!transient) {
      if (!session.host && !LAN.hostAvatar) lanSpawnHostAvatar();
      lanReceiveAction(session.host ? LAN.guestActor : LAN.hostAvatar, msg);
    }
    return;
  }
  if (!transient || msg.type === 'input' || (msg.type === 'state' && !msg.over)) {
    lanReceiveTiming(msg);
    if (session.host && (msg.type === 'input' || msg.type === 'shot')) lanOnMessage(msg, 1);
    if (!session.host && msg.type === 'state') lanOnMessage(msg, null);
  }
}

function nearbyBind(session, channel) {
  if (channel.label === NEARBY_PROTOCOL + '-state' && !session.stateChannel) {
    session.stateChannel = channel;
    channel.onmessage = event => nearbyReceive(session, event, true);
    if (session.deployed) LAN.stateChannel = channel;
    return;
  }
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
  channel.onmessage = event => nearbyReceive(session, event, false);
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
        if (code && code.data.slice(0, 5).match(session.host ? /^OB[12]R\.$/ : /^OB[12]I\.$/)) {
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
    nearbyBind(session, pc.createDataChannel(NEARBY_PROTOCOL + '-state', { ordered: false, maxRetransmits: 0 }));
    await pc.setLocalDescription(await pc.createOffer());
    await nearbyGather(session);
    if (nearbySession !== session) return;
    const offer = await nearbyEncode(pc.localDescription);
    nearbyDisplayCode(session, offer);
    session.phase = 'code';
    nearShow('receive', true);
    nearStatus('Show your invite to the guest. Then scan or paste their reply.');
  } catch (error) { nearbyFail(session, error.message); }
}

async function nearbyApply() {
  const session = nearbySession;
  if (!session || session.phase !== 'code') return;
  const code = nearEl('in').value.trim();
  await nearbyConnectCode(session, code);
}

async function nearbyConnectCode(session, code) {
  session.phase = 'decoding';
  let description;
  try { description = await nearbyDecode(code, session.host ? 'answer' : 'offer'); }
  catch (error) {
    if (nearbySession === session) {
      session.phase = 'code';
      nearStatus(error.message || 'That pairing code is invalid.');
    }
    return;
  }
  if (nearbySession !== session) return;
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
      const reply = await nearbyEncode(pc.localDescription);
      nearbyDisplayCode(session, reply);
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
  LAN.target = 10;
  LAN.role = session.host ? 'host' : 'guest';
  LAN.channel = session.channel;
  LAN.stateChannel = session.stateChannel;
  LAN.nextSend = 0;
  LAN.nextPing = 0;
  LAN.lastRtt = null;
  LAN.lastArrival = undefined;
  LAN.controlAt = null;
  LAN.hostShotAt = undefined;
  LAN.sentLife = undefined;
  LAN.sentGuestHp = 100;
  LAN.sentHostHp = 100;
  LAN.corrections = 0;
  LAN.lastInputWall = 0;
  LAN.shotId = 0;
  LAN.lastShotId = 0;
  LAN.finalSent = false;
  const diagnostics = new URLSearchParams(location.hash.slice(1) || location.search);
  LAN.metrics = diagnostics.get('nearbyDiagnostics') === '1' ? lanDiagnostics() : null;
  LAN.slot = session.host ? 0 : 1;
  LAN.guestSlot = 1;
  LAN.tick = 0; LAN.seq = 0; LAN.snapAcc = 0; LAN.sendAcc = 0;
  LAN.shotWinT = 0; LAN.shots = 0;
  LAN.input = null; LAN.guestActor = null; LAN.hostAvatar = null;
  LAN.over = false; LAN.winner = null;
  lanEl('btn-lan-rematch').style.display = 'none';
  lanPrepareDuel(false);
  lanStartMatch(false);
  player.life = session.host ? 0 : -1;
  player.netActionId = 0;
  LAN.localPose = null;
  player.armor = 0;
  player.spawnProtectionT = 0;
  nearShow('deploy', false);
  nearEl('back').textContent = 'LEAVE DUEL';
  nearStatus('Waiting for the other player to tap Deploy…');
  if (!lanSend({ type: 'nearby-ready' })) { nearbyFail(session, 'Connection lost. Start a new duel.'); return; }
  nearbyActivate(session);
}

if (typeof document !== 'undefined') {
  const markControl = () => {
    if (LAN.metrics && LAN.connected && !LAN.over && LAN.controlAt === null) LAN.controlAt = performance.now();
  };
  for (const type of ['keydown', 'pointerdown', 'pointermove', 'deviceorientation']) {
    window.addEventListener(type, markControl, {passive:true, capture:true});
  }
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
