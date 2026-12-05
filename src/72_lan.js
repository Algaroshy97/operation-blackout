// ============ LAN DUEL — host-authoritative 1v1 over the local relay =========
// Loaded last so the whole game is already defined. `tools/lan-host.mjs` serves
// this build and relays frames; this module is the game half:
//
//   host tab   owns both fighters: its own player plus a net actor for the guest,
//              integrates the guest's inputs, owns damage, score and respawns.
//   guest tab  renders the host, predicts its own movement, sends input + shots,
//              and mirrors the host's health and score back onto the screen.
//
// Guests never decide hits or kills. Their shot messages are re-tested here with a
// ray-vs-capsule plus a wall check, so "I hit you" from a client is only a claim.
//
// No internet, no accounts: the relay is on the same LAN and the protocol is JSON.

const LAN = {
  role: null,                // 'host' | 'guest'
  ws: null,
  channel: null,              // nearby RTCDataChannel, mutually exclusive with ws
  slot: 0,
  guestSlot: 0,
  tick: 0,
  connected: false,
  lobbyRelay: false,
  guestActor: null,          // host: the actor that stands in for the guest
  hostAvatar: null,          // guest: visual proxy of the host player
  input: null,               // host: latest sanitised guest input
  lastInputAt: 0,
  seq: 0,
  sendAcc: 0,
  snapAcc: 0,
  target: 10,
  round: 0,
  wantsRematch: false,
  peerRematch: false,
  over: false,
  winner: null,
  status: 'idle',
  shots: 0,
  shotsSent: 0,
  shotsSeen: 0,
  shotsRejected: 0,
  shotWinT: 0,
  corrections: 0,
  joinAddr: '',
  autoStart: false
};

const LAN_INPUT_INTERVAL = 1 / 30;
const LAN_SNAPSHOT_INTERVAL = 1 / 20;
const LAN_MAX_SHOT_RATE = 25;      // frames/second per guest, hard ceiling
const LAN_SNAP_DISTANCE = 2.0;     // metres of disagreement before rubber-banding
const LAN_BTN_SPRINT = 1, LAN_BTN_CROUCH = 2, LAN_BTN_JUMP = 4, LAN_BTN_FIRE = 8;
let lanLobbyBrowser = null;

function lanEl(id) { return (typeof document !== 'undefined') ? document.getElementById(id) : null; }

function lanSetStatus(text, tone) {
  const el = lanEl('lan-status');
  if (el) {
    el.textContent = text;
    el.className = 'lan-status' + (tone ? ' ' + tone : '');
  }
  LAN.status = text;
}

function lanShowScreen(kind) {
  lanLobbyStop();
  const screen = lanEl('lan-screen');
  if (!screen) return;
  screen.style.display = kind ? 'flex' : 'none';
  screen.setAttribute('data-kind', kind || '');
  const hostPane = lanEl('lan-host-pane');
  const joinPane = lanEl('lan-join-pane');
  const waitPane = lanEl('lan-wait-pane');
  if (hostPane) hostPane.style.display = kind === 'host' ? 'block' : 'none';
  if (joinPane) joinPane.style.display = kind === 'join' ? 'block' : 'none';
  if (waitPane) waitPane.style.display = (kind === 'host' || kind === 'join') ? 'block' : 'none';
}

function lanAddressField() {
  const el = lanEl('lan-address');
  return el ? String(el.value || '').trim() : '';
}

function lanWsUrl(slot, opening) {
  const proto = (typeof location !== 'undefined' && location.protocol === 'https:') ? 'wss://' : 'ws://';
  return proto + location.host + '/ws?slot=' + slot + (opening ? '&lobby=' + encodeURIComponent(opening) : '');
}

function lanLobbyStop() {
  if (lanLobbyBrowser) {
    clearTimeout(lanLobbyBrowser.timer);
    lanLobbyBrowser.request?.abort();
    lanLobbyBrowser = null;
  }
  const button = lanEl('btn-lan-lobby-join');
  if (button) { button.style.display = 'none'; delete button.dataset.opening; }
}

function lanLobbyBrowse() {
  lanShowScreen('join');
  const manual = 'ENTER THE HOST ADDRESS, OR CONNECT TO THIS ONE';
  const button = lanEl('btn-lan-lobby-join');
  if (!button || !/^https?:$/.test(location.protocol) || navigator.serviceWorker?.controller) {
    lanSetStatus(manual);
    return;
  }
  const browser = { request: null, timer: null };
  lanLobbyBrowser = browser;
  lanSetStatus('LOOKING FOR OPEN GAMES…');
  async function request(path, method) {
    const controller = new AbortController();
    browser.request = controller;
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(path, { method, signal: controller.signal, cache: 'no-store',
        mode: 'same-origin', redirect: 'error' });
      return !res.ok ? null : method === 'HEAD' ? res.headers.get('x-ob-lobby') : await res.json();
    } finally {
      clearTimeout(timeout);
      browser.request = null;
    }
  }
  async function poll() {
    let id;
    try {
      const msg = await request('/lan-lobby', 'GET');
      const candidate = msg?.type === 'lobby' && msg.hosts?.[0]?.id;
      if (typeof candidate === 'string' && /^[0-9a-f-]{36}$/.test(candidate)) id = candidate;
    } catch (e) { /* Show the empty list and retry while the panel is open. */ }
    if (lanLobbyBrowser !== browser) return;
    if (id) button.dataset.opening = id; else delete button.dataset.opening;
    button.style.display = id ? 'inline-block' : 'none';
    lanSetStatus(id ? 'OPEN GAME FOUND' : 'NO OPEN GAMES YET');
    browser.timer = setTimeout(poll, 1500);
  }
  request(location.pathname, 'HEAD').then(capability => {
    if (lanLobbyBrowser !== browser) return;
    if (capability === '1') poll();
    else lanSetStatus(manual);
  }).catch(() => { if (lanLobbyBrowser === browser) lanSetStatus(manual); });
}

// The mode clock can reach zero before lanFrame publishes the result.
function lanRelayTimedOut() {
  const mode = typeof getActiveMode === 'function' ? getActiveMode() : null;
  return mode?.lanDuel && mode.timeLeft <= 0;
}

function lanLobbyAdvertise(ws) {
  const refresh = () => {
    if (LAN.ws !== ws || !LAN.connected || LAN.role !== 'host') return;
    if (!LAN.over && !LAN.guestActor && ws.bufferedAmount === 0 && !lanRelayTimedOut()) lanSend({ type: 'lobby-open' });
    setTimeout(refresh, 2000);
  };
  refresh();
}

