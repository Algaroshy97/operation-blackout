const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = name => fs.readFileSync('src/' + name, 'utf8');

function fixture() {
  const tags = {};
  const context = vm.createContext({
    performance: { now: () => 1000 },
    player: { kills: 0, dead: true }, updateMatchHud() {}, getActiveMode: () => ({ timeLeft: 0 }),
    CORE: { lanDuelResult: (h, g, cap) => h >= cap ? 'host' : g >= cap ? 'guest' : null },
    tags
  });
  const run = js => vm.runInContext(js, context);
  run(source('72_lan.js'));
  run(`lanEl = id => tags[id] ??= {style: {}}; LAN.channel = {}; LAN.role = 'guest'; LAN.slot = 1;`);
  return { run, tags };
}
test('lobby join waits for the host to spawn this guest; a settled host returns it to JOIN', () => {
  const { run } = fixture();
  run(`globalThis.location = { protocol: 'http:', host: 'relay.example' };
    globalThis.setTimeout = fn => { globalThis.claimDeadline = fn; return fn; };
    globalThis.clearTimeout = () => {};
    globalThis.WebSocket = class {
      constructor() { this.readyState = 1; }
      close() { this.onclose?.(); }
      send() {}
    };
    globalThis.CORE.lanValidSnapshot = msg => msg;
    globalThis.starts = 0; globalThis.browses = 0; globalThis.applied = 0;
    lanStartMatch = () => { starts++; }; lanLobbyBrowse = () => { browses++; };
    lanApplySnapshot = () => { applied++; }; LAN.channel = null;
    globalThis.claim = () => { lanConnect(false, 'opening'); const ws = LAN.ws; ws.onopen();
      ws.onmessage({data: JSON.stringify({type:'welcome',slot:1})}); return ws; };
    globalThis.snapshot = (ws, actors, over = false) => ws.onmessage({data: JSON.stringify({
      msg: JSON.stringify({type:'state', actors: actors.map(slot => ({slot})), over}) })});
    globalThis.first = claim(); snapshot(first, [0]);`);
  assert.equal(run('starts + applied'), 0, 'relay welcome and host-only snapshot cannot deploy');
  run('snapshot(first, [0], true)');
  assert.equal(run('starts + applied'), 0, 'expired host cannot deploy a racing claim');
  assert.equal(run('browses'), 1);
  run('globalThis.second = claim(); snapshot(second, [0, 1]); snapshot(second, [0, 1]);');
  assert.equal(run('starts'), 1);
  assert.equal(run('applied'), 2);
  run('claim(); claimDeadline();');
  assert.equal(run('starts'), 1, 'silence cannot deploy a guest');
  assert.equal(run('browses'), 2);
});

function relayHostFixture() {
  const { run } = fixture();
  run(`const sent = [], mode = {lanDuel:true, timeLeft:1, roster:[]};
    getActiveMode = () => mode;
    LAN.channel = null;
    player.pos = {x:0,y:1.7,z:0}; player.health = 100;
    globalThis.spawnEnemy = (_kind, x, z) => ({pos:{x,y:0,z}, yaw:0});
    globalThis.location = {protocol:'http:', host:'relay.example'};
    globalThis.setTimeout = fn => { globalThis.refresh = fn; };
    globalThis.WebSocket = class {
      readyState = 1;
      bufferedAmount = 0;
      send(data) { sent.push(JSON.parse(data)); }
    };
    lanConnect(true);
    const ws = LAN.ws;
    ws.onopen();
    const receive = frame => ws.onmessage({data:JSON.stringify(frame)});`);
  return run;
}

