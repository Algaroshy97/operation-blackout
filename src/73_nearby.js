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

async function nearbyEncode(description, version = '3') {
  const sdp = nearbySdp(description.sdp, true);
  const kind = description.type === 'offer' ? 'I' : 'R';
  if (version === '1' || typeof CompressionStream !== 'function') return 'OB1' + kind + '.' + btoa(sdp);
  const compact = version === '3' ? sdp.slice(5).replace(/\r\n/g, '\n') : sdp;
  const compressed = new Blob([compact]).stream().pipeThrough(new CompressionStream('deflate'));
  const bytes = new Uint8Array(await new Response(compressed).arrayBuffer());
  return 'OB' + version + kind + '.' + btoa(String.fromCharCode(...bytes)).replace(/=+$/, '');
}

const nearbyRoom = code => /^\d{4}$/.test(code);
const nearbyCodePattern = kind => new RegExp('^OB[123]' + kind + '\\.[A-Za-z0-9+/]+=*$');
async function nearbyRelayPage() {
  if (!/^https?:$/.test(location.protocol) || navigator.serviceWorker?.controller) return false;
  try {
    const res = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2500) });
    return res.ok && res.headers.get('x-ob-nearby') === 'rooms-1';
  } catch { return false; }
}

async function nearbyDecode(text, type) {
  const kind = type === 'offer' ? 'I' : 'R';
  const code = text.trim();
  if (code.length > NEARBY_CODE_MAX ||
      !nearbyCodePattern(kind).test(code)) {
    throw new Error(type === 'offer' ? 'Use the host’s invite code.' : 'Use the guest’s reply code.');
  }
  let sdp = atob(code.slice(5));
  if (code[2] !== '1') {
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
  if (code[2] === '3') sdp = 'v=0\r\n' + sdp.replace(/\n/g, '\r\n');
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
  nearbyCloseRelay(session);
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
  setActiveMap(SETTINGS.gameMap);
  lanQuit();
  setActiveMode(SETTINGS.gameMode);
}

function nearbyLobby(message) {
  nearbyReset(nearbySession);
  nearShow('screen', true);
  nearShow('choices', true);
  for (const id of ['send', 'receive', 'deploy', 'qr', 'video', 'manual', 'legacy']) nearShow(id, false);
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
  // Only ordered control can negotiate a rematch. Old frames may still be in
  // flight on the unordered channel when the next round starts.
  if (msg.type === 'rematch' || msg.type === 'rematch-ok') {
    if (!transient) lanOnMessage(msg, session.host ? 1 : null);
    return;
  }
  if ((msg.round === undefined ? 0 : msg.round) !== LAN.round) return;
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
    nearbyCloseRelay(session);
    nearbyStopScan(session);
    for (const id of ['send', 'receive', 'qr', 'video', 'manual', 'legacy']) nearShow(id, false);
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
  const room = nearbyRoom(code);
  nearEl('out-label').textContent = room ? 'Room code' : session.host ? 'Invite code for the guest' : 'Reply code for the host';
  nearEl('out').value = code;
  nearShow('send', true);
  try {
    const qr = qrcode(0, 'L');
    qr.addData(code, room ? 'Numeric' : 'Byte');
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
    nearStatus(session.relay ? 'Camera unavailable here. Type the room code on this page or paste an offline code.' : 'Camera requires a secure page. You can paste the code instead.');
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
        if (code && (nearbyCodePattern(session.host ? 'R' : 'I').test(code.data) ||
            (!session.host && session.relay && nearbyRoom(code.data)))) {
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

function nearbyCloseRelay(session) {
  clearTimeout(session.signalTimer);
  const ws = session.signalWs;
  session.signalWs = null;
  if (ws) ws.close();
}

function nearbyManual(session) {
  nearbyCloseRelay(session);
  nearbyDisplayCode(session, session.offer);
  session.phase = 'code';
  nearShow('manual', false);
  nearShow('legacy', session.offer[2] === '3');
  nearShow('receive', true);
  nearStatus('Show your offline invite. Then scan or paste the guest’s reply.');
}

function nearbySignal(session, room) {
  const fallback = () => {
    nearbyCloseRelay(session);
    if (session.host) nearbyManual(session);
    else if (session.phase === 'signalling') {
      session.phase = 'code';
      nearStatus('Room unavailable. Check the code or ask the host for an offline invite.');
    } else nearbyFail(session, 'Relay disconnected. Ask the host for an offline invite.');
  };
  session.phase = 'signalling';
  nearStatus(session.host ? 'Opening a room…' : 'Joining room…');
  let ws;
  try { ws = new WebSocket(new URL('/nearby', lanWsUrl(0))); }
  catch { fallback(); return; }
  session.signalWs = ws;
  const current = () => nearbySession === session && session.signalWs === ws;
  const deadline = ms => {
    clearTimeout(session.signalTimer);
    session.signalTimer = setTimeout(() => { if (current()) fallback(); }, ms);
  };
  deadline(3500);
  ws.onclose = () => { if (current()) fallback(); };
  ws.onopen = () => {
    if (!current()) return;
    ws.send(JSON.stringify(session.host ? { type: 'host', offer: session.offer } : { type: 'join', room }));
  };
  ws.onmessage = event => {
    if (!current() || event.data.length > 12400) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg?.error) { fallback(); return; }
    if (session.host && typeof msg?.room === 'string' && nearbyRoom(msg.room)) {
      nearbyDisplayCode(session, msg.room);
      nearShow('manual', true);
      nearStatus('On the same LAN bookmark, the guest can type this room code or scan its QR.');
      deadline(90000);
    } else if (session.host && typeof msg?.answer === 'string') {
      nearbyCloseRelay(session);
      nearShow('manual', false);
      nearbyConnectCode(session, msg.answer, () => nearbyManual(session));
    } else if (!session.host && msg?.accepted === true && session.phase === 'connecting') {
      nearbyCloseRelay(session);
      nearStatus('Connecting directly…');
    } else if (!session.host && session.phase === 'signalling' && typeof msg?.offer === 'string') {
      deadline(15000);
      nearbyConnectCode(session, msg.offer, fallback, reply => {
        ws.send(JSON.stringify({ type: 'answer', answer: reply }));
        deadline(3500);
      });
    }
  };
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
  const relay = nearbyRelayPage();
  nearEl('in-label').textContent = host ? 'Paste the guest’s reply code' : 'Paste the host’s invite code';
  if (!host) {
    pc.ondatachannel = event => nearbyBind(session, event.channel);
    nearShow('receive', true);
    nearStatus('Use the host’s code or scan their QR.');
    if (await relay && nearbySession === session) {
      session.relay = true;
      nearEl('in-label').textContent = 'Type the 4-digit room code or paste an offline invite';
      if (nearbyRoom(nearEl('in').value.trim())) nearbyApply();
    }
    return;
  }
  nearStatus('Preparing the invite…');
  try {
    nearbyBind(session, pc.createDataChannel(NEARBY_PROTOCOL));
    nearbyBind(session, pc.createDataChannel(NEARBY_PROTOCOL + '-state', { ordered: false, maxRetransmits: 0 }));
    await pc.setLocalDescription(await pc.createOffer());
    await nearbyGather(session);
    if (nearbySession !== session) return;
    session.offer = await nearbyEncode(pc.localDescription);
    session.relay = await relay;
    if (nearbySession !== session) return;
    if (session.relay) nearbySignal(session);
    else nearbyManual(session);
  } catch (error) { nearbyFail(session, error.message); }
}

async function nearbyApply() {
  const session = nearbySession;
  if (!session || session.phase !== 'code') return;
  const code = nearEl('in').value.trim();
  if (!session.host && session.relay && nearbyRoom(code)) {
    nearbyStopScan(session);
    nearbySignal(session, code);
  } else await nearbyConnectCode(session, code);
}

async function nearbyConnectCode(session, code, invalid, sendReply) {
  session.phase = 'decoding';
  let description;
  try { description = await nearbyDecode(code, session.host ? 'answer' : 'offer'); }
  catch (error) {
    if (nearbySession === session) {
      session.phase = 'code';
      if (invalid) { invalid(); return; }
      nearStatus(error.message || 'That pairing code is invalid.');
    }
    return;
  }
  if (nearbySession !== session) return;
  session.phase = 'connecting';
  nearbyStopScan(session);
  nearShow('receive', false);
  nearShow('legacy', false);
  nearStatus(session.host ? 'Connecting directly…' : 'Preparing the reply…');
  const pc = session.pc;
  try {
    await pc.setRemoteDescription(description);
    if (!session.host) {
      await pc.setLocalDescription(await pc.createAnswer());
      await nearbyGather(session);
      if (nearbySession !== session || session.open) return;
      const reply = await nearbyEncode(pc.localDescription, code[2]);
      if (nearbySession !== session || session.open) return;
      if (sendReply) sendReply(reply);
      else {
        nearbyDisplayCode(session, reply);
        nearEl('screen').scrollTop = 0;
        nearStatus('Show this reply to the host. Keep this page open.');
      }
    }
    if (nearbySession === session && !session.open) {
      nearbyDeadline(session, session.host || sendReply ? 30000 : 90000, 'Pairing timed out. Check both phones are on the same network, then retry.');
    }
  } catch (error) { nearbyFail(session, 'Pairing failed. Create a new invite and reply. ' + error.message); }
}

function nearbyDeploy() {
  const session = nearbySession;
  if (!session || !session.open || session.deployed || !assetsReady) return;
  session.deployed = true;
  session.ffa = { targetScore: MODES.ffa.targetScore, matchDuration: MODES.ffa.matchDuration, lanDuel: MODES.ffa.lanDuel };
  lanResetRound(0);
  LAN.role = session.host ? 'host' : 'guest';
  LAN.channel = session.channel;
  LAN.stateChannel = session.stateChannel;
  LAN.nextPing = 0;
  LAN.lastRtt = null;
  LAN.lastArrival = undefined;
  LAN.controlAt = null;

  const diagnostics = new URLSearchParams(location.hash.slice(1) || location.search);
  LAN.metrics = diagnostics.get('nearbyDiagnostics') === '1' ? lanDiagnostics() : null;
  LAN.slot = session.host ? 0 : 1;
  LAN.guestSlot = 1;
  lanDeployDuel(false);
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
  bindNearby('manual', () => { if (nearbySession?.host && nearbySession.phase === 'signalling') nearbyManual(nearbySession); });
  bindNearby('legacy', async () => {
    const session = nearbySession;
    if (!session?.host || session.phase !== 'code') return;
    const code = await nearbyEncode(session.pc.localDescription, '1');
    if (nearbySession !== session || session.phase !== 'code') return;
    session.offer = code;
    nearbyManual(session);
  });
  nearEl('in').addEventListener('paste', event => {
    const session = nearbySession;
    const code = event.clipboardData.getData('text').trim();
    if (session?.phase !== 'code' || !nearbyCodePattern(session.host ? 'R' : 'I').test(code)) return;
    event.preventDefault();
    nearEl('in').value = code;
    nearbyApply();
  });
  nearEl('in').addEventListener('input', event => {
    const session = nearbySession;
    if (session?.phase === 'code' && !session.host && session.relay && nearbyRoom(event.target.value.trim())) nearbyApply();
  });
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