// ---------------------------------------------------------------- connection --
function lanConnect(asHost, opening) {
  if (LAN.ws) { try { LAN.ws.close(); } catch (e) { /* already gone */ } LAN.ws = null; }
  LAN.lobbyRelay = false;
  let ws;
  try { ws = new WebSocket(lanWsUrl(asHost ? 0 : 1, opening)); }
  catch (e) { lanSetStatus('CANNOT REACH RELAY — ' + e.message, 'bad'); return; }
  LAN.ws = ws;
  LAN.connected = false;
  lanSetStatus(asHost ? 'WAITING FOR THE RELAY…' : 'CONNECTING…');

  // The host can finish while the relay is reserving a slot. Only its live
  // snapshot with our fighter confirms that the match actually accepted us.
  let awaitingHost = !!opening;
  let welcomed = false;
  function retryLobby() {
    if (LAN.ws !== ws || !awaitingHost) return;
    clearTimeout(deadline);
    LAN.ws = null;
    LAN.role = null;
    LAN.connected = false;
    ws.close();
    lanLobbyBrowse();
    lanSetStatus('COULD NOT JOIN — CHECKING FOR OPEN GAMES…', 'wait');
  }
  const deadline = awaitingHost ? setTimeout(retryLobby, 10000) : null;

  ws.onopen = function () {
    if (LAN.ws !== ws) return;
    LAN.connected = !awaitingHost;
    LAN.role = asHost ? 'host' : 'guest';
    lanSetStatus(asHost ? 'LISTENING FOR A CHALLENGER…' : 'HANDSHAKE…');
  };
  ws.onerror = function () { if (LAN.ws === ws && !opening) lanSetStatus('RELAY ERROR', 'bad'); };
  ws.onclose = function () {
    clearTimeout(deadline);
    if (LAN.ws !== ws) return;
    if (awaitingHost) { retryLobby(); return; }
    const wasLive = LAN.connected;
    LAN.connected = false;
    if (LAN.over) lanRematchLabel('OPPONENT DISCONNECTED');
    if (LAN.role && wasLive && !LAN.over) lanSetStatus('CONNECTION LOST', 'bad');
  };
  ws.onmessage = function (ev) {
    if (LAN.ws !== ws) return;
    let outer;
    try { outer = JSON.parse(ev.data); } catch (e) { return; }
    if (!outer || typeof outer !== 'object') return;
    // Relay envelopes: a guest frame arrives as {from, msg}; a host frame as {msg}.
    const fromSlot = (typeof outer.from === 'number') ? outer.from : null;
    let inner = outer;
    if (typeof outer.msg === 'string') {
      try { inner = JSON.parse(outer.msg); } catch (e) { return; }
    }
    if (awaitingHost) {
      if (!welcomed && inner === outer && outer.type === 'welcome' && outer.slot === 1) {
        LAN.slot = outer.slot;
        welcomed = true;
        lanSetStatus('WAITING FOR THE HOST…');
      } else if (welcomed && inner !== outer && fromSlot === null) {
        if (inner?.type === 'bye') { retryLobby(); return; }
        const snap = inner?.type === 'state' ? CORE.lanValidSnapshot(inner) : null;
        if (!snap) return;
        if (snap.over) { retryLobby(); return; }
        if (!snap.actors.some(actor => actor.slot === LAN.slot)) return;
        awaitingHost = false;
        clearTimeout(deadline);
        LAN.connected = true;
        lanPrepareDuel();
        lanGuestHello();
        lanStartMatch();
        lanApplySnapshot(snap);
      }
      return;
    }
    // Only the relay marks the outer envelope; a peer controls only `msg`.
    lanOnMessage(inner, fromSlot, outer.relay === true || (inner === outer && outer.type === 'welcome'));
  };
}

function lanOnMessage(msg, fromSlot, relayEvent = false) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'welcome') {
    if (!relayEvent) return;
    LAN.slot = msg.slot | 0;
    if (LAN.role === 'host' && LAN.slot === 0 && LAN.ws && msg.lobby === 1 && !LAN.lobbyRelay) {
      LAN.lobbyRelay = true;
      lanLobbyAdvertise(LAN.ws);
    }
    if (LAN.role === 'guest') {
      lanGuestHello();
      // The arena only goes live once the relay has accepted us: a failed
      // connection leaves the menu intact instead of a playable empty match.
      if (typeof started === 'undefined' || !started) lanStartMatch();
    }
    return;
  }
  if (msg.type === 'peer') {
    if (!relayEvent || LAN.role !== 'host' || fromSlot !== msg.slot) return;
    if (msg.kind === 'join' && !LAN.guestActor && !LAN.over && !lanRelayTimedOut()) {
      LAN.guestSlot = msg.slot | 0;
      lanSpawnGuest();
    } else if (msg.kind === 'leave' && msg.slot === LAN.guestSlot) lanGuestLeft();
    return;
  }
  if (msg.type === 'rematch' || msg.type === 'rematch-ok') {
    lanReceiveRematch(msg, fromSlot);
    return;
  }
  if (LAN.role === 'host') {
    if (LAN.over || (LAN.ws && fromSlot !== LAN.guestSlot)) return;
    if (msg.type === 'input') {
      if (LAN.channel && msg.life !== LAN.guestActor?.life) return;
      const clean = CORE.lanSanitizeInput(msg);
      if (LAN.input && clean.seq <= LAN.input.seq) return;
      LAN.input = clean;
      if (LAN.channel) {
        LAN.lastInputWall = performance.now();
        lanApplyPose(LAN.guestActor, msg.pose);
      }
      LAN.lastInputAt = (typeof gameT === 'number') ? gameT : 0;
    } else if (msg.type === 'shot') {
      lanHostGuestShot(msg);
    } else if (msg.type === 'hello') {
      if (LAN.guestActor && LAN.guestActor.name !== msg.name) LAN.guestActor.name = 'CHALLENGER';
    }
    return;
  }
  if (LAN.role === 'guest') {
    if (msg.type === 'state' && !LAN.over) {
      const snap = CORE.lanValidSnapshot(msg);
      if (!snap) return;
      if (LAN.channel && (!Number.isSafeInteger(snap.tick) || snap.time === undefined ||
          snap.actors.length !== 2 || snap.actors[0].slot !== 0 || snap.actors[1].slot !== 1 ||
          snap.actors.some(actor => actor.life === undefined) || (snap.over && !snap.winner))) return;
      lanApplySnapshot(snap);
    } else if (msg.type === 'bye') {
      LAN.connected = false;
      if (LAN.over) lanRematchLabel('OPPONENT DISCONNECTED');
      lanSetStatus('HOST ENDED THE MATCH — ' + (msg.reason || 'closed'), 'bad');
    }
  }
}

// Continuous locomotion uses the latest frame. Short actions have their own
// ordered stream so an input/snapshot loss cannot erase a trigger or transition.
const LAN_ACTION_DURATION = Object.freeze({
  jump: .24, land: .18, crouch: .16, slide: .34, sprint: .16, aim: .18,
  fire: .14, reload: .48, swap: .32
});

function lanNearbyAction(action) {
  if (!LAN.channel || !LAN.connected || LAN.over || player.dead) return;
  player.netActionId = (player.netActionId || 0) + 1;
  lanSend({type: 'pose-action', action, id: player.netActionId, life: player.life});
}

function lanReceiveAction(actor, msg) {
  if (!actor || !Object.hasOwn(LAN_ACTION_DURATION, msg.action) ||
      !Number.isSafeInteger(msg.id) || msg.id <= 0 ||
      !Number.isSafeInteger(msg.life) || msg.life < 0) return;
  if (LAN.role === 'guest' && (actor.life === undefined || msg.life === actor.life + 1)) {
    const pending = actor.netPendingActions ||= [];
    if (pending.length < 24) pending.push(msg);
    return;
  }
  if (actor.dead || msg.life !== actor.life || msg.id <= (actor.netActionId || 0)) return;
  actor.netActionId = msg.id;
  const pose = actor.netPose ||= {};
  const pulses = pose.pulses ||= Object.create(null);
  pulses[msg.action] = LAN_ACTION_DURATION[msg.action];
  if (msg.action === 'land') pulses.jump = 0;
}