test('relay host spawns a live challenger but rejects a claim at zero before settlement', () => {
  for (const timeLeft of [1, 0]) {
    const run = relayHostFixture();
    run(`mode.timeLeft = ${timeLeft};`);
    assert.equal(run('LAN.over'), false);
    run(`receive({relay:true, from:1, msg:JSON.stringify({type:'peer', kind:'join', slot:1})});`);
    if (timeLeft) {
      assert.equal(run('LAN.guestActor === mode.roster[0] && LAN.guestSlot === 1'), true);
      assert.equal(run('sent.some(s => s.type === "state" && s.tick === 0 && !s.over && s.actors.some(a => a.slot === 1))'), true);
    } else {
      assert.equal(run('LAN.guestActor'), null, 'a claim cannot spawn a challenger at zero');
      assert.equal(run('LAN.guestSlot'), 0);
      assert.equal(run('sent.length'), 0, 'no live confirmation at zero');
      run('lanFrame(LAN_SNAPSHOT_INTERVAL)');
      assert.equal(run('sent.some(s => s.type === "state" && s.over && s.winner === "draw")'), true);
    }
  }
});

test('relay host stops renewing the lobby lease at zero before settlement', () => {
  const run = relayHostFixture();
  run(`receive({type:'welcome', slot:0, lobby:1}); refresh();`);
  assert.equal(run('sent.filter(s => s.type === "lobby-open").length'), 2);
  run('mode.timeLeft = 0;');
  assert.equal(run('LAN.over'), false);
  run('refresh();');
  assert.equal(run('sent.filter(s => s.type === "lobby-open").length'), 2, 'no lobby renewal at zero');
});

test('lobby capability probe does not require AbortSignal.any or timeout', async () => {
  const { run, tags } = fixture();
  run(`globalThis.location = { protocol: 'http:', pathname: '/' }; globalThis.navigator = {};
    globalThis.AbortSignal = {}; globalThis.AbortController = class { signal = {}; abort() {} };
    globalThis.setTimeout = () => 1; globalThis.clearTimeout = () => {};
    lanEl = id => tags[id] ??= {style: {}, dataset: {}, setAttribute() {}};
    globalThis.fetch = async (_path, opts) => ({ok: true, headers: {get: () => '1'},
      json: async () => ({type: 'lobby', hosts: [{id: '0'.repeat(36)}]})});
    lanLobbyBrowse();`);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tags['btn-lan-lobby-join'].style.display, 'inline-block');
});

test('Nearby rematch needs both peers and resets the score, cap and round state', () => {
  const {run, tags} = fixture();
  run(source('01_core.js'));
  run(source('73_nearby.js'));
  run(`globalThis.wire = []; globalThis.oldChannel = LAN.channel;
    nearbySession = {host:true}; LAN.role = 'host'; LAN.connected = true; LAN.guestSlot = 1;
    LAN.guestActor = {kills:3, life:4}; LAN.target = 5; LAN.tick = 80;
    LAN.input = {seq:79}; LAN.finalSent = true; player.kills = 5;
    lanSend = msg => { wire.push(msg); return true; };
    globalThis.mode = {matchDuration:600}; getActiveMode = () => mode;
    lanPrepareDuel = relay => { if (relay) throw Error('not a relay'); mode.targetScore = LAN.target; };
    lanStartMatch = () => { player.kills = 0; };
    lanSpawnGuest = () => { LAN.guestActor = {kills:0, life:0}; };
    globalThis.receive = (type, round, transient = false) =>
      nearbyReceive(nearbySession, {data:JSON.stringify({type, round, life:0, seq:100})}, transient);
    receive('rematch', 0); lanRequestRematch(); lanShowResult('host'); lanRequestRematch();
    receive('rematch', 0, true);`);
  assert.equal(run('LAN.over'), true);
  assert.equal(run('wire.length'), 0);
  assert.equal(tags['btn-lan-rematch'].textContent, 'WAITING FOR OPPONENT');
  run(`receive('rematch', 0); receive('rematch', 0); receive('input', 0, true);`);
  assert.equal(run('wire.length === 1 && wire[0].type === "rematch-ok"'), true);
  assert.equal(run('LAN.round === 1 && !LAN.over && !LAN.finalSent && LAN.winner === null'), true);
  assert.equal(run('LAN.channel === oldChannel && LAN.connected && LAN.deadline === 601000'), true);
  assert.equal(run('LAN.target === 10 && mode.targetScore === 10 && player.kills === 0 && LAN.guestActor.kills === 0'), true);
  assert.equal(run('LAN.tick === 0 && LAN.input === null'), true);
  assert.equal(tags['lan-result'].style.display, 'none');
});
test('Nearby ignores stale frames and freezes the final score', () => {
  const { run, tags } = fixture();
  run(`LAN.hostAvatar = {kills: 0, pos: {x:0,z:0}, parts: {group: {updateMatrixWorld(){}}}}; animateEnemy = () => {}; distToPlayer = () => 0; lanApplySnapshot({tick: 20, target: 10, time: 0,
    actors: [{slot: 1, alive: false, kills: 10, hp: 0}, {slot: 0, alive: true, kills: 4, x:0, y:1.7,z:0}],
    over: true, winner: 'guest'});
    lanApplySnapshot({tick: 19, target: 10, time: 1, actors: [{slot: 1, alive: false, kills: 9, hp:0}]});`);
  assert.equal(run('player.kills'), 10);
  assert.equal(tags['lan-result-score'].textContent, 'YOU 10 · 4 OPPONENT');
});
test('Nearby host accepts guest movement before and after respawn', () => {
  const { run } = fixture();
  run(source('01_core.js'));
  run(`globalThis.keys = {KeyW: true}; player.pos = {x: 6, z: 3};
    player.yaw = player.pitch = 0; LAN.seq = 0; LAN.guestActor = {life: 0};
    globalThis.sendMovement = () => {
      LAN.role = 'guest';
      const packet = JSON.parse(JSON.stringify(lanGuestInput()));
      LAN.role = 'host';
      lanOnMessage(packet, 1);
    };
    player.life = 0; sendMovement();
    lanOnMessage({type:'input', life:0, seq:0, mz:-1}, 1);`);
  assert.equal(run('LAN.input?.mz'), 1, 'initial movement reaches the host');
  run('LAN.guestActor.life = 1; sendMovement()');
  assert.equal(run('LAN.input.seq'), 1, 'old-life movement is ignored');
  run('player.life = 1; sendMovement()');
  assert.equal(run('LAN.input.seq'), 3, 'current-life movement resumes');
});

test('Nearby deduplicates shots and requires both life generations', () => {
  const { run } = fixture();
  run(`LAN.guestActor = {life: 2}; player.life = 3; LAN.lastShotId = 0`);
  assert.equal(run('lanAcceptNearbyShot({id: 1, life: 1, victimLife: 3})'), false);
  assert.equal(run('lanAcceptNearbyShot({id: 2, life: 2, victimLife: 2})'), false);
  assert.equal(run('lanAcceptNearbyShot({id: 3, life: 2, victimLife: 3})'), true);
  assert.equal(run('lanAcceptNearbyShot({id: 3, life: 2, victimLife: 3})'), false);
});
test('Nearby diagnostics are opt-in and keep only the latest 240 samples', () => {
  const { run } = fixture();
  run("lanSample('frameMs', 1); LAN.metrics = {frameMs: []}; for (let i=0; i<300; i++) lanSample('frameMs', i)");
  assert.equal(run('LAN.metrics.frameMs.length'), 240);
  assert.equal(run('LAN.metrics.frameMs[0]'), 60);
});
test('Nearby box and detailed rigs align their opposite front axes', () => {
  const context = vm.createContext({});
  vm.runInContext(source('40_enemies.js').match(/function nearbyRigYaw[^\n]+/)[0], context);
  assert.equal(vm.runInContext('nearbyRigYaw({yaw: 0.25, parts: {soldier: false}})', context), 0.25);
  assert.equal(vm.runInContext('nearbyRigYaw({yaw: 0.25, parts: {soldier: true}})', context), 0.25 + Math.PI);
});

test('minimap excludes Nearby net bodies on either role while retaining other actors', () => {
  const hud = source('60_hud_waves.js');
  const loop = hud.slice(hud.indexOf('  // enemies\n', hud.indexOf('function drawMinimap')),
    hud.indexOf('    if (e.elite)', hud.indexOf('function drawMinimap')));
  const drawn = [];
  const context = vm.createContext({
    enemies: [{pos:{x:1,z:1}, nearbyActor:true}, {pos:{x:2,z:2}, nearbyActor:true}, {pos:{x:3,z:3}}],
    px: 0, pz: 0, scale: 1, _mmBlipOut: {}, MM_KIND_COLOR: [], maxEnemyDistSq: 50,
    mmCtx: {beginPath(){}, arc(x){drawn.push(x)}, fill(){}},
    CORE: {minimapBlipOffset(x,z,px,pz,s,out){Object.assign(out,{x,z})},
      isMinimapBlipVisible: () => true, minimapEnemyRadius: () => 1}
  });
  vm.runInContext(loop + '}', context);
  assert.deepEqual(drawn, [3]);
});