function lanLocalPose() {
  const height = typeof eyeHeight === 'function' ? eyeHeight() : 1.7;
  return {
    crouch: !!player.crouching, slide: !!player.sliding, sprint: !!player.sprinting,
    air: player.onGround === false,
    aim: typeof adsAmount === 'number' ? adsAmount : 0,
    reload: typeof curS === 'function' && !!curS()?.reloading,
    vx: player.vel?.x || 0, vz: player.vel?.z || 0, feet: player.pos.y - height
  };
}

function lanApplyPose(actor, state) {
  if (!state || typeof state !== 'object') return;
  const pose = actor.netPose ||= {};
  for (const key of ['crouch', 'slide', 'sprint', 'air', 'reload']) pose[key] = state[key] === true;
  pose.aim = Number.isFinite(state.aim) ? Math.max(0, Math.min(1, state.aim)) : 0;
  for (const key of ['vx', 'vz', 'feet']) {
    pose[key] = Number.isFinite(state[key]) ? Math.max(-20, Math.min(20, state[key])) : 0;
  }
}

function lanTrackPose() {
  if (!LAN.channel || !LAN.connected || LAN.over || player.dead) return;
  const next = lanLocalPose();
  const previous = LAN.localPoseLife === player.life ? LAN.localPose : null;
  LAN.localPoseLife = player.life;
  LAN.localPose = next;
  if (!previous) return;
  for (const key of ['crouch', 'slide', 'sprint']) {
    if (next[key] && !previous[key]) lanNearbyAction(key);
  }
  if (next.aim > .15 && previous.aim <= .15) lanNearbyAction('aim');
  if (!next.air && previous.air) lanNearbyAction('land');
  if (next.air && !previous.air) lanNearbyAction('jump');
}

function lanSample(key, value) {
  const values = LAN.metrics && LAN.metrics[key];
  if (!values || !Number.isFinite(value)) return;
  if (values.length >= 240) values.shift();
  values.push(value);
}

function lanDiagnostics() {
  return Object.fromEntries(['frameMs', 'rttMs', 'jitterMs', 'stateAgeMs', 'arrivalGapMs', 'remoteErrorM', 'correctionM', 'damageAgeMs',
    'controlFrameMs', 'shotDecisionMs', 'shotAckMs', 'bufferedBytes', 'dropped']
    .map(key => [key, []]));
}

function lanReceiveTiming(msg) {
  const now = performance.now();
  if (msg.type === 'nearby-ping' && Number.isFinite(msg.at)) {
    lanSend({type: 'nearby-pong', at: msg.at, remote: now});
  } else if (LAN.metrics && msg.type === 'nearby-pong' && msg.at === LAN.pingAt && Number.isFinite(msg.remote)) {
    const rtt = now - msg.at;
    lanSample('rttMs', rtt);
    if (LAN.lastRtt !== null) lanSample('jitterMs', Math.abs(rtt - LAN.lastRtt));
    LAN.lastRtt = rtt;
    LAN.clockOffset = msg.remote - (now + msg.at) / 2;
    LAN.pingAt = null;
  } else if (LAN.metrics && (msg.type === 'state' || msg.type === 'input') && LAN.lastRtt !== null) {
    lanSample('stateAgeMs', Math.max(0, now + LAN.clockOffset - msg.sentAt));
  }
  if (LAN.metrics && (msg.type === 'state' || msg.type === 'input')) {
    lanSample('arrivalGapMs', now - LAN.lastArrival);
    LAN.lastArrival = now;
  }
}