test('real Three rigs release dead body and restore ray ownership on both roles', () => {
  const context = vm.createContext({
    TEX: new Proxy({}, { get: () => ({ map: null }) }),
    IS_TOUCH: false, gameT: 0, colliders: [], performance: {now: () => 1000}
  });
  const run = code => vm.runInContext(code, context);
  run(fs.readFileSync('vendor/three-bundle.min.js', 'utf8'));
  run('globalThis.scene = new THREE.Scene()');
  for (const name of ['01_core.js', '35_modes.js', '38_soldier.js', '40_enemies.js', '45_ragdoll.js', '72_lan.js', '73_nearby.js']) run(source(name));
  const evidence = run(`(() => {
    const points = [];
    globalThis.scene = new THREE.Scene();
    globalThis.player = {pos: new THREE.Vector3(0, 1.7, -5)};
    LAN.channel = {};
    for (const detailed of [false, true]) {
      for (const role of ['host', 'guest']) {
        LAN.role = role;
        const sd = detailed && buildSoldier(1, 'enemy');
        const parts = detailed ? {...sd, soldier: true} : makeEnemyMesh(1, 'enemy');
        const actor = {nearbyActor:true, netActor:true, netProxy:role === 'guest',
          kind:1, parts, hitBody:parts.hitBody, maxHealth:100, health:100, life:0, yaw:0,
          pos:new THREE.Vector3(), vel:new THREE.Vector3(5,0,0), walkPhase:0};
        LAN.guestActor = actor;
        tagEnemyRig(actor, parts);
        scene.add(parts.group);
        enemies.push(actor);
        animateEnemy(actor, 0.016, 5);
        const control = [];
        LAN.channel = {readyState:'open', bufferedAmount:0, send: wire => control.push(wire)};
        LAN.connected = true; player.life = 0;
        nearbySession = {host:role === 'host'};
        LAN.hostAvatar = actor;
        const changes = [];
        function pose() {
          animateEnemy(actor, 0, 5);
          scene.updateMatrixWorld(true);
          return [detailed ? parts.J.hips : parts.body,
            detailed ? parts.J.shR : parts.armR,
            detailed ? parts.J.hipL : parts.legL,
            detailed ? parts.J.gun : parts.gun].map(j => j?.matrixWorld.elements.join(',')).join('|');
        }
        for (const action of Object.keys(LAN_ACTION_DURATION)) {
          actor.netPose = null;
          const before = pose();
          LAN.role = role === 'host' ? 'guest' : 'host';
          lanNearbyAction(action);
          LAN.role = role;
          nearbyReceive(nearbySession, {data:control.pop()}, false);
          if (pose() !== before) changes.push(action);
        }
        actor.netPose = null;
        const walk = pose();
        animateEnemy(actor, .1, 5);
        const gaitChanged = walk !== pose();
        if (role === 'host') { actor.dead = true; spawnRagdoll(actor); }
        else lanApplyNearbyActor(actor, {alive:false, yaw:0, hp:0, life:0}, false);
        enemies.splice(enemies.indexOf(actor), 1);
        const oldBody = ragdolls[0];
        if (role === 'host') defaultOnRespawn(actor, [0,0]);
        else lanApplyNearbyActor(actor, {alive:true, yaw:0, pitch:0, x:0, y:1.7,z:0, hp:100, life:1}, false);
        actor.vel.set(5,0,0);
        animateEnemy(actor, .016, 5);
        scene.updateMatrixWorld(true);
        const ray = new THREE.Raycaster(new THREE.Vector3(0,1.25,-5),new THREE.Vector3(0,0,1));
        const hit = ray.intersectObject(actor.parts.group, true)[0];
        points.push({ detailed, role, changes, gaitChanged, alive:!actor.dead, rebuilt:actor.parts !== parts,
          attached:actor.parts.group.parent === scene, retired:ragdolls.length === 0 && !parts.group.parent &&
            (!oldBody.sd || !oldBody.sd.container.parent) && (!oldBody.boxParts || oldBody.boxParts.every(p => p.obj.parent === parts.group)),
          roster:enemies.includes(actor), hittable:hit?.object.userData.enemyRef === actor,
          yaw:actor.parts.group.rotation.y });
        scene.remove(actor.parts.group);
        enemies.length = 0;
      }
    }
    return JSON.stringify(points);
  })()`);
  for (const sample of JSON.parse(evidence)) {
    for (const check of ['alive','rebuilt','attached','retired','roster','hittable']) assert.ok(sample[check], JSON.stringify(sample));
    assert.equal(sample.yaw, sample.detailed ? Math.PI : 0);
    assert.deepEqual(sample.changes, ['jump','land','crouch','slide','sprint','aim','fire','reload','swap']);
    assert.equal(sample.gaitChanged, true);
  }
});