function lanSend(obj) {
  if (LAN.channel) {
    if (LAN.round) obj.round = LAN.round;
    const transient = obj.type === 'input' || (obj.type === 'state' && !obj.over && !obj.critical);
    const channel = (transient && LAN.stateChannel) || LAN.channel;
    if (channel.readyState !== 'open') return false;
    lanSample('bufferedBytes', channel.bufferedAmount);
    const limit = transient ? 4096 : 131072;
    const blocked = channel.bufferedAmount > limit;
    lanSample('dropped', Number(blocked));
    if (blocked) {
      if (!transient && typeof nearbyTransportStalled === 'function') nearbyTransportStalled();
      return false;
    }
    if (LAN.metrics && (transient || obj.type === 'state' || obj.type === 'shot')) obj.sentAt = performance.now();
    try { channel.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
  }
  if (!LAN.ws || LAN.ws.readyState !== 1) return false;
  try { LAN.ws.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
}

// --------------------------------------------------------------------- host ---
function lanHostStart() {
  if (typeof assetsReady !== 'undefined' && !assetsReady) { lanSetStatus('ASSETS NOT READY YET…', 'wait'); return; }
  LAN.role = 'host';
  lanResetRound(0);
  lanPrepareDuel();
  lanShowScreen('host');
  lanSetStatus('STARTING THE DUEL…');
  lanStartMatch();
  lanConnect(true);
  const addrs = lanEl('lan-host-hint');
  if (addrs) addrs.textContent = location.host;
}

function lanPrepareDuel(useRelay = true) {
  if (typeof MODES === 'undefined' || !MODES.ffa) return;
  // The duel runs on the compact loading yard, not on the 90 m survival arena.
  // Assigned in memory on purpose: a LAN match must not rewrite the player's
  // saved arena choice for solo play.
  if (useRelay && typeof SETTINGS !== 'undefined' && SETTINGS) SETTINGS.gameMap = 'yard';
  if (typeof setActiveMap === 'function') setActiveMap('yard');
  MODES.ffa.lanDuel = true;
  MODES.ffa.targetScore = LAN.target;
  MODES.ffa.matchDuration = 600;
  if (typeof setActiveMode === 'function') setActiveMode('ffa');
  // setActiveMode hands out the live mode object, which may not be the definition
  // this function just edited: set the duel rules on the object the HUD reads.
  const live = (typeof getActiveMode === 'function') ? getActiveMode() : null;
  if (live) { live.lanDuel = true; live.targetScore = LAN.target; live.matchDuration = 600; }
  if (useRelay && typeof setSetting === 'function') setSetting('gameMode', 'ffa');
}

// Duel spawns: both fighters start on opposite sides of the arena instead of the
// menu's default spawn, so a match never opens with one player inside the other.
function lanPlacePlayer(pt) {
  if (!pt || typeof player === 'undefined' || !player) return;
  player.pos.set(pt[0], (typeof CFG !== 'undefined' && CFG.player ? CFG.player.height : 1.7), pt[1]);
  player.vel.set(0, 0, 0);
  const p = (typeof openSpawnPoints === 'function') ? openSpawnPoints() : [];
  if (p.length) {
    const centre = p.reduce(function (a, b) { return [a[0] + b[0] / p.length, a[1] + b[1] / p.length]; }, [0, 0]);
    player.yaw = Math.atan2(-(centre[0] - pt[0]), -(centre[1] - pt[1]));
  }
  player.pitch = 0;
}

function lanStartMatch(showRelay = true) {
  const start = lanEl('btn-start');
  if (typeof startGame !== 'function') return;
  if (start && start.classList.contains('disabled')) start.classList.remove('disabled');
  const menu = lanEl('start-screen');
  if (menu) menu.style.display = 'none';
  startGame(showRelay ? null : 'yard');
  const live = (typeof getActiveMode === 'function') ? getActiveMode() : null;
  if (live) { live.lanDuel = true; live.targetScore = LAN.target; }
  const spawns = (typeof openSpawnPoints === 'function') ? openSpawnPoints() : [];
  if (spawns.length) lanPlacePlayer(spawns[0]);
  if (showRelay) lanShowScreen(LAN.role === 'guest' ? 'join' : 'host');
}

function lanFarSpawn(avoidX, avoidZ) {
  const list = (typeof openSpawnPoints === 'function') ? openSpawnPoints() : [];
  if (!list || !list.length) return [0, 0];
  let best = list[0], bestD = -1;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const d = Math.hypot(p[0] - avoidX, p[1] - avoidZ);
    if (d > bestD) { bestD = d; best = p; }
  }
  return best;
}

function lanSpawnGuest() {
  if (LAN.role !== 'host' || typeof spawnEnemy !== 'function') return;
  if (LAN.guestActor) return;
  const pt = lanFarSpawn(player.pos.x, player.pos.z);
  // No spawn protection in a duel: the two spawns are on opposite sides, and the
  // guest's health is already the host's decision alone.
  const actor = spawnEnemy(1, pt[0], pt[1], { team: 'ffa_guest', spawnProtection: false });
  if (!actor) return;
  actor.netActor = true;
  actor.id = 'ffa_guest';
  actor.name = 'CHALLENGER';
  actor.kills = 0;
  actor.deaths = 0;
  actor.tier = 0;
  actor.health = 100;
  actor.maxHealth = 100;
  LAN.guestActor = actor;
  if (LAN.channel) { actor.nearbyActor = true; actor.life = 0; actor.yaw = Math.atan2(pt[0] - player.pos.x, pt[1] - player.pos.z); }
  const mode = (typeof getActiveMode === 'function') ? getActiveMode() : null;
  if (mode && Array.isArray(mode.roster) && mode.roster.indexOf(actor) < 0) mode.roster.push(actor);
  lanSetStatus('CHALLENGER CONNECTED — FIRST TO ' + LAN.target, 'good');
  if (!LAN.channel) lanSend({ t: 's', type: 'state', tick: 0, target: LAN.target, actors: lanHostActors(), over: false, winner: null });
}

function lanGuestLeft() {
  if (LAN.guestActor) {
    if (typeof scene !== 'undefined' && scene && LAN.guestActor.parts && LAN.guestActor.parts.group) {
      scene.remove(LAN.guestActor.parts.group);
    }
    if (typeof disposeEnemyGeometry === 'function') disposeEnemyGeometry(LAN.guestActor);
    const mode = (typeof getActiveMode === 'function') ? getActiveMode() : null;
    if (mode && Array.isArray(mode.roster)) {
      const i = mode.roster.indexOf(LAN.guestActor);
      if (i >= 0) mode.roster.splice(i, 1);
    }
    LAN.guestActor = null;
  }
  LAN.input = null;
  if (!LAN.over) {
    LAN.round = 0; // A replacement LAN guest starts with a fresh handshake.
    lanSetStatus('CHALLENGER LEFT — WAITING FOR A NEW ONE…', 'wait');
  } else lanRematchLabel('OPPONENT DISCONNECTED');
  LAN.peerRematch = false;
}

function lanHostActors() {
  const out = [];
  if (typeof player !== 'undefined' && player) {
    out.push({
      slot: 0,
      x: player.pos.x, y: player.pos.y, z: player.pos.z,
      yaw: player.yaw, pitch: player.pitch,
      hp: Math.max(0, Math.round(player.health)),
      alive: !player.dead,
      kills: player.kills || 0, life: player.life, deaths: player.deaths,
      ...(LAN.channel ? {pose: lanLocalPose()} : {})
    });
  }
  const g = LAN.guestActor;
  if (g) {
    out.push({
      slot: LAN.guestSlot,
      x: g.pos.x, y: g.pos.y + 1.7, z: g.pos.z,
      yaw: g.yaw, pitch: (g.netPitch || 0),
      hp: Math.max(0, Math.round(g.health)),
      alive: !g.dead,
      kills: g.kills || 0, life: g.life, deaths: g.deaths,
      ...(LAN.channel ? {pose: {feet:g.pos.y}} : {})
    });
  }
  return out;
}

// The host walks the guest's actor with the guest's own input, against the same
// colliders the host plays in, so a guest cannot walk through a wall by editing
// the position it reports.
function lanHostStepGuest(dt) {
  const g = LAN.guestActor;
  if (!g || g.dead) return;
  const inp = LAN.input ? (LAN.channel ? { ...LAN.input } : LAN.input) : { mx: 0, mz: 0, yaw: g.yaw, pitch: 0, buttons: 0 };
  const fresh = !LAN.channel || (LAN.input && performance.now() - LAN.lastInputWall <= 250);
  if (LAN.channel && !fresh) {
    inp.mx = 0; inp.mz = 0; inp.buttons = 0;
  }
  g.netPitch = inp.pitch;
  g.yaw = inp.yaw;
  const speed = (typeof CFG !== 'undefined' && CFG.player) ? CFG.player.speed : 5.2;
  const sprintMul = (typeof CFG !== 'undefined' && CFG.player) ? CFG.player.sprintMul : 1.6;
  const step = CORE.lanStepActor({ x: g.pos.x, z: g.pos.z, y: 0, yaw: g.yaw }, inp, dt, { speed: speed, sprintMul: sprintMul });
  const pose = LAN.channel && g.netPose;
  const feetY = g.pos.y;
  const headY = feetY + (pose?.crouch || pose?.slide ? 1.15 : 1.8);
  if (pose) {
    const moving = fresh ? Math.hypot(pose.vx, pose.vz) : 0;
    const cap = Math.min(1, speed * sprintMul * 1.65 / (moving || 1));
    step.x = g.pos.x + (moving ? pose.vx * cap * dt : 0);
    step.z = g.pos.z + (moving ? pose.vz * cap * dt : 0);
    // Nudge toward the sampled prediction within a bounded speed and the same
    // collision sweep. This also settles small errors after movement stops.
    if (fresh && inp.px !== null && inp.pz !== null) {
      const dx = inp.px - g.pos.x, dz = inp.pz - g.pos.z;
      const error = Math.hypot(dx, dz);
      lanSample('remoteErrorM', error);
      if (error <= LAN_SNAP_DISTANCE) {
        const blend = Math.min(dt * 4, dt * 2 / (error || 1));
        step.x += dx * blend;
        step.z += dz * blend;
      }
    }
  }
  const radius = (typeof CFG !== 'undefined' && CFG.player) ? CFG.player.radius : 0.35;
  const resolved = CORE.lanResolveMove(g.pos.x, g.pos.z, step.x, step.z, radius, feetY, headY,
    (typeof colliders !== 'undefined') ? colliders : [], (typeof CORE !== 'undefined') ? CORE.STEP_HEIGHT : 0.6);
  // A guest whose reported position disagrees badly is pulled back onto the
  // authority's copy instead of being allowed to drift away from it.
  if (inp.px !== null && _lanDistance(inp.px, inp.pz, resolved.x, resolved.z) > LAN_SNAP_DISTANCE * 2) {
    LAN.corrections++;
  }
  g.vel.x = pose && dt > 0 ? (resolved.x - g.pos.x) / dt : step.vx;
  g.vel.z = pose && dt > 0 ? (resolved.z - g.pos.z) / dt : step.vz;
  g.pos.x = resolved.x;
  g.pos.z = resolved.z;
  if (pose && typeof colliders !== 'undefined') {
    const bounds = CORE.resolveVerticalBounds(g.pos.x, g.pos.z, radius, colliders, feetY, CORE.STEP_HEIGHT, 0, LAN_VERTICAL_BOUNDS);
    const target = fresh ? pose.feet : bounds.floorY;
    g.pos.y = Math.max(bounds.floorY, Math.min(
      Math.max(feetY - 16 * dt, target), bounds.floorY + 2,
      feetY + 12 * dt, bounds.ceilY - (headY - feetY)));
    if (!fresh) {
      pose.crouch = pose.slide = pose.sprint = pose.air = pose.reload = false;
      pose.aim = 0;
    }
  }
  g.speedMul = 1;
  if (step.moved > 0.0005 && g.state !== 'chase') { g.state = 'chase'; g.stateT = 0; }
  if (step.moved <= 0.0005 && g.state !== 'idle') { g.state = 'idle'; g.stateT = 0; }
}

const LAN_VERTICAL_BOUNDS = {floorY:0, ceilY:Infinity};

function _lanDistance(ax, az, bx, bz) {
  if (typeof ax !== 'number' || typeof az !== 'number') return 0;
  return Math.hypot(ax - bx, az - bz);
}

// A guest shot is a claim. Re-test it here: ray vs the host's body, then a wall
// check so a shot through a container does not land.
function lanAcceptNearbyShot(msg) {
  if (!Number.isSafeInteger(msg.id) || msg.id <= LAN.lastShotId ||
      msg.life !== LAN.guestActor.life || msg.victimLife !== player.life) return false;
  LAN.lastShotId = msg.id;
  return true;
}

function lanHostGuestShot(msg) {
  const g = LAN.guestActor;
  if (!g || g.dead || !msg || !Array.isArray(msg.o) || !Array.isArray(msg.d) ||
      msg.o.length !== 3 || msg.d.length !== 3 || !msg.o.every(Number.isFinite) ||
      !msg.d.every(Number.isFinite)) return;
  if (LAN.channel && (LAN.over || performance.now() >= LAN.deadline || !lanAcceptNearbyShot(msg))) return;
  LAN.shotsSeen++;
  const now = (typeof gameT === 'number') ? gameT : 0;
  if (now - LAN.shotWinT > 1) { LAN.shotWinT = now; LAN.shots = 0; }
  if (LAN.shots >= LAN_MAX_SHOT_RATE) return;
  LAN.shots++;
  if (player.dead || player.spawnProtectionT > 0) return;
  const ox = +msg.o[0], oy = +msg.o[1], oz = +msg.o[2];
  const dx = +msg.d[0], dy = +msg.d[1], dz = +msg.d[2];
  if (LAN.channel && _lanDistance(ox, oz, g.pos.x, g.pos.z) > LAN_SNAP_DISTANCE + 1) return;
  const len = Math.hypot(dx, dy, dz) || 1;
  const nx = dx / len, ny = dy / len, nz = dz / len;
  const feetY = player.pos.y - (typeof eyeHeight === 'function' ? eyeHeight() : 1.7);
  const headY = feetY + (LAN.channel && (player.crouching || player.sliding) ? 1.24 : 1.85);
  const t = CORE.lanRayCapsule(ox, oy, oz, nx, ny, nz, 120, player.pos.x, player.pos.z, feetY, headY, 0.38);
  LAN.lastShot = { o: [ox, oy, oz], d: [nx, ny, nz], t: t, feetY: feetY, headY: headY,
                   px: player.pos.x, pz: player.pos.z, wall: -2 };
  if (t < 0) { LAN.shotsRejected++; return; }
  const wall = lanWallDistance(ox, oy, oz, nx, ny, nz, t);
  if (LAN.lastShot) LAN.lastShot.wall = wall;
  if (wall >= 0 && wall < t - 0.05) { LAN.shotsRejected++; return; }
  const hitY = oy + ny * t;
  const isHead = hitY > headY - .4;
  const base = (typeof msg.dmg === 'number' && isFinite(msg.dmg)) ? Math.max(1, Math.min(60, msg.dmg)) : 24;
  const dmg = base * (isHead ? 2.0 : 1.0);
  const dirDeg = Math.atan2(ox - player.pos.x, oz - player.pos.z) * 180 / Math.PI;
  const hp = player.health;
  damagePlayer(dmg, dirDeg, 'AR', g);
  if (LAN.channel && player.health < hp) {
    lanSendNearbyState(true);
    if (LAN.metrics && LAN.lastRtt !== null) {
      lanSample('damageAgeMs', Math.max(0, performance.now() + LAN.clockOffset - msg.sentAt));
    }
    if (Number.isFinite(msg.sentAt)) lanSend({type:'shot-ack', at:msg.sentAt});
  }
  if (typeof spawnBlood === 'function') spawnBlood({ x: player.pos.x, y: hitY, z: player.pos.z }, isHead, 'AR');
}

// Slab test against the arena AABBs; returns the nearest wall distance or -1.
function lanWallDistance(ox, oy, oz, dx, dy, dz, maxDist) {
  const list = (typeof colliders !== 'undefined' && Array.isArray(colliders)) ? colliders : [];
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || !c.min || !c.max) continue;
    let tmin = 0, tmax = maxDist;
    let ok = true;
    const axes = [[ox, dx, c.min.x, c.max.x], [oy, dy, c.min.y, c.max.y], [oz, dz, c.min.z, c.max.z]];
    for (let a = 0; a < 3 && ok; a++) {
      const p = axes[a][0], d = axes[a][1], lo = axes[a][2], hi = axes[a][3];
      if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) ok = false; continue; }
      let t0 = (lo - p) / d, t1 = (hi - p) / d;
      if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
      if (t0 > tmin) tmin = t0;
      if (t1 < tmax) tmax = t1;
      if (tmin > tmax) ok = false;
    }
    if (ok && tmin > 0.01 && tmin <= maxDist && (best < 0 || tmin < best)) best = tmin;
  }
  return best;
}

// -------------------------------------------------------------------- guest ---
function lanGuestHello() {
  lanSetStatus('JOINED AS SLOT ' + LAN.slot + ' — WAITING FOR THE HOST…');
  lanSend({ type: 'hello', v: CORE.LAN_PROTOCOL_VERSION, name: 'CHALLENGER', slot: LAN.slot });
}

function lanGuestStart(opening) {
  if (typeof assetsReady !== 'undefined' && !assetsReady) { lanSetStatus('ASSETS NOT READY YET…', 'wait'); return; }
  LAN.role = 'guest';
  lanResetRound(0);
  if (!opening) lanPrepareDuel();
  lanShowScreen('join');
  lanSetStatus('CONNECTING…');
  lanConnect(false, opening);
}

// Guest-side proxy of the host: it takes hit feedback but never health, because
// the host owns damage. A snapshot moves it.
function lanSpawnHostAvatar() {
  if (LAN.hostAvatar || typeof spawnEnemy !== 'function') return;
  const pt = lanFarSpawn(player.pos.x, player.pos.z);
  const avatar = spawnEnemy(1, pt[0], pt[1], { team: 'ffa_host', spawnProtection: false });
  if (!avatar) return;
  avatar.netActor = true;
  avatar.netProxy = true;
  avatar.id = 'ffa_host';
  avatar.name = 'HOST';
  avatar.health = 100;
  avatar.maxHealth = 100;
  LAN.hostAvatar = avatar;
  if (LAN.channel) {
    avatar.nearbyActor = true;
    avatar.parts.group.visible = false;
    const mode = getActiveMode();
    mode.roster.push(avatar);
  }
}