test('Nearby timeout settles host lead, guest lead and ties into one final frame', () => {
  for (const [h, g, winner] of [[2,1,'host'],[1,2,'guest'],[1,1,'draw']]) {
    const { run, tags } = fixture();
    run(source('01_core.js'));
    run(source('73_nearby.js'));
    run(`LAN.role = 'host'; LAN.connected = true; LAN.deadline = 1000; LAN.guestSlot = 1;
      const pos = {x:0,y:1.7,z:0};
      player.pos = pos; player.kills = ${h}; player.life = 0; player.health = 0;
      LAN.guestActor = {pos, health:0, dead:true, life:0, kills:${g}};
      let finals = [];
      lanSend = frame => { finals.push(frame); return true; };
      lanNearbyFrame(1000, 16);
      lanNearbyFrame(1020, 20);`);
    assert.equal(run('finals.length'), 1);
    assert.equal(run('finals[0].winner'), winner);
    assert.equal(tags['lan-result-score'].textContent, `YOU ${h} · ${g} OPPONENT`);
    run(`nearbySession = {host:false}; LAN.role = 'guest'; LAN.tick = 0; LAN.over = false;
      LAN.hostAvatar = {pos, dead:true, life:0};
      nearbyReceive(nearbySession, {data:JSON.stringify(finals[0])}, false);`);
    assert.equal(run('LAN.winner'), winner);
    assert.equal(tags['lan-result-title'].textContent, winner === 'draw' ? 'DRAW' : winner === 'guest' ? 'VICTORY' : 'DEFEAT');
    assert.equal(tags['lan-result-score'].textContent, `YOU ${g} · ${h} OPPONENT`);
  }
});

test('short Nearby actions traverse the control channel in both directions exactly once per life', () => {
  for (const host of [true, false]) {
    for (const action of ['jump', 'land', 'slide', 'fire', 'reload', 'swap']) {
      const { run } = fixture();
      run(source('73_nearby.js'));
      run(`globalThis.out = [];
        LAN.channel = {readyState:'open', bufferedAmount:0, send: wire => out.push(wire)};
        LAN.connected = true; LAN.over = false; LAN.role = '${host ? 'guest' : 'host'}';
        player.dead = false; player.life = 2; player.netActionId = 0;
        lanNearbyAction('${action}');
        const remote = {life:2};
        nearbySession = {host:${host}};
        LAN.guestActor = LAN.hostAvatar = remote;
        const receive = wire => nearbyReceive(nearbySession, {data:wire}, false);
        receive(out[0]);
        remote.netPose.pulses['${action}'] = .05;
        receive(out[0]);`);
      assert.equal(run(`remote.netPose.pulses['${action}']`), .05);
      run(`const newer = {...JSON.parse(out[0]), id:3};
        receive(JSON.stringify(newer));
        remote.netPose.pulses['${action}'] = .05;
        receive(JSON.stringify({...newer, id:2}));`);
      assert.equal(run(`remote.netPose.pulses['${action}']`), .05);
      run(`remote.life = 3; receive(out[0])`);
      assert.equal(run(`remote.netPose.pulses['${action}']`), .05);
    }
  }
});