function lanGuestInput() {
  const analog = typeof window !== 'undefined' ? window.__analogMove : null;
  const mx = analog ? analog.x : (Number(!!keys.KeyD) - Number(!!keys.KeyA));
  const mz = analog ? analog.z : (Number(!!keys.KeyW) - Number(!!keys.KeyS));
  let buttons = 0;
  if (keys.ShiftLeft) buttons |= LAN_BTN_SPRINT;
  if (keys.KeyC || keys.ControlLeft) buttons |= LAN_BTN_CROUCH;
  if (keys.Space) buttons |= LAN_BTN_JUMP;
  if (typeof mouse1Down !== 'undefined' && mouse1Down) buttons |= LAN_BTN_FIRE;
  return {
    type: 'input',
    seq: ++LAN.seq,
    mx: mx, mz: mz,
    yaw: player.yaw, pitch: player.pitch,
    buttons: buttons,
    px: player.pos.x, pz: player.pos.z,
    ...(LAN.channel ? { life: player.life, pose: lanLocalPose() } : {})
  };
}

// Hooked from finishShot: the guest tells the host what it just fired. The host
// decides whether it landed.
function lanOnShot(w) {
  if (LAN.channel) {
    lanNearbyAction('fire');
    if (LAN.role === 'host' && LAN.connected && !LAN.over) {
      lanSample('shotDecisionMs', performance.now() - LAN.hostShotAt);
      if (LAN.guestActor?.health < LAN.sentGuestHp) lanSendNearbyState(true);
    }
  }
  if (LAN.role !== 'guest' || !LAN.connected) return;
  LAN.shotsSent++;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  lanSend({
    type: 'shot',
    o: [camera.position.x, camera.position.y, camera.position.z],
    d: [dir.x, dir.y, dir.z],
    dmg: (w && typeof w.dmg === 'number') ? w.dmg : 24,
    seq: LAN.seq,
    ...(LAN.channel ? { id: ++LAN.shotId, life: player.life, victimLife: LAN.hostAvatar?.life } : {})
  });
}

function lanRetireBody(actor) {
  for (let i = ragdolls.length - 1; i >= 0; i--) {
    const body = ragdolls[i];
    if (body.en !== actor && body.sd?.en !== actor) continue;
    removeRagdoll(body);
    ragdolls.splice(i, 1);
  }
}

function lanApplyNearbyActor(actor, a, local) {
  const renewed = actor.life !== a.life;
  if (local) {
    if (!renewed && a.alive && a.hp < actor.health && LAN.hostAvatar && typeof showDamageFx === 'function') {
      const source = LAN.hostAvatar.pos;
      const angle = Math.atan2(source.x - actor.pos.x, source.z - actor.pos.z) * 180 / Math.PI;
      const damage = actor.health - a.hp;
      showDamageFx(angle, damage, damage, 0);
    }
    if (!a.alive && !actor.dead) {
      actor.health = 0;
      killPlayer(null);
    }
    if (a.alive && (actor.dead || renewed)) {
      defaultOnRespawn(actor, [a.x, a.z]);
      actor.pos.y = a.y;
      actor.yaw = a.yaw;
      actor.pitch = a.pitch;
      actor.spawnProtectionT = 0;
    }
    const error = a.alive ? _lanDistance(actor.pos.x, actor.pos.z, a.x, a.z) : 0;
    lanSample('remoteErrorM', error);
    if (error > LAN_SNAP_DISTANCE) {
      lanSample('correctionM', error);
      actor.pos.x = a.x; actor.pos.z = a.z;
      actor.vel.set(0, 0, 0);
      LAN.corrections++;
    }
  } else {
    if (!a.alive && !actor.dead) {
      actor.dead = true;
      spawnRagdoll(actor);
    }
    actor.yaw = a.yaw;
    actor.netPitch = a.pitch;
    if (a.alive && actor.dead) {
      lanRetireBody(actor);
      defaultOnRespawn(actor, [a.x, a.z]);
      actor.spawnProtectionT = 0;
    }
    if (a.alive) {
      if (renewed) actor.netPose = null;
      lanApplyPose(actor, a.pose);
      if (a.pose) actor.vel.set(actor.netPose.vx, 0, actor.netPose.vz);
      const error = _lanDistance(actor.pos.x, actor.pos.z, a.x, a.z);
      lanSample('remoteErrorM', error);
      if (!renewed && error > 2) lanSample('correctionM', error);
      const y = actor.netPose?.feet ?? Math.max(0, a.y - 1.7);
      if (renewed || error > 2 || !actor.netTarget) {
        actor.pos.x = a.x; actor.pos.y = y; actor.pos.z = a.z;
      }
      actor.netTarget = {x:a.x, y, z:a.z};
      actor.netTargetAt = performance.now();
      actor.parts.group.visible = true;
      animateEnemy(actor, 0, distToPlayer(actor));
      actor.parts.group.updateMatrixWorld(true);
    }
  }
  actor.life = a.life;
  if (!local && actor.netPendingActions) {
    const pending = actor.netPendingActions;
    actor.netPendingActions = null;
    for (const event of pending) lanReceiveAction(actor, event);
  }
  actor.health = a.hp;
  actor.kills = a.kills;
  actor.deaths = a.deaths;
}