test('authoritative lethal damage is counted once and mirrored to both views through the wire', () => {
  for (const killerRole of ['host', 'guest']) {
    const {run, tags} = fixture();
    run(fs.readFileSync('vendor/three-bundle.min.js', 'utf8'));
    run("globalThis.IS_TOUCH = false");
    for (const file of ['01_core.js', '35_modes.js', '40_enemies.js', '73_nearby.js']) run(source(file));
    for (const [file, fn] of [['20_player.js', 'damagePlayer'], ['57_stations.js', 'downPlayer'], ['70_main.js', 'killPlayer']]) {
      const code = source(file);
      const start = code.indexOf('function ' + fn + '(');
      run(code.slice(start, code.indexOf('\n}', start) + 2));
    }
    run(`
      Object.assign(globalThis, {
        gameT:1, paused:false, gameEnded:false, perks:[], godMode:false,
        CFG:{score:{kill:1,headshot:1}}, kills:0, mouse1Down:false, colliders:[],
        addScore(){}, addCredits(){}, addFieldCharge(){}, showHitmarker(){}, spawnBlood(){},
        spawnRagdoll(){}, registerKillT(){}, registerStreakKill(){}, playSound(){},
        dropPickup(){}, dropPowerUp(){}, clearInputState(){}, showDamageFx(){}, updateHudHealth(){},
        stopMusic(){}, showCenterMsg(){}, $id:id => lanEl(id), animateEnemy(){}, distToPlayer(){return 0}
      });
      globalThis.document = {};
      const body = (x, z, team, isPlayer) => ({
        pos:new THREE.Vector3(x, isPlayer ? 1.7 : 0, z), vel:new THREE.Vector3(),
        team, kind:1, isPlayer, health:20, armor:0, kills:0, deaths:0, life:0,
        yaw:0, pitch:0, parts:{group:{updateMatrixWorld(){}}}
      });
      const host = body(0, 0, 'ffa_you', true), guest = body(0, 6, 'ffa_guest', false);
      const localGuest = body(0, 6, 'ffa_guest', true), remoteHost = body(0, 0, 'ffa_you', false);
      const mode = MODES.ffa;
      getActiveMode = () => mode;
      mode.lanDuel = true; mode.targetScore = 10; mode.timeLeft = 9; mode.roster = [host, guest];
      const wires = [];
      LAN.channel = {readyState:'open', bufferedAmount:0, send:data => wires.push(data)};
      LAN.connected = true; LAN.guestSlot = 1; LAN.target = 10; LAN.deadline = 10000;
      LAN.guestActor = guest; LAN.hostAvatar = remoteHost; LAN.lastShotId = LAN.shotId = 0;
      const forward = data => nearbyReceive(nearbySession, {data}, false);
      globalThis.camera = {position:new THREE.Vector3(0,1.2,6), quaternion:new THREE.Quaternion()};
      player = localGuest; LAN.role = 'guest';
      lanOnShot({dmg:50});
      const shot = wires.pop();
      wires.length = 0;
      player = host; LAN.role = 'host'; nearbySession = {host:true};
      if ('${killerRole}' === 'guest') { forward(shot); forward(shot); }
      else {
        damageEnemy(guest, 50, null, false, false, 'AR', host);
        damageEnemy(guest, 50, null, false, false, 'AR', host);
      }
      lanNearbyFrame(1000, 16);
      const live = wires.at(-1);
      const hostView = mode.hudModel();
      LAN.target = mode.targetScore = 1;
      lanNearbyFrame(1020, 20);
      const final = wires.at(-1);
      LAN.over = false; LAN.tick = 0; LAN.role = 'guest'; LAN.slot = 1; player = localGuest;
      gameEnded = false; nearbySession = {host:false};
      forward(live);
      const guestView = mode.hudModel();
      forward(final);
      forward(live);
      forward(JSON.stringify({...JSON.parse(live), tick:LAN.tick+10, winner:null}));
      const guestFinal = mode.hudModel();
      const result = {hostView, guestView, guestFinal, winner:LAN.winner, deaths:[host.deaths, guest.deaths]};
    `);
    const result = JSON.parse(run('JSON.stringify(result)'));
    const hostWon = killerRole === 'host';
    assert.equal(result.hostView.left, 'YOU ' + Number(hostWon));
    assert.equal(result.hostView.right, 'OPPONENT ' + Number(!hostWon));
    assert.equal(result.guestView.left, 'YOU ' + Number(!hostWon));
    assert.equal(result.guestView.right, 'OPPONENT ' + Number(hostWon));
    assert.equal(result.guestView.time, result.hostView.time);
    assert.equal(result.winner, killerRole);
    assert.equal(result.guestFinal.left, result.guestView.left);
    assert.equal(result.guestFinal.right, result.guestView.right);
    assert.deepEqual(result.deaths, [Number(!hostWon), Number(hostWon)]);
    assert.equal(tags['lan-result-title'].textContent, hostWon ? 'DEFEAT' : 'VICTORY');
  }
});

test('offline codes are smaller than OB2 and round-trip through the shipped QR codec', async () => {
  const vmGlobals = {Blob, Response, CompressionStream, DecompressionStream, atob, btoa, Uint8ClampedArray};
  const context = vm.createContext(vmGlobals);
  for (const filename of ['vendor/qrcode-generator.js', 'vendor/jsQR.js', 'src/73_nearby.js']) {
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context);
  }
  const sdp = [
    'v=0', 'o=- 1234567 2 IN IP4 127.0.0.1', 's=-', 't=0 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    'a=ice-ufrag:rPwi', 'a=ice-pwd:4VMaE7yoABodrvzP8L9NB8', 'a=sctp-port:5000',
    'a=candidate:10 1 udp 2113937151 61b7264c-0e92-4d0a-8bd3-47990c93c263.local 45109 typ host',
    'a=candidate:11 1 udp 2113937151 192.168.1.10 45109 typ host',
    'a=end-of-candidates', ''
  ].join('\r\n');
  context.description = {type:'offer', sdp};
  const use = script => vm.runInContext(script, context);
  for (const type of ['offer', 'answer']) {
    context.description.type = type;
    const decoded = await use(`(async () => {
      const code = await nearbyEncode(description);
      const qr = qrcode(0, 'L');
      qr.addData(code, 'Byte');
      qr.make();
      const count = qr.getModuleCount(), unit = 5, margin = 4;
      const size = (count + margin * 2) * unit;
      const rgba = new Uint8ClampedArray(size * size * 4).fill(255);
      for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) {
        if (!qr.isDark(row, col)) continue;
        for (let dy=0; dy<unit; dy++) for (let dx=0; dx<unit; dx++) {
          const i = ((row * unit + margin * unit + dy) * size + col * unit + margin * unit + dx) * 4;
          rgba[i] = rgba[i+1] = rgba[i+2] = 0;
        }
      }
      const scanned = jsQR(rgba, size, size, {inversionAttempts:'dontInvert'}).data;
      const old = new Blob([description.sdp]).stream().pipeThrough(new CompressionStream('deflate'));
      const legacy = 'OB2' + code[3] + '.' + btoa(String.fromCharCode(...new Uint8Array(await new Response(old).arrayBuffer())));
      return {code, legacy, decoded:await nearbyDecode(scanned, description.type), oldDecoded:await nearbyDecode(legacy, description.type)};
    })()`);
    assert.equal(decoded.decoded.sdp, sdp);
    assert.equal(decoded.decoded.type, type);
    assert.deepEqual(decoded.decoded, decoded.oldDecoded);
    assert.ok(decoded.code.length < decoded.legacy.length);
  }
  context.description.sdp = sdp.replace('typ host', 'typ relay');
  assert.equal(await use("(async () => (await nearbyDecode(await nearbyEncode(description), 'answer')).sdp.includes('typ relay'))()"), false);
  await assert.rejects(use("nearbyDecode('OB1R.' + btoa(description.sdp), 'answer')"), /Only local/);
  await assert.rejects(use("nearbyDecode('OB2I.YQ==', 'answer')"), /reply code/);
});