function lanApplySnapshot(snap) {
  if (LAN.channel) {
    if (LAN.over || snap.tick <= LAN.tick) return;
    LAN.tick = snap.tick;
    LAN.target = snap.target;
    if (!LAN.hostAvatar) lanSpawnHostAvatar();
    for (const a of snap.actors) {
      const local = a.slot === LAN.slot;
      const actor = local ? player : LAN.hostAvatar;
      if (actor) lanApplyNearbyActor(actor, a, local);
    }
    const mode = getActiveMode();
    mode.timeLeft = snap.time;
    mode.targetScore = snap.target;
    updateMatchHud(mode);
    if (snap.over) lanShowResult(snap.winner);
    return;
  }
  LAN.tick = snap.tick;
  LAN.target = snap.target;
  const avatar = LAN.hostAvatar;
  for (let i = 0; i < snap.actors.length; i++) {
    const a = snap.actors[i];
    if (a.slot === LAN.slot) {
      // Own body: mirror the host's health, and pull back if the two copies of
      // this fight disagree about where the guest is standing.
      if (!a.alive && !player.dead) { if (typeof killPlayer === 'function') killPlayer(avatar); }
      if (a.alive && player.dead && !LAN.over) {
        player.dead = false;
        player.health = Math.max(1, a.hp);
        const screen = lanEl('death-screen');
        if (screen) screen.style.display = 'none';
      }
      if (a.alive && !player.dead) {
        if (a.hp !== LAN.localHp && LAN.localHp !== null && a.hp < LAN.localHp) updateHudHealth();
        player.health = Math.min(playerMaxHealth(), a.hp);
        const d = _lanDistance(player.pos.x, player.pos.z, a.x, a.z);
        if (d > LAN_SNAP_DISTANCE) {
          player.pos.x = a.x;
          player.pos.z = a.z;
          player.vel.set(0, 0, 0);
          LAN.corrections++;
        }
      }
      LAN.localHp = a.hp;
      if (typeof a.kills === 'number') player.kills = a.kills;
    } else if (avatar) {
      if (snap.tick > 0) {
        const d = _lanDistance(avatar.pos.x, avatar.pos.z, a.x, a.z);
        if (d > 6) { avatar.pos.x = a.x; avatar.pos.z = a.z; }
        else {
          avatar.pos.x += (a.x - avatar.pos.x) * 0.55;
          avatar.pos.z += (a.z - avatar.pos.z) * 0.55;
        }
      }
      avatar.pos.y = Math.max(0, a.y - 1.7);
      avatar.yaw = a.yaw;
      avatar.health = Math.max(1, a.hp);
      avatar.dead = !a.alive;
      if (typeof a.kills === 'number') avatar.kills = a.kills;
    }
  }
  if (snap.over && !LAN.over) lanShowResult(snap.winner);
}

// ---------------------------------------------------------------------- tick --
function lanFollowHost(dt) {
  const actor = LAN.hostAvatar;
  if (!actor || actor.dead || !actor.netTarget) return;
  const target = actor.netTarget;
  const lead = Math.min(.05, Math.max(0, (performance.now() - actor.netTargetAt) / 1000));
  const blend = -Math.expm1(-dt * 38);
  actor.pos.x += (target.x + actor.vel.x * lead - actor.pos.x) * blend;
  actor.pos.z += (target.z + actor.vel.z * lead - actor.pos.z) * blend;
  actor.pos.y += (target.y - actor.pos.y) * blend;
  if (lead >= .05) actor.vel.multiplyScalar(Math.exp(-dt * 10));
}

function lanSendNearbyState(critical) {
  const sent = lanSend({t:'s', type:'state', tick:++LAN.tick, target:LAN.target, critical,
    actors:lanHostActors(), time:getActiveMode().timeLeft, over:LAN.over, winner:LAN.winner});
  if (sent) {
    LAN.sentGuestHp = LAN.guestActor?.health;
    LAN.sentHostHp = player.health;
    LAN.sentLife = player.life + (LAN.guestActor?.life || 0);
  }
  return sent;
}

function lanNearbyScores() {
  const opponent = LAN.role === 'host' ? LAN.guestActor : LAN.hostAvatar;
  return [player.kills || 0, opponent?.kills || 0];
}

function lanNextSend(now, previous, interval) {
  const period = interval * 1000;
  // Preserve phase without bursting old frames after a stall.
  const next = previous + period;
  return next > now ? next : now + period;
}

function lanNearbyFrame(now, frameMs) {
  if (!LAN.channel || !LAN.connected) return;
  lanSample('frameMs', frameMs);
  if (LAN.metrics && now >= LAN.nextPing) {
    LAN.nextPing = now + 1000;
    LAN.pingAt = performance.now();
    lanSend({type: 'nearby-ping', at: LAN.pingAt});
  }
  if (LAN.role === 'guest') {
    if (!LAN.over && !player.dead && player.life >= 0 && !paused && now + 0.25 >= LAN.nextSend) {
      LAN.nextSend = lanNextSend(now, LAN.nextSend, LAN_INPUT_INTERVAL);
      lanSend(lanGuestInput());
    }
    return;
  }
  const mode = getActiveMode();
  if (!LAN.over) {
    mode.timeLeft = Math.max(0, (LAN.deadline - now) / 1000);
    const [h, g] = lanNearbyScores();
    const outcome = CORE.lanDuelResult(h, g, LAN.target) ||
      (mode.timeLeft === 0 ? (h === g ? 'draw' : h > g ? 'host' : 'guest') : null);
    if (outcome) lanShowResult(outcome);
  }
  if (LAN.finalSent || (!LAN.over && now + 0.25 < LAN.nextSend)) return;
  LAN.nextSend = lanNextSend(now, LAN.nextSend, LAN_SNAPSHOT_INTERVAL);
  const life = player.life + (LAN.guestActor?.life || 0);
  const critical = life !== LAN.sentLife || LAN.guestActor?.health < LAN.sentGuestHp || player.health < LAN.sentHostHp;
  const sent = lanSendNearbyState(critical);
  if (LAN.over) LAN.finalSent = sent;
}

function lanFrame(dt) {
  if (!LAN.role || !LAN.connected) return;
  if (LAN.channel) {
    if (!LAN.over) {
      if (LAN.role === 'host') lanHostStepGuest(dt);
      else lanFollowHost(dt);
    }
    return;
  }
  if (LAN.role === 'host') {
    if (LAN.guestActor && !LAN.over) lanHostStepGuest(dt);
    LAN.snapAcc += dt;
    if (LAN.snapAcc >= LAN_SNAPSHOT_INTERVAL) {
      LAN.snapAcc = 0;
      const hostKills = (typeof player !== 'undefined' && player) ? (player.kills || 0) : 0;
      const guestKills = LAN.guestActor ? (LAN.guestActor.kills || 0) : 0;
      const result = CORE.lanDuelResult(hostKills, guestKills, LAN.target) ||
        (lanRelayTimedOut() ? (hostKills === guestKills ? 'draw' : (hostKills > guestKills ? 'host' : 'guest')) : null);
      if (result && !LAN.over) {
        LAN.over = true;
        LAN.winner = result;
        lanShowResult(result);
      }
      lanSend({
        t: 's',
        type: 'state',
        tick: ++LAN.tick,
        target: LAN.target,
        actors: lanHostActors(),
        over: LAN.over,
        winner: LAN.winner
      });
    }
  } else {
    LAN.sendAcc += dt;
    if (LAN.sendAcc >= LAN_INPUT_INTERVAL && !player.dead && !LAN.over) {
      LAN.sendAcc = 0;
      lanSend(lanGuestInput());
    }
    if (!LAN.hostAvatar) lanSpawnHostAvatar();
  }
}

function lanRematchLabel(text) {
  const button = lanEl('btn-lan-rematch');
  if (button) button.textContent = text;
}

function lanRequestRematch() {
  if (!LAN.over || !LAN.connected || (LAN.role === 'host' && !LAN.guestActor)) return;
  if (LAN.role === 'guest' && !lanSend({type: 'rematch', round: LAN.round})) return;
  LAN.wantsRematch = true;
  lanRematchLabel('WAITING FOR OPPONENT');
  if (LAN.role === 'host') lanConfirmRematch();
}

function lanReceiveRematch(msg, fromSlot) {
  if (!LAN.connected || !CORE.lanValidRematch(msg, LAN.role, LAN.over, LAN.round)) return;
  if (LAN.role === 'host') {
    if (!LAN.guestActor || fromSlot !== LAN.guestSlot) return;
    LAN.peerRematch = true;
    lanConfirmRematch();
  } else if (fromSlot === null && LAN.wantsRematch) lanRestartDuel();
}

function lanConfirmRematch() {
  if (!LAN.wantsRematch || !LAN.peerRematch) return;
  const ack = {type: 'rematch-ok', round: LAN.round};
  if (LAN.ws) ack.to = LAN.guestSlot;
  if (lanSend(ack)) lanRestartDuel();
}

function lanResetRound(round) {
  Object.assign(LAN, {
    round, wantsRematch: false, peerRematch: false, target: 10, over: false, winner: null,
    tick: 0, seq: 0, snapAcc: 0, sendAcc: 0, input: null, lastInputAt: 0,
    guestActor: null, hostAvatar: null, localHp: null, localPose: null,
    nextSend: 0, lastInputWall: 0, hostShotAt: undefined, shotId: 0, lastShotId: 0,
    finalSent: false, sentLife: undefined, sentGuestHp: 100, sentHostHp: 100,
    shotWinT: 0, shots: 0, shotsSent: 0, shotsSeen: 0, shotsRejected: 0, corrections: 0
  });
}

function lanDeployDuel(useRelay) {
  lanPrepareDuel(useRelay);
  lanStartMatch(useRelay);
  if (!useRelay) {
    player.life = LAN.role === 'host' ? 0 : -1;
    player.netActionId = 0;
    player.armor = 0;
    player.spawnProtectionT = 0;
  }
}

function lanRestartDuel() {
  lanResetRound(LAN.round + 1);
  for (const id of ['lan-result', 'pause-menu']) {
    const el = lanEl(id);
    if (el) el.style.display = 'none';
  }
  lanDeployDuel(!LAN.channel);
  if (LAN.channel) LAN.deadline = performance.now() + getActiveMode().matchDuration * 1000;
  if (LAN.role === 'host') lanSpawnGuest();
}

function lanShowResult(winner) {
  if (LAN.role === 'host' && LAN.ws && LAN.lobbyRelay) lanSend({ type: 'lobby-close' });
  LAN.over = true;
  LAN.winner = winner;
  lanRematchLabel(LAN.connected && (LAN.role !== 'host' || LAN.guestActor) ? 'REMATCH' : 'OPPONENT DISCONNECTED');
  if (typeof gameEnded !== 'undefined') gameEnded = true;
  if (typeof clearInputState === 'function') clearInputState();
  if (typeof stopMusic === 'function') stopMusic();
  if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock();
  const el = lanEl('lan-result');
  if (!el) return;
  const me = (LAN.role === 'guest') ? 'guest' : 'host';
  let title = 'DRAW';
  if (winner === me) title = 'VICTORY';
  else if (winner === 'host' || winner === 'guest') title = 'DEFEAT';
  el.style.display = 'flex';
  const h = lanEl('lan-result-title');
  if (h) h.textContent = title;
  const s = lanEl('lan-result-score');
  if (s) {
    const [mine, opponent] = LAN.channel ? lanNearbyScores() : [];
    s.textContent = LAN.channel ? 'YOU ' + mine + ' · ' + opponent + ' OPPONENT' : 'FIRST TO ' + LAN.target;
  }
}

function lanQuit() {
  if (LAN.role === 'host' && LAN.ws) lanSend({ type: 'bye', reason: 'host left' });
  if (LAN.ws) { try { LAN.ws.close(); } catch (e) { /* closing */ } }
  LAN.ws = null;
  LAN.role = null;
  LAN.connected = false;
  LAN.over = false;
  LAN.input = null;
  LAN.guestActor = null;
  LAN.hostAvatar = null;
  lanShowScreen(null);
  const res = lanEl('lan-result');
  if (res) res.style.display = 'none';
  if (typeof quitMatchToMenu === 'function') quitMatchToMenu();
}

// ----------------------------------------------------------------------- boot --
// ?lan=host starts a duel immediately and waits for a challenger; ?lan=join is
// what the host script prints for the other machine.
function lanBootFromUrl() {
  if (typeof location === 'undefined' || !location.search) return false;
  const mode = new URLSearchParams(location.search).get('lan');
  if (mode !== 'host' && mode !== 'join') return false;
  const arm = function () {
    if (typeof assetsReady === 'undefined' || !assetsReady) { setTimeout(arm, 250); return; }
    if (mode === 'host') lanHostStart(); else lanGuestStart();
  };
  setTimeout(arm, 0);
  return true;
}

if (typeof document !== 'undefined') {
  // The acceptance probe drives the real UI; these handles only read state and
  // fire the same shot path the mouse uses.
  if (typeof window !== 'undefined') {
    window.__obLan = LAN;
    window.__obLanApi = { hostStart: lanHostStart, guestStart: lanGuestStart, shot: lanOnShot, frame: lanFrame, settle: CORE.lanDuelResult, pressFire: function (on) { mouse1Down = !!on; } };
    // Read-only handles for the acceptance probe. Getters, not copies, so the probe
    // always looks at the live objects the render loop is using.
    window.__obLanGame = {
      get player() { return player; },
      get enemies() { return enemies; },
      get started() { return started; },
      get weapon() { return (typeof wState !== 'undefined' && wState[curWeapon]) ? wState[curWeapon] : null; },
      get curWeapon() { return (typeof curWeapon !== 'undefined') ? curWeapon : null; },
      get camera() { return camera; },
      CORE: CORE
    };
  }
  const wire = function (id, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  };
  wire('btn-lan-host', function () { lanHostStart(); });
  wire('btn-lan-join', lanLobbyBrowse);
  wire('btn-lan-lobby-join', function () {
    const id = this.dataset.opening;
    if (id) lanGuestStart(id);
  });
  wire('btn-lan-connect', function () {
    const addr = lanAddressField();
    if (addr && addr !== location.host) {
      const target = (addr.indexOf('://') >= 0 ? addr : ('http://' + addr));
      location.href = target.replace(/\/+$/, '') + '/?lan=join';
      return;
    }
    lanGuestStart();
  });
  wire('btn-lan-close', function () {
    if (LAN.role === 'guest' && LAN.ws && !LAN.connected) {
      const ws = LAN.ws;
      LAN.ws = null;
      LAN.role = null;
      ws.close();
    }
    lanShowScreen(null);
  });
  wire('btn-lan-quit', lanQuit);
  wire('btn-lan-quit-result', lanQuit);
  wire('btn-lan-rematch', lanRequestRematch);
  lanBootFromUrl();
}
