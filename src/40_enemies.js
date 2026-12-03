// ============ ENEMIES & AI ============
'use strict';
// Simple humanoid: body box + head box + limbs, tinted materials, ragdoll-lite death.
const enemies = [];
// timestamps of landed melee hits (global damage cap)
let meleeHits = [];

const EMAT = {
  skin: new THREE.MeshStandardMaterial({ color: 0x9c7a5e, roughness: 0.9 }),
  cloth: new THREE.MeshStandardMaterial({ color: 0x4a5240, roughness: 0.95 }),
  cloth2: new THREE.MeshStandardMaterial({ color: 0x3d4450, roughness: 0.95 }),
  vest: new THREE.MeshStandardMaterial({ color: 0x2a2e26, roughness: 0.9 }),
  head: new THREE.MeshStandardMaterial({ color: 0x9c7a5e, roughness: 0.9 }),
  helmet: new THREE.MeshStandardMaterial({ color: 0x394134, roughness: 0.85, metalness: 0.1 }),
  gun: new THREE.MeshStandardMaterial({ color: 0x1f2126, roughness: 0.6, metalness: 0.4 }),
  eye: new THREE.MeshBasicMaterial({ color: 0xff2222 })
};

// Enemy body proportions (meters)
const E_DIM = {
  bodyW: 0.5, bodyH: 0.62, bodyD: 0.3,
  // hip height
  pelvisH: 0.95,
  headS: 0.26,
  legH: 0.9, legR: 0.09,
  armH: 0.68, armR: 0.06
};

function makeEnemyMesh(kind, team) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  const isFriendly = (team === 'friendly');
  const torso = new THREE.Mesh(new THREE.BoxGeometry(E_DIM.bodyW, E_DIM.bodyH, E_DIM.bodyD), isFriendly ? EMAT.cloth2 : (kind === 1 ? EMAT.cloth2 : EMAT.cloth));
  torso.position.y = E_DIM.pelvisH + E_DIM.bodyH / 2;
  const vest = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.42, 0.36), EMAT.vest);
  vest.position.y = E_DIM.pelvisH + 0.42;
  const head = new THREE.Mesh(new THREE.BoxGeometry(E_DIM.headS, E_DIM.headS, E_DIM.headS), EMAT.head);
  head.position.y = E_DIM.pelvisH + E_DIM.bodyH + E_DIM.headS / 2 + 0.03;
  const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.3), EMAT.helmet);
  helmet.position.y = E_DIM.pelvisH + E_DIM.bodyH + 0.26;
  if (isFriendly) {
    const friendlyTint = new THREE.Color(0x3880c8);
    for (const m of [torso, vest, helmet]) {
      if (m.material && typeof m.material.clone === 'function') {
        m.material = m.material.clone();
        if (m.material.color && typeof m.material.color.lerp === 'function') m.material.color.lerp(friendlyTint, 0.65);
        m.userData.clonedTint = true;
      }
    }
    const iffMat = new THREE.MeshBasicMaterial({ color: 0x38b6ff });
    const iff = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), iffMat);
    iff.userData.clonedTint = true;
    iff.name = 'iffMarker';
    iff.position.set(0, E_DIM.pelvisH + E_DIM.bodyH + 0.38, 0);
    body.add(iff);
    g.userData.iff = iff;
  }
  // eyes (glow, creepy at dusk)
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.02), EMAT.eye);
  eyeL.position.set(-0.06, E_DIM.pelvisH + E_DIM.bodyH + 0.07, -E_DIM.headS / 2 - 0.005);
  const eyeR = eyeL.clone(); eyeR.position.x = 0.06;
  // arms (static swing groups)
  const armL = new THREE.Group(); armL.position.set(-(E_DIM.bodyW / 2 + E_DIM.armR), E_DIM.pelvisH + E_DIM.bodyH - 0.05, 0);
  const armR = new THREE.Group(); armR.position.set(E_DIM.bodyW / 2 + E_DIM.armR, E_DIM.pelvisH + E_DIM.bodyH - 0.05, 0);
  for (const a of [armL, armR]) {
    const upper = new THREE.Mesh(new THREE.BoxGeometry(E_DIM.armR * 2, E_DIM.armH / 2, E_DIM.armR * 2), EMAT.cloth);
    upper.position.y = -E_DIM.armH / 4;
    a.add(upper);
  }
  // legs
  const legL = new THREE.Group(); legL.position.set(-0.12, E_DIM.pelvisH, 0);
  const legR = new THREE.Group(); legR.position.set(0.12, E_DIM.pelvisH, 0);
  for (const l of [legL, legR]) {
    const upper = new THREE.Mesh(new THREE.BoxGeometry(E_DIM.legR * 2, E_DIM.legH / 2, E_DIM.legR * 2), EMAT.cloth2);
    upper.position.y = -E_DIM.legH / 4;
    l.add(upper);
  }
  // enemy rifle (simple)
  const egun = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.5), EMAT.gun);
  egun.position.set(0.18, E_DIM.pelvisH + 0.35, -0.25);
  // hitboxes (invisible, slightly larger)
  const hbMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitBody = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.60, 0.5), hbMat);
  hitBody.position.y = 1.24;
  const hitHead = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), hbMat);
  hitHead.position.y = E_DIM.pelvisH + E_DIM.bodyH + 0.16;

  for (const m of [torso, vest, head, helmet, eyeL, eyeR, egun]) { m.castShadow = true; }
  armL.children[0].castShadow = true; armR.children[0].castShadow = true;
  legL.children[0].castShadow = true; legR.children[0].castShadow = true;

  body.add(torso); body.add(vest); body.add(head); body.add(helmet); body.add(eyeL); body.add(eyeR);
  body.add(armL); body.add(armR); body.add(legL); body.add(legR); body.add(egun);
  g.add(body); g.add(hitBody); g.add(hitHead);
  return { group: g, body: body, torso: torso, head: head, gun: egun, armL: armL, armR: armR, legL: legL, legR: legR, hitBody: hitBody, hitHead: hitHead };
}

function enemyDifficulty(en) {
  return en && en.team && typeof player !== 'undefined' && player && en.team === player.team
    ? CORE.difficulty('regular') : diff();
}

function spawnEnemy(kind, x, z, opts) {
  const spawnOpts = opts || {};
  let parts = null;
  // Auto uses lightweight touch geometry; explicit detailed uses the articulated
  // procedural soldier on any device. Detail is page-latched to avoid mixing
  // actor/resource layouts mid-combat; input and enemy behavior are unchanged.
  const detail = typeof graphicsAtBoot === 'function'
    ? graphicsAtBoot(IS_TOUCH).enemyDetailed
    : CORE.graphicsSettings({}, typeof IS_TOUCH !== 'undefined' && IS_TOUCH).enemyDetailed;
  const spawnTeam = spawnOpts.team || 'enemy';
  if (detail) {
    const sd = (typeof buildSoldier === 'function') ? buildSoldier(kind, spawnTeam) : null;
    parts = sd ? { group: sd.group, body: sd.group, J: sd.J, hitBody: sd.hitBody, hitHead: sd.hitHead, hitLegs: sd.hitLegs, soldier: true, iff: sd.iff } : makeEnemyMesh(kind, spawnTeam);
  } else {
    parts = makeEnemyMesh(kind, spawnTeam);
  }
  const scale = CORE.enemyScale(kind);
  parts.group.scale.set(scale, scale, scale);
  const curWave = typeof getWaveNum === 'function' ? getWaveNum() : (typeof waveNum !== 'undefined' ? waveNum : 1);
  const specialHp = (typeof waveSpecial !== 'undefined' && waveSpecial && waveSpecial.hpMul)
    ? waveSpecial.hpMul : 1;
  const isElite = !!spawnOpts.elite;
  const victoryWave = (typeof CFG !== 'undefined' && CFG && CFG.wave && CFG.wave.victoryWave) ? CFG.wave.victoryWave : 15;
  const hp = CORE.enemyMaxHealth(kind, CFG.ai.maxHealth, curWave, victoryWave, enemyDifficulty({team: spawnTeam}).hp, specialHp, isElite);
  const dx = player.pos.x - x, dz = player.pos.z - z;
  const initYaw = (dx !== 0 || dz !== 0) ? Math.atan2(dx, dz) : 0;
  const en = {
    team: spawnTeam,
    spawnProtectionT: (typeof spawnOpts.spawnProtection === 'number')
      ? spawnOpts.spawnProtection
      : (spawnOpts.spawnProtection ? (typeof CORE !== 'undefined' ? CORE.SPAWN_PROTECTION_DURATION : 2.0) : 0),
    // flashbang / stun grenade timers
    blindT: 0, stunT: 0,
    elite: isElite,
    kind: kind,
    // 0=runner(melee), 1=rifleman, 2=tank(slow heavy)
    eliteRing: null,
    pos: new THREE.Vector3(x, 0, z),
    vel: new THREE.Vector3(),
    yaw: initYaw,
    health: hp, maxHealth: hp,
    dead: false, deathT: 0,
    parts: parts,
    state: 'spawn',
    stateT: 0,
    nextShot: 0,
    strafeDir: Math.random() < 0.5 ? 1 : -1,
    // Set at spawn from the wave's unlocked behaviours; shielded units never flank
    // (their whole point is a frontal push you have to get around).
    // Scouts flank by definition — that is their whole job. Shielded units and
    // grenadiers never do. Everyone else flanks once the wave-8 behaviour unlocks.
    flanker: CORE.isEnemyFlanker(kind, typeof waveBehaviours !== 'undefined' && waveBehaviours.flanking, Math.random()),
    // Flank for a while, then commit. Without a window a fast flanker orbits forever.
    flankT: CORE.flankWindow(Math.random()),
    strafeT: 0,
    walkPhase: Math.random() * 10,
    sepR: CORE.enemySeparationRadius(kind),
    // speedMul is the single knob every movement state multiplies through, so a
    // Blitz wave and an elite roll stack here rather than as new cases in moveEnemy.
    speedMul: CORE.enemySpawnSpeedMultiplier(Math.random(), isElite,
      (typeof waveSpecial !== 'undefined' && waveSpecial && waveSpecial.speedMul) ? waveSpecial.speedMul : 1),
    attackT: 0,
    hitBody: parts.hitBody,
    hitHead: parts.hitHead
  };
  // Visual tell: the shielded unit is steel-blue and slightly larger, so a player
  // knows to flank before they have wasted a magazine on the plate.
  // (The soldiers carry the same tells in their kit colours.)
  const KIND_TINT = { 3: 0x4a6fa5, 4: 0x8fd66a, 5: 0xd6a24a, 6: 0xb83a30 };
  if (KIND_TINT[kind] !== undefined && !parts.soldier) {
    const tint = new THREE.Color(KIND_TINT[kind]);
    parts.group.traverse(function (o) {
      if (o.isMesh && o !== parts.hitBody && o !== parts.hitHead && o.material) {
        o.material = o.material.clone();
        if (o.material.color) o.material.color.lerp(tint, 0.55);
        o.userData.clonedTint = true;
      }
    });
  }
  tagEnemyRig(en, parts);
  // Place the mesh immediately; otherwise it renders and raycasts at the world origin for its first frame.
  parts.group.position.set(x, 0, z);
  parts.group.rotation.y = parts.soldier ? initYaw : (initYaw + Math.PI);
  if (parts.group && typeof parts.group.updateMatrixWorld === 'function') parts.group.updateMatrixWorld(true);
  if (typeof scene !== 'undefined' && scene && typeof scene.add === 'function') scene.add(parts.group);
  enemies.push(en);
  return en;
}

function tagEnemyRig(en, parts) {
  parts.hitBody.userData = { enemyRef: en, isHead: false };
  parts.hitHead.userData = { enemyRef: en, isHead: true };
  // tag ALL visible meshes with the enemy ref too, so raycast world-hits resolve as
  // enemy body hits. Anything on a soldier's head joint (helmet, NVGs) is the head.
  const headJ = parts.J ? parts.J.head : null;
  parts.group.traverse(function (o) {
    if (o.isMesh && o !== parts.hitBody && o !== parts.hitHead) {
      let onHead = false;
      for (let q = o.parent; headJ && q; q = q.parent) if (q === headJ) { onHead = true; break; }
      Object.assign(o.userData, { enemyRef: en, isHead: onHead, enemyFlesh: true });
    }
  });
  if (parts.hitLegs) parts.hitLegs.userData = { enemyRef: en, isHead: false, isLegs: true };
}

function disposeEnemyGeometry(en) {
  if (!en) return;
  const p = en.parts ? en.parts : en;
  if (!p || !p.group || p._geometryDisposed) return;
  p._geometryDisposed = true;
  // Soldier geometry is shared by every clone of its template; only the per-clone
  // skeleton (its bone texture) is freed.
  if (p.soldier) {
    const sk = (p.group.userData && p.group.userData.skeletons) || [];
    for (let i = 0; i < sk.length; i++) {
      if (sk[i] && !sk[i]._disposed) {
        sk[i]._disposed = true;
        if (typeof sk[i].dispose === 'function') sk[i].dispose();
      }
    }
    return;
  }
  // Tinted shielded units own cloned materials; everything else shares them.
  const disposedMats = new Set();
  p.group.traverse(function (o) {
    if (o.userData && o.userData.clonedTint && o.material && !disposedMats.has(o.material)) {
      disposedMats.add(o.material);
      if (typeof o.material.dispose === 'function') o.material.dispose();
    }
  });
  const disposedGeos = new Set();
  p.group.traverse(function (o) {
    if (o.geometry && !disposedGeos.has(o.geometry)) {
      disposedGeos.add(o.geometry);
      if (typeof o.geometry.dispose === 'function') o.geometry.dispose();
    }
  });
}

// Shielded advancers (kind 3) carry a frontal plate: shots into the front arc are
// mostly absorbed, so they have to be flanked, headshot or grenaded. This is the
// wave-9+ answer to "the back half is the same fight with more bodies".
function shieldMultiplier(en, point) {
  if (en.kind !== 3 || !point) return 1;
  return CORE.shieldMultiplier(en.kind, en.pos.x, en.pos.z, en.yaw, point.x, point.z);
}

const _hitDir = new THREE.Vector3();
const _shieldNormOut = { x: 0, y: 0, z: 0 };

// One multiplier for "how hard does this actor hit", driven by its earned loadout
// (Gun Game tiers). Anything without a multiplier hits at its normal damage.
function actorDamageMul(actor) {
  if (!actor) return 1;
  const m = actor.dmgMul;
  return (typeof m === 'number' && isFinite(m) && m > 0) ? m : 1;
}

function damageEnemy(en, dmg, point, isHead, throughCover, weaponType, attacker, weaponName) {
  if (en.dead) return;
  if (en.spawnProtectionT > 0) return;
  // A LAN guest's local copy of the host is a visual proxy: it shows hit feedback
  // but owns no health, because the host tab decides whether a shot landed.
  if (en.netProxy) {
    if (typeof showHitmarker === 'function') showHitmarker(isHead, CORE.hitmarkerTier(1, throughCover, false));
    if (typeof spawnBlood === 'function') spawnBlood(point, isHead, weaponType);
    return;
  }
  const activeMode = typeof getActiveMode === 'function' ? getActiveMode() : null;
  const isSettled = (typeof matchSettled === 'function')
    ? matchSettled()
    : ((typeof gameEnded !== 'undefined' && gameEnded) || (!!(activeMode && activeMode.id && activeMode.id !== 'survival') && typeof activeMode.isOver === 'function' && activeMode.isOver()));
  if (isSettled) return;
  const sourceActor = attacker || (typeof player !== 'undefined' ? player : null);
  // Gun Game bots hit harder or softer depending on the tier weapon they earned.
  const attackerMul = (typeof actorDamageMul === 'function') ? actorDamageMul(sourceActor) : 1;
  if (attackerMul !== 1) dmg = dmg * attackerMul;
  // Remember how the blow landed so credited-kill rules (the Gun Game ladder) can
  // tell a weapon kill from an unowned blast, sentry or environment kill.
  en.lastDamageType = (typeof weaponType === 'string' && weaponType) ? weaponType : undefined;
  en.lastDamageWeapon = weaponName || weaponType || 'Unknown';
  const allowFriendlyFire = (typeof CFG !== 'undefined' && CFG && CFG.friendlyFire === true) || (sourceActor && sourceActor.friendlyFire === true) || (en && en.friendlyFire === true);
  if (sourceActor) {
    const isAlly = (typeof CORE !== 'undefined' && typeof CORE.isFriendlyFire === 'function')
      ? CORE.isFriendlyFire(sourceActor, en)
      : (((sourceActor.team || (sourceActor.isPlayer ? 'friendly' : (sourceActor.kind !== undefined ? 'enemy' : 'friendly'))) === (en.team || 'enemy')));
    if (isAlly && !allowFriendlyFire) return;
  }
  const isPlayerSource = !!(sourceActor && (sourceActor === player || sourceActor.isPlayer));
  const isHostileTarget = !sourceActor || (en.team ? en.team !== (sourceActor.team || 'friendly') : true);
  const isSourceDead = !!(sourceActor && sourceActor.dead);
  // Remember where this shot came from and what it struck. If it turns out to be
  // the killing blow, the ragdoll is launched along it.
  en._lastHitNode = isHead ? 'head' : 'chest';
  if (point) {
    const hx = point.x - en.pos.x, hz = point.z - en.pos.z;
    const hl = Math.hypot(hx, hz) || 1;
    en._lastHitDirX = hx / hl;
    en._lastHitDirZ = hz / hl;
  }
  en._lastHitForce = dmg;
  const shield = isHead ? 1 : shieldMultiplier(en, point);
  if (shield < 1) {
    CORE.shieldDeflectNormal(en.yaw, _shieldNormOut);
    if (typeof fxShieldDeflect === 'function') fxShieldDeflect(point, _shieldNormOut);
    spawnImpact(point, _shieldNormOut, null, null, weaponType);
    if (point) playSound3D(CORE.shieldDeflectSound(), point.x, point.y, point.z, CORE.SPATIAL_IMPACT_MAX_DIST);
    if (isPlayerSource && isHostileTarget && !isSourceDead) showCenterMsgThrottled('SHIELDED — FLANK IT');
  }
  // INSTA-KILL turns any connecting shot lethal, including one that a shield
  // would otherwise have absorbed.
  const lethal = isPlayerSource && isHostileTarget && !isSourceDead && typeof powerActive === 'function' && powerActive('instakill');
  en.health -= lethal ? en.health + 1 : dmg * shield;
  const isKill = en.health <= 0;
  if (isPlayerSource && isHostileTarget && !isSourceDead) {
    const tier = CORE.hitmarkerTier(shield, throughCover, isKill);
    showHitmarker(isHead, tier);
    addCredits(CORE.creditsForDamage(isKill, isHead));
    addFieldCharge(lethal ? dmg : dmg * shield);
  }
  spawnBlood(point, isHead, weaponType);
  if (point) {
    const fromPos = (sourceActor && sourceActor.pos) ? sourceActor.pos : (typeof player !== 'undefined' ? player.pos : null);
    if (fromPos) _hitDir.set(point.x - fromPos.x, 0, point.z - fromPos.z).normalize();
    if (isHead && CORE.enemyHasHelmet(en.kind)) {
      if (typeof fxHeadshotSparks === 'function') fxHeadshotSparks(point, _hitDir);
      if (typeof flashLight === 'function') flashLight(point, 0xffd080, 0.8, 3.0, 0.04);
      playSound3D(CORE.helmetHitSound(true), point.x, point.y, point.z, CORE.SPATIAL_IMPACT_MAX_DIST);
    }
    if (en.parts && en.parts.soldier && typeof soldierHitReact === 'function') {
      // flinch: the torso (or head) springs away from the round
      soldierHitReact(en, _hitDir, Math.min(1.5, dmg / 40), isHead);
    }
  }
  if (isKill) killEnemy(en, isHead, sourceActor, en.lastDamageType);
  else {
    // flinch + alert
    en.stateT = 0;
    if (en.state === 'idle' || en.state === 'patrol') en.state = 'chase';
  }
}

const _killImpulseOut = { force: 0, y: 0 };

function killEnemy(en, isHead, killer, damageType) {
  const sourceActor = killer || (typeof player !== 'undefined' ? player : null);
  const isPlayerKiller = !!(sourceActor && (sourceActor === player || sourceActor.isPlayer));
  const isHostileTarget = !sourceActor || (en.team ? en.team !== (sourceActor.team || 'friendly') : true);
  const isSourceDead = !!(sourceActor && sourceActor.dead);
  const isQualifyingKill = isPlayerKiller && isHostileTarget && !isSourceDead;
  en.dead = true; en.deathT = 0;
  // Physics, not a clip. Impulse magnitude is capped so a heavy hit tumbles a body
  // rather than firing it across the arena.
  const impulse = CORE.enemyKillImpulse(en._lastHitForce, isHead, Math.random(), _killImpulseOut);
  spawnRagdoll(en, {
    node: en._lastHitNode || 'chest',
    x: (en._lastHitDirX || 0) * impulse.force,
    y: impulse.y,
    z: (en._lastHitDirZ || 0) * impulse.force,
    spread: 0.3
  });
  if (isQualifyingKill) {
    const eliteMul = en.elite ? CORE.ELITE.scoreMul : 1;
    addScore((CFG.score.kill + (isHead ? CFG.score.headshot : 0)) * eliteMul,
      en.elite ? 'ELITE DOWN' : isHead ? 'Headshot kill' : 'Hostile down');
    if (en.elite) addCredits(CORE.creditsForDamage(true, isHead) * (CORE.ELITE.creditMul - 1));
    // multi-kill streak bonus (2+ kills within 4 s)
    registerKillT();
    kills++;
    if (typeof noteModeKill === 'function' && (typeof getActiveMode !== 'function' || !getActiveMode() || getActiveMode().id === 'survival')) noteModeKill(en.lastDamageWeapon || damageType || 'Unknown');
    if (isHead) headshots++;
    // Power-ups roll before the ordinary ammo/med table: a MAX AMMO that also
    // dropped a magazine would waste the drop.
    if (CORE.powerUpDropped(Math.random())) dropPowerUp(en.pos);
    else dropPickup(en.pos);
    registerStreakKill();
    playSound(CORE.killConfirmationSound(isHead, en.elite, en.kind === 2));
  }
  const activeMode = typeof getActiveMode === 'function' ? getActiveMode() : null;
  if (activeMode && typeof activeMode.onDeath === 'function') activeMode.onDeath(en, sourceActor);
  if (activeMode && typeof activeMode.onKill === 'function') activeMode.onKill(en, isHead, sourceActor, (typeof damageType === 'string') ? damageType : en.lastDamageType);
}

// Horizontal distance from an enemy to the player.
function distToPlayer(en) {
  return CORE.horizDist(en.pos.x, en.pos.z, player.pos.x, player.pos.z);
}

// Feet-to-feet vertical separation. distToPlayer is horizontal by design (BUG-02)
function vertGapToPlayer(en) {
  return (player.pos.y - eyeHeight()) - en.pos.y;
}

// ---- Shared flow field ------------------------------------------------------
// One breadth-first flood from the player's cell serves every enemy, so pathing
// cost is independent of enemy count. Static walkability + the same target cell
// produce exactly the same field, so retain it until either input changes. Stuck
// recovery still forces a refresh by resetting flowCellX below.
let flowT = 0, flowCellX = -9999, flowCellZ = -9999;
let _flowGrid = null;
const FLOW_INTERVAL = 0.25;
const _flowDir = { x: 0, z: 0 };
// Bot targets need their own flood distances, never mutations of the player's
// shared field. Reuse static walkability and cache by target cell and grid.
const _targetFlows = new WeakMap();
function flowFieldForTarget(target) {
  const cx = Math.floor((target.pos.x - navGrid.originX) / navGrid.cell);
  const cz = Math.floor((target.pos.z - navGrid.originZ) / navGrid.cell);
  let cached = _targetFlows.get(target);
  if (!cached || cached.grid !== navGrid) {
    cached = { grid: navGrid, cx: NaN, cz: NaN, field: Object.assign({}, navGrid, {
      dist: new Int32Array(navGrid.dist.length), queue: new Int32Array(navGrid.queue.length)
    }) };
    _targetFlows.set(target, cached);
  }
  if (cached.cx !== cx || cached.cz !== cz) {
    CORE.computeFlowField(cached.field, target.pos.x, target.pos.z);
    cached.cx = cx; cached.cz = cz;
  }
  return cached.field;
}
function updateFlowField(dt) {
  if (!navGrid || typeof player === 'undefined' || !player || !player.pos) return;
  flowT -= dt;
  const cx = Math.floor((player.pos.x - navGrid.originX) / navGrid.cell);
  const cz = Math.floor((player.pos.z - navGrid.originZ) / navGrid.cell);
  if (navGrid === _flowGrid && cx === flowCellX && cz === flowCellZ) return;
  flowT = FLOW_INTERVAL;
  _flowGrid = navGrid;
  flowCellX = cx; flowCellZ = cz;
  CORE.computeFlowField(navGrid, player.pos.x, player.pos.z);
}

// Reusable output object for CORE.resolveAabbXZ to eliminate per-step GC allocations
const _enResolveOut = { axis: 'x', val: 0 };
// Reusable output object for CORE.resolveSeparationPush to eliminate per-frame GC allocations
const _sepOut = { pushX: 0, pushZ: 0, applied: false };
const _fallbackOut = { x: 0, z: 0 };
const _strafeOut = { x: 0, z: 0 };
const _flankOut = { x: 0, z: 0 };
const _enemyStateOut = { state: 'chase', stateT: 0, strafeT: 0, resetStateT: false };
const _pushoutOut = { pushX: 0, pushZ: 0, applied: false };
const _toPlayerDirOut = { x: 0, z: 0 };

// Steering: follow the flow field when closing distance, fall back to a direct
// vector when the field has nothing for this cell (e.g. an enemy shoved outside
// the walkable set by the separation pass).
function moveEnemy(en, dt, dist) {
  const cfg = CFG.ai;
  const target = en.target || player;
  const isTargetPlayer = !!(target && (target === player || target.isPlayer));
  const d = typeof dist === 'number' && isFinite(dist) ? dist : CORE.horizDist(en.pos.x, en.pos.z, target.pos.x, target.pos.z);
  CORE.enemyToPlayerDir(target.pos.x - en.pos.x, target.pos.z - en.pos.z, d, _toPlayerDirOut);
  const toPlayer = _toPlayerDirOut;
  const speed = CORE.enemyMoveSpeed(en.kind, en.state, d, cfg.rangedRange, en.speedMul, cfg);
  let mvx = toPlayer.x, mvz = toPlayer.z;
  if (en.state === 'take_cover' && en.coverPoint) {
    const cdx = en.coverPoint.x - en.pos.x;
    const cdz = en.coverPoint.z - en.pos.z;
    const cd = Math.hypot(cdx, cdz) || 0.001;
    mvx = cdx / cd; mvz = cdz / cd;
    if (!en._coverNavTarget) en._coverNavTarget = { pos: en.coverPoint };
    en._coverNavTarget.pos = en.coverPoint;
    const field = navGrid ? flowFieldForTarget(en._coverNavTarget) : null;
    const routed = field ? CORE.flowDirAt(field, en.pos.x, en.pos.z, _flowDir) : null;
    if (routed && cd > 2) { mvx = routed.x; mvz = routed.z; }
  } else if (en.state === 'in_cover') {
    mvx = 0; mvz = 0;
  } else if (en.state === 'peek' && en.coverPoint) {
    const peekPos = en._peekPoint || en.coverPoint;
    const pdx = peekPos.x - en.pos.x;
    const pdz = peekPos.z - en.pos.z;
    const pd = Math.hypot(pdx, pdz);
    if (pd > 0.05) { mvx = pdx / pd; mvz = pdz / pd; } else { mvx = 0; mvz = 0; }
  } else if (en.state === 'chase') {
    // Straight-line seek wedges on every wall corner in this arena; route instead.
    // Close in, steer directly so the final approach does not snap to cell centres.
    // Retain the shared player field; route other actors toward their own target.
    const field = d > 3 && navGrid ? (isTargetPlayer ? navGrid : flowFieldForTarget(target)) : null;
    const routed = field ? CORE.flowDirAt(field, en.pos.x, en.pos.z, _flowDir) : null;
    if (routed) { mvx = routed.x; mvz = routed.z; }
    // Flankers (wave 8+) bias sideways until they are close, so a pack stops
    // arriving as one clump down a single corridor.
    if (en.flanker) {
      en.flankT -= dt;
      const bias = CORE.flankBiasNow(en.flankT, d);
      CORE.stepFlankVelocity(mvx, mvz, en.strafeDir, bias, _flankOut);
      mvx = _flankOut.x; mvz = _flankOut.z;
    }
  } else if (en.state === 'fallback') {
    // straight back, with a sideways bias so it does not reverse into a corner
    const fv = CORE.enemyFallbackVelocity(toPlayer.x, toPlayer.z, en.strafeDir, _fallbackOut);
    mvx = fv.x; mvz = fv.z;
  } else if (en.state === 'strafe') {
    // circle-strafe the player
    const sv = CORE.enemyStrafeVelocity(toPlayer.x, toPlayer.z, en.strafeDir, _strafeOut);
    mvx = sv.x; mvz = sv.z;
    en.strafeT -= dt;
    if (en.strafeT <= 0) { en.strafeDir *= -1; en.strafeT = CORE.enemyStrafeDuration(Math.random()); }
  }
  en.vel.x = mvx * speed;
  en.vel.z = mvz * speed;
  // obstacle pushout (AABB vs point with radius) + step-up allowance
  const r = CORE.enemyColliderRadius(en.kind);
  const stepH = CORE.STEP_HEIGHT;
  const head = CORE.enemyHeadHeight(en.pos.y, en.kind);
  // Sub-stepped for the same reason the player is: a 0.1 s frame at chase speed
  // is half a metre of travel against 0.8 m walls.
  const nSteps = CORE.subStepCount(speed, dt, 0.3);
  const sdt = dt / nSteps;
  for (let s = 0; s < nSteps; s++) {
    en.pos.x += en.vel.x * sdt;
    en.pos.z += en.vel.z * sdt;
    const feet = en.pos.y;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!CORE.isColliderRelevantXZ(c.min.y, c.max.y, feet, head, stepH)) continue;
      if (CORE.resolveAabbXZ(en.pos.x, en.pos.z, r, c, _enResolveOut)) {
        if (_enResolveOut.axis === 'x') en.pos.x = _enResolveOut.val;
        else en.pos.z = _enResolveOut.val;
      }
    }
  }
  en.pos.x = Math.max(-mapBounds, Math.min(mapBounds, en.pos.x));
  en.pos.z = Math.max(-mapBounds, Math.min(mapBounds, en.pos.z));

  // Vertical resolve: find highest floor below feet + stepH
  const floorY = CORE.findFloorY(en.pos.x, en.pos.z, 0, colliders, en.pos.y, stepH, GROUND);
  en.pos.y = CORE.stepEnemyFallY(en.pos.y, floorY, dt, CORE.ENEMY_FALL_SPEED, stepH);
}

// LOS check: ray from enemy eye to player eye against static world
const losRay = new THREE.Raycaster();
const _losFrom = new THREE.Vector3();
const _losTo = new THREE.Vector3();
// round-robin: each enemy checks LOS at most every 3 frames
let losFrame = 0;
function hasLOS(en, target, force) {
  const tgt = target || en.target || player;
  // throttle: max 1/3 of enemies per frame do the raycast
  if (en._losSkip === undefined) en._losSkip = 0;
  if (!force && losFrame % 3 !== en._losSkip) { if (en._losCache === undefined) return false; return en._losCache; }
  // Riflemen ask twice on their own frame — once in the state machine, once in the
  // ranged-attack block. The old throttle only cached on SKIPPED frames, so the
  // second call redid a full-scene raycast. Cache per tick, not just per skip.
  if (!force && en._losTick === losFrame) return en._losCache;
  en._losTick = losFrame;
  _losFrom.set(en.pos.x, CORE.enemyEyeHeight(en.pos.y, en.kind, E_DIM.pelvisH, CORE.ENEMY_EYE_OFFSET_Y), en.pos.z);
  _losTo.copy(tgt.pos);
  const tgtEyeY = (tgt === player || (tgt && tgt.isPlayer)) ? tgt.pos.y : (tgt.pos.y + (typeof E_DIM !== 'undefined' ? E_DIM.pelvisH : 0.95) + 0.55);
  _losTo.y = tgtEyeY;
  _losTo.x = force ? tgt.pos.x : CORE.enemyLosTargetCoord(tgt.pos.x, Math.random(), CORE.ENEMY_LOS_JITTER);
  _losTo.z = force ? tgt.pos.z : CORE.enemyLosTargetCoord(tgt.pos.z, Math.random(), CORE.ENEMY_LOS_JITTER);
  // Analytic slab test against the collider AABBs rather than a mesh raycast.
  // Once static geometry was merged into a few large batches, the mesh version
  // cost 1.37 ms per frame because three walks every triangle of every candidate;
  // "is a wall in the way" does not need triangle precision.
  const blocked = CORE.segmentBlocked(
    _losFrom.x, _losFrom.y, _losFrom.z,
    _losTo.x, _losTo.y, _losTo.z, colliders, 0.25)
    // Smoke is one sphere test on a path that is already analytic, which is the
    // only reason it is affordable — a second mesh raycast per enemy per tick
    // would not have been.
    || CORE.smokeBlocks(_losFrom.x, _losFrom.y, _losFrom.z,
        _losTo.x, _losTo.y, _losTo.z, smokeVolumes());
  en._losCache = !blocked;
  return !blocked;
}
const tmpV2 = new THREE.Vector3();

// Nearest-N shadow budget. Recomputed a few times a second rather than per frame:
// the set barely changes between frames and toggling castShadow is not free.
let SHADOW_ENEMY_BUDGET = CORE.graphicsSettings({}, IS_TOUCH).shadowEnemies;
let shadowBudgetT = 0;
const _shadowPos = [];
const _shadowKeepOut = [];
const _shadowDistsOut = [];
const _shadowMaskOut = [];
function enemyShadowMeshes(en) {
  if (!en._shadowMeshes) {
    const list = [];
    en.parts.group.traverse(function (o) { if (o.isMesh) list.push(o); });
    en._shadowMeshes = list;
  }
  return en._shadowMeshes;
}
function setEnemyCastShadow(en, on) {
  if (en._castsShadow === on) return;
  en._castsShadow = on;
  const list = enemyShadowMeshes(en);
  for (let i = 0; i < list.length; i++) list[i].castShadow = on;
}
function updateEnemyShadowBudget(dt) {
  if (typeof graphicsNow === 'function') SHADOW_ENEMY_BUDGET = graphicsNow().shadowEnemies;
  shadowBudgetT -= dt;
  if (shadowBudgetT > 0) return;
  shadowBudgetT = 0.25;
  _shadowPos.length = 0;
  for (let i = 0; i < enemies.length; i++) _shadowPos.push(enemies[i].pos);
  const keep = CORE.shadowCasters(_shadowPos, player.pos.x, player.pos.z, SHADOW_ENEMY_BUDGET, _shadowKeepOut, _shadowDistsOut);
  const mask = CORE.buildShadowCasterMask(keep, enemies.length, _shadowMaskOut);
  for (let i = 0; i < enemies.length; i++) {
    setEnemyCastShadow(enemies[i], mask[i]);
  }
}

// A stun slows; a flash stops the agent shooting and scrambles its facing. Both
// are read by moveEnemy (speedMul) and enemyShoot (blindT) rather than by a new
// state, so no archetype needs to know they exist.
function updateStatusEffects(dt) {
  for (let i = 0; i < enemies.length; i++) {
    const en = enemies[i];
    if (en.dead) continue;
    if (en.stunT > 0) {
      en.stunT = Math.max(0, en.stunT - dt);
      en.speedMul = en.baseSpeedMul === undefined ? (en.speedMul || 1) : en.baseSpeedMul;
      if (en.baseSpeedMul === undefined) en.baseSpeedMul = en.speedMul;
      en.speedMul = CORE.enemyStunSpeedMultiplier(en.baseSpeedMul, true);
    } else if (en.baseSpeedMul !== undefined) {
      en.speedMul = en.baseSpeedMul;
      en.baseSpeedMul = undefined;
    }
    if (en.blindT > 0) {
      en.blindT = Math.max(0, en.blindT - dt);
      en.yaw = CORE.stepEnemyBlindYaw(en.yaw, dt, CORE.ENEMY_BLIND_YAW_RATE);
    }
  }
}

// Team-aware target acquisition: finds nearest hostile actor
function findNearestHostileActor(en) {
  if (!en) return null;
  const candidates = [];
  if (typeof player !== 'undefined' && player && !player.dead && (CORE.isHostile(en, player) || (!en.team && !player.team))) {
    candidates.push(player);
  }
  if (typeof enemies !== 'undefined' && Array.isArray(enemies)) {
    for (let i = 0; i < enemies.length; i++) {
      const o = enemies[i];
      if (o && o !== en && !o.dead && CORE.isHostile(en, o)) candidates.push(o);
    }
  }
  if (typeof objective !== 'undefined' && objective && objective.type === 'defend' && objective.target && !objective.target.dead) {
    if (CORE.isHostile(en, objective.target)) {
      candidates.push(objective.target);
    }
  }
  return CORE.pickNearestHostile(en, candidates);
}

function damageObjectiveTarget(target, dmg, attacker) {
  if (!target || target.dead) return;
  target.health = Math.max(0, target.health - dmg);
  if (target.pos && typeof spawnImpact === 'function') {
    spawnImpact(target.pos, null, null, null, 'MELEE');
  }
  if (target.health <= 0) {
    target.dead = true;
    if (typeof onObjectiveTargetDestroyed === 'function') {
      onObjectiveTargetDestroyed(target, attacker);
    }
  }
}

function findHostileTarget(en) {
  if (typeof findNearestHostileActor === 'function') return findNearestHostileActor(en);
  return (typeof player !== 'undefined' && player && !player.dead) ? player : null;
}

function distToTarget(en, target) {
  if (!target || target === player) return distToPlayer(en);
  return CORE.horizDist(en.pos.x, en.pos.z, target.pos.x, target.pos.z);
}

function vertGapToTarget(en, target) {
  if (!target || target === player) return vertGapToPlayer(en);
  const eyeH = (target.isPlayer) ? (typeof eyeHeight === 'function' ? eyeHeight() : 1.8) : 0;
  return (target.pos.y - eyeH) - en.pos.y;
}

// Domination objective orders are real navigation destinations: an actor with no
// hostile within engagement range walks its attack/defend flag instead of idling.
// Returns null for every other mode (and whenever a fight is available), so the
// ordinary AI path is completely untouched outside Domination.
const OBJECTIVE_ENGAGE_RANGE = 30;
function objectiveSteerTarget(en, target) {
  if (!en || typeof getActiveMode !== 'function') return null;
  const mode = getActiveMode();
  if (!mode || mode.id !== 'domination' || typeof mode.objectiveFor !== 'function') return null;
  if (target && !target.dead && distToTarget(en, target) <= OBJECTIVE_ENGAGE_RANGE) return null;
  const order = mode.objectiveFor(en);
  if (!order) return null;
  const dest = en._objectiveNavTarget || (en._objectiveNavTarget = {
    pos: { x: 0, y: 0, z: 0 }, isPlayer: false, objective: true, dead: false
  });
  dest.pos.x = order.point[0]; dest.pos.z = order.point[1];
  dest.objectiveRole = order.role; dest.objectiveName = order.name;
  return dest;
}

// Resolve only in Gun Game; archetype combat remains unchanged in every other mode.
function gunGameBotWeapon(en) {
  const mode = typeof getActiveMode === 'function' ? getActiveMode() : null;
  if (!mode || mode.id !== 'gun-game') return null;
  return en.ggWeapon < 0 ? { type: 'MELEE', range: CFG.ai.attackRange } : CFG.weapons[en.ggWeapon];
}

function clearEnemyCover(en) {
  en.coverPoint = null; en.crouch = 0; en.coverT = 0;
  en._peekPoint = null; en._peekTravelT = 0; en._coverProgress = null;
  en._coverNavTarget = null; en._nextCoverCheck = 0;
}

function updateEnemies(dt) {
  updateStatusEffects(dt);
  losFrame++;
  updateFlowField(dt);
  updateEnemyShadowBudget(dt);
  for (let i = enemies.length - 1; i >= 0; i--) {
    const en = enemies[i];
    if (en._losSkip === undefined) en._losSkip = i % 3;
    if (en.dead) {
      // The corpse belongs to the ragdoll simulation from here; drop it from the
      // AI list immediately so nothing pathfinds, shoots or collides on its behalf.
      enemies.splice(i, 1);
      continue;
    }
    if (en.spawnProtectionT > 0) {
      en.spawnProtectionT = (typeof CORE !== 'undefined' && typeof CORE.stepSpawnProtection === 'function')
        ? CORE.stepSpawnProtection(en.spawnProtectionT, dt)
        : Math.max(0, en.spawnProtectionT - dt);
    }
    // A LAN net actor has a person behind it, not a brain: the host drives its
    // position from the guest's input, so no AI state machine may also move it.
    // It still animates, is still rendered, and is still a valid hit target.
    if (en.netActor) {
      animateEnemy(en, dt, distToPlayer(en));
      continue;
    }
    // DEAD TARGET: stop all AI activity — enemies wander/idle, never attack a corpse
    const target = findHostileTarget(en);
    const ggWeapon = gunGameBotWeapon(en);
    if (target !== en.target) {
      // Don't carry a wound-up knife strike over to a newly acquired target.
      if (ggWeapon && en.swinging > 0) en.swinging = undefined;
      if (target) en._reactionUntil = gameT + (ggWeapon ? CORE.gunGameBotReactionDelay(runDifficulty)
        : Math.max(0, (enemyDifficulty(en).reaction || 1) - 1) * 0.6);
    }
    en.target = target;
    const targetGone = !target || target.dead;
    en.stateT += dt;
    const dist = target ? distToTarget(en, target) : distToPlayer(en);
    // Domination: nothing to fight within engagement range means walk the flag
    // order. The order is cleared again before the aim/attack stages so no weapon
    // or animation code ever treats a flag as a target.
    const order = objectiveSteerTarget(en, target);
    if (order) {
      clearEnemyCover(en);
      if (en.state !== 'chase') { en.state = 'chase'; en.stateT = 0; }
      en.objectiveTarget = order;
      en.target = order;
      moveEnemy(en, dt, distToTarget(en, order));
      en.target = null;
      if (en.state !== 'idle') { en.state = 'idle'; en.stateT = 0; }
      en.swinging = undefined;
      animateEnemy(en, dt, dist);
      continue;
    }
    // state machine
    if (targetGone) {
      clearEnemyCover(en);
      if (en.state !== 'idle') { en.state = 'idle'; en.stateT = 0; en.swinging = undefined; }
      animateEnemy(en, dt, dist);
      continue;
    }
    const attackKind = ggWeapon ? (ggWeapon.type === 'MELEE' ? 0 : 1) : en.kind;
    const attackRange = ggWeapon ? ggWeapon.range : CFG.ai.rangedRange;
    if (en.state === 'peek' && en._peekPoint && CORE.horizDist(en.pos.x, en.pos.z, en._peekPoint.x, en._peekPoint.z) > 0.4) {
      en._peekTravelT = (en._peekTravelT || 0) + dt;
      if (en._peekTravelT < 8) en.stateT = 0;
      else { en.coverPoint = null; en.state = 'chase'; en._nextCoverCheck = gameT + 5; }
    }
    const nxt = CORE.enemyAiNextState(attackKind, en.state, en.stateT, dist, hasLOS(en, target), attackRange, CORE.enemyPreferredRange(attackKind), _enemyStateOut);
    if (en.state === 'peek' && nxt.state === 'in_cover' && en.coverPoint) nxt.state = 'take_cover';
    en.state = nxt.state;
    if (nxt.strafeT > 0) en.strafeT = nxt.strafeT;
    if (nxt.resetStateT) en.stateT = 0;
    if (en.state !== 'peek') { en._peekPoint = null; en._peekTravelT = 0; }

    // A Gun Game promotion can turn a ranged bot into a knife combatant.
    if (ggWeapon && attackKind === 0 && en.coverPoint) {
      en.coverPoint = null;
      en.crouch = 0;
      en.coverT = 0;
      if (en.state === 'take_cover' || en.state === 'in_cover' || en.state === 'peek') {
        en.state = 'chase';
        en.stateT = 0;
      }
    }
    // Tactical cover evaluation for ranged combatants
    if ((attackKind === 1 || (en.isBot && !ggWeapon)) && typeof navGrid !== 'undefined' && navGrid && navGrid.coverPoints && navGrid.coverPoints.length > 0) {
      if (!en.coverPoint && (en.state === 'chase' || en.state === 'strafe')) {
        if (!en._nextCoverCheck || gameT >= en._nextCoverCheck) {
          en._nextCoverCheck = gameT + 1.2;
          const bestPt = CORE.pickBestCoverPoint(navGrid.coverPoints, en.pos.x, en.pos.z, target.pos.x, target.pos.z, colliders, { maxDist: 18, actorScale: CORE.enemyScale(en.kind) });
          if (bestPt) {
            en.coverPoint = bestPt;
            en.state = 'take_cover';
            en.stateT = 0;
          }
        }
      } else if (en.coverPoint) {
        const dCover = CORE.horizDist(en.pos.x, en.pos.z, en.coverPoint.x, en.coverPoint.z);
        const coverHere = { x: en.pos.x, y: en.pos.y, z: en.pos.z, type: en.coverPoint.type };
        const targetY = target === player || target.isPlayer ? target.pos.y : target.pos.y + E_DIM.pelvisH + 0.55;
        if (en.state === 'take_cover') {
          if (dCover <= 0.8 && CORE.evalCoverOcclusion(coverHere, target.pos.x, targetY, target.pos.z, colliders, CORE.enemyScale(en.kind))) {
            en.state = 'in_cover';
            en.stateT = 0;
            en.crouch = en.coverPoint.type === 'low' ? 1 : 0;
          }
        } else if (en.state === 'in_cover') {
          en.crouch = en.coverPoint.type === 'low' ? 1 : 0;
          if (dist < 4.0 || !CORE.evalCoverOcclusion(coverHere, target.pos.x, targetY, target.pos.z, colliders, CORE.enemyScale(en.kind))) {
            en.coverPoint = null;
            en.crouch = 0;
            en.state = 'chase';
            en.stateT = 0;
          }
        } else if (en.state === 'peek') {
          en.crouch = 0;
          if (!en._peekPoint) {
            const pt = en.coverPoint;
            const eyeY = CORE.enemyEyeHeight(en.pos.y, en.kind, E_DIM.pelvisH, CORE.ENEMY_EYE_OFFSET_Y);
            const targetY = target === player || target.isPlayer ? target.pos.y : target.pos.y + E_DIM.pelvisH + 0.55;
            for (const side of [en.strafeDir || 1, -(en.strafeDir || 1)]) {
              for (let offset = 0.75; offset <= 6; offset += 0.5) {
                const x = pt.x - pt.nz * side * offset, z = pt.z + pt.nx * side * offset;
                let occupied = false;
                for (const collider of colliders) {
                  if (CORE.isColliderRelevantXZ(collider.min.y, collider.max.y, en.pos.y, eyeY, CORE.STEP_HEIGHT) &&
                      CORE.resolveAabbXZ(x, z, CORE.enemyColliderRadius(en.kind), collider, _enResolveOut)) { occupied = true; break; }
                }
                if (!occupied && !CORE.segmentBlocked(x, eyeY, z, target.pos.x, targetY, target.pos.z, colliders, 0.25)) {
                  en._peekPoint = { x, z }; break;
                }
              }
              if (en._peekPoint) break;
            }
            if (!en._peekPoint) {
              en.coverPoint = null; en.state = 'chase'; en.stateT = 0; en._nextCoverCheck = gameT + 5;
            }
          }
          if (dist < 4.0) {
            en.coverPoint = null;
            en.state = 'chase';
            en.stateT = 0;
          }
        } else en._peekPoint = null;
      }
    }
    moveEnemy(en, dt, dist);
    if (en.state === 'take_cover' && en.coverPoint) {
      if (!en._coverProgress) en._coverProgress = {};
      const coverDist = CORE.horizDist(en.pos.x, en.pos.z, en.coverPoint.x, en.coverPoint.z);
      if (CORE.updateProgress(en._coverProgress, coverDist, dt, { giveUpAfter: 10 }) === 'reposition') {
        en.coverPoint = null; en.crouch = 0; en.state = 'chase'; en.stateT = 0;
        en._nextCoverCheck = gameT + 5; en._coverProgress = null;
      }
    } else en._coverProgress = null;
    // Stuck detection: no navmesh is perfect, and an enemy shoved into a corner by
    // the separation pass can still pin itself. Repath first; if it is still pinned
    // well past that, relocate it to a valid ring point rather than leaving a
    // hostile the wave counter is waiting on parked against a wall forever.
    // Only while actually trying to CLOSE distance. An enemy holding at melee
    // range, or a rifleman holding an angle with line of sight, is stationary on
    // purpose — treating that as stuck teleports arrived attackers away and the
    // wave never resolves.
    const closing = CORE.isClosingDistance(en.state, dist, en.kind === 2 ? 2.6 : 1.9);
    if (closing) {
      if (!en.stuck) en.stuck = {};
      const verdict = CORE.updateStuck(en.stuck, en.pos.x, en.pos.z, dt);
      if (verdict === 'repath') {
        // force a fresh flood next tick
        flowT = 0; flowCellX = -9999;
        en.strafeDir *= -1;
      } else if (verdict === 'teleport') {
        relocateStuckEnemy(en);
      }
    } else if (en.stuck) {
      // arrived: forget the stall history
      en.stuck = null;
    }
    // Catches the other failure mode: an enemy that circles busily but never gets
    // closer, leaving a wave permanently one kill short.
    if (closing) {
      if (!en.progress) en.progress = {};
      if (CORE.updateProgress(en.progress, dist, dt) === 'reposition') relocateStuckEnemy(en);
    } else if (en.progress) {
      en.progress = null;
    }
    // positional enemy footsteps: cadence scales with enemy speed, throttled globally
    const inStepRange = CORE.isTargetInFootstepRange(dist, CORE.ENEMY_FOOTSTEP_MAX_DIST);
    if (en.state !== 'spawn' && inStepRange && en.stepT === undefined) en.stepT = Math.random() * 0.5;
    if (en.state !== 'spawn' && inStepRange && !en.dead) {
      en.stepT -= dt * CORE.enemyFootstepRate(en.kind);
      if (en.stepT <= 0) {
        if (gameT > nextEstepT) {
          const mId = (typeof getActiveMap === 'function') ? (getActiveMap().id || 'urban') : 'urban';
          const onIce = typeof CORE !== 'undefined' && typeof CORE.isPositionOnIce === 'function' && CORE.isPositionOnIce(en.pos.x, en.pos.z, mId);
          playSound3D(CORE.enemyFootstepSound(en.kind, en.elite, mId, onIce), en.pos.x, en.pos.y, en.pos.z);
          nextEstepT = gameT + 0.08;
        }
        en.stepT = CORE.enemyFootstepInterval(en.speedMul);
      }
    }
    // face target
    const dx = target.pos.x - en.pos.x, dz = target.pos.z - en.pos.z;
    en.yaw = Math.atan2(dx, dz);
    // keep enemies out of the target's body: stop-and-hold at melee distance
    // Applies to every kind, not a hand-kept list: anything that can reach the
    // target must be pushed back out, or it occupies the target's position.
    const stopDist = CORE.enemyStopDistance(attackKind);
    // Only hold and push out against a target on the same level. Without the
    // vertical gate a target upstairs shoves agents around on the floor below —
    // measured at 1.83 m of displacement through a concrete slab.
    if (CORE.withinReach(dist, vertGapToTarget(en, target), stopDist)) {
      if (CORE.playerPushoutOffset(en.pos.x, en.pos.z, target.pos.x, target.pos.z, en.yaw, dist, stopDist, _pushoutOut).applied) {
        en.pos.x += _pushoutOut.pushX;
        en.pos.z += _pushoutOut.pushZ;
      }
    }
    // melee attack (runners + tanks): staggered windup, damage cap, real cooldown
    const canMelee = CORE.canEnemyMelee(attackKind);
    const reach = CORE.enemyMeleeReach(attackKind, CFG.ai.attackRange);
    if (canMelee && gameT >= (en._reactionUntil || 0) && CORE.withinReach(dist, vertGapToTarget(en, target), reach)
        && en.swinging === undefined && gameT > (en.attackReadyT || 0)) {
      // stagger windups so a pack doesn't land one synced nuke
      en.swinging = CORE.enemyMeleeWindup(Math.random());
      en.spawnProtectionT = 0;
    }
    if (en.swinging !== undefined) {
      en.swinging -= dt;
      if (en.swinging <= 0 && en.swinging > -1) {
        en.spawnProtectionT = 0;
        // swing lands — only if still in reach and target alive
        if (CORE.withinReach(dist, vertGapToTarget(en, target), reach + CORE.ENEMY_MELEE_FOLLOW_REACH_PADDING) && !target.dead) {
          const dmgScale = ggWeapon ? CORE.gunGameBotDamageScale(runDifficulty) : enemyDifficulty(en).dmg;
          const meleeDmg = CORE.enemyMeleeDamage(CFG.ai.meleeDamage, en.kind, waveNum, dmgScale, en.elite);
          if (target === player || (target && target.isPlayer)) {
            // global melee damage cap: max 2 melee hits landing within any 0.8s window
            if (CORE.canRegisterHit(meleeHits, gameT, CORE.MELEE_CAP_WINDOW, CORE.MELEE_CAP_MAX_HITS)) {
              damagePlayer(meleeDmg, dirToDeg(en), 'melee', en);
              playSound3D(CORE.enemyMeleeHitSound(en.kind === 2, en.elite), en.pos.x, en.pos.y, en.pos.z);
              meleeHits.push(gameT);
            }
          } else if (target && target.isObjectiveTarget) {
            damageObjectiveTarget(target, meleeDmg, en);
            playSound3D(CORE.enemyMeleeHitSound(en.kind === 2, en.elite), en.pos.x, en.pos.y, en.pos.z);
          } else if (typeof damageEnemy === 'function') {
            damageEnemy(target, meleeDmg, target.pos, false, false, 'MELEE', en);
            playSound3D(CORE.enemyMeleeHitSound(en.kind === 2, en.elite), en.pos.x, en.pos.y, en.pos.z);
          }
        }
        // cooldown marker
        en.swinging = CORE.ENEMY_MELEE_COOLDOWN_SENTINEL;
        en.attackReadyT = CORE.enemyAttackReadyTime(gameT, CORE.enemyAttackCooldown(en.kind), Math.random());
      }
      if (CORE.isEnemyMeleeReset(en.swinging, CORE.ENEMY_MELEE_COOLDOWN_SENTINEL, CORE.ENEMY_MELEE_RESET_MARGIN)) en.swinging = undefined;
    }
    // breacher: a shotgun blast whenever the target is inside its range
    if (!ggWeapon && en.kind === 6 && en.state !== 'spawn' && gameT >= (en._reactionUntil || 0) && gameT > en.nextShot && CORE.canBreacherFire(dist, true, target.dead)) {
      if (hasLOS(en, target, true)) {
        en.nextShot = gameT + CORE.BREACHER_ROF * (0.85 + Math.random() * 0.3) * (enemyDifficulty(en).reaction || 1);
        breacherShoot(en, dist, target);
      } else en.nextShot = gameT + 0.4;
    }
    // ranged attack (rifleman)
    if (attackKind === 1 && (en.state === 'strafe' || en.state === 'peek') && dist < attackRange && gameT >= (en._reactionUntil || 0) && gameT > en.nextShot) {
      if (hasLOS(en, target, true)) {
        if (ggWeapon) {
          en.nextShot = gameT + CORE.gunGameBotShotInterval(ggWeapon.rpm, runDifficulty);
        } else if (waveBehaviours.burstFire || en.state === 'peek') {
          // Bursts of 3 with a longer recovery: same average output, far more
          // pressure to break line of sight instead of trading in the open.
          if (en.burst === undefined || en.burst <= 0) en.burst = 3;
          en.burst--;
          en.nextShot = gameT + CORE.enemyBurstInterval(en.burst, CFG.ai.rangedROF, Math.random()) * (enemyDifficulty(en).reaction || 1);
        } else {
          en.nextShot = gameT + (CORE.enemyRangedNextShot(gameT, CFG.ai.rangedROF, Math.random()) - gameT) * (enemyDifficulty(en).reaction || 1);
        }
        enemyShoot(en, dist, target);
      } else {
        en.nextShot = gameT + CORE.RIFLEMAN_LOS_RETRY_DELAY;
        en.burst = 0;
      }
    }
    // Grenadiers (wave 6+) throw as their primary attack, with or without LOS —
    // that is the point of the unit: it denies a position rather than duelling.
    if (!ggWeapon && en.kind === 5 && gameT >= (en._reactionUntil || 0) && CORE.canEnemyThrowGrenade(5, dist, target.dead) && gameT > (en.nextNade || CORE.enemyInitialGrenadeDelay(5))) {
      en.nextNade = gameT + (CORE.enemyGrenadeCooldown(true, gameT, Math.random()) - gameT) * (enemyDifficulty(en).reaction || 1);
      throwEnemyGrenade(en, target);
    }
    // Riflemen pick it up too once the wave-12 behaviour unlocks, but only to
    // flush a target who is actually behind cover.
    if (!ggWeapon && waveBehaviours.enemyNades && en.kind === 1 && gameT >= (en._reactionUntil || 0) && CORE.canEnemyThrowGrenade(1, dist, target.dead) &&
        gameT > (en.nextNade || CORE.enemyInitialGrenadeDelay(1))) {
      en.nextNade = gameT + (CORE.enemyGrenadeCooldown(false, gameT, Math.random()) - gameT) * (enemyDifficulty(en).reaction || 1);
      // only when the target IS in cover
      if (!hasLOS(en, target)) throwEnemyGrenade(en, target);
    }
    // animate
    animateEnemy(en, dt, dist);
  }
  // enemy-vs-enemy separation AFTER movement so clumps actually resolve
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i];
    if (a.dead) continue;
    const ar = a.sepR !== undefined ? a.sepR : CORE.enemySeparationRadius(a.kind);
    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j];
      if (b.dead) continue;
      const br = b.sepR !== undefined ? b.sepR : CORE.enemySeparationRadius(b.kind);
      if (!CORE.canEnemiesOverlap(a.pos.x, a.pos.z, ar, b.pos.x, b.pos.z, br)) continue;
      if (CORE.resolveSeparationPush(a.pos.x, a.pos.z, ar, b.pos.x, b.pos.z, br, _sepOut)) {
        a.pos.x -= _sepOut.pushX; a.pos.z -= _sepOut.pushZ;
        b.pos.x += _sepOut.pushX; b.pos.z += _sepOut.pushZ;
      }
    }
  }
}

// Last-resort unstick: drop the enemy on the nearest walkable cell that can
// actually reach the player, preferring somewhere off-screen behind them.
function relocateStuckEnemy(en) {
  if (!navGrid) return;
  let best = null, bestScore = -Infinity;
  for (let a = 0; a < 16; a++) {
    const ang = a / 16 * Math.PI * 2;
    for (let rad = 14; rad <= 30; rad += 4) {
      const x = player.pos.x + Math.cos(ang) * rad;
      const z = player.pos.z + Math.sin(ang) * rad;
      if (Math.abs(x) > mapBounds || Math.abs(z) > mapBounds) continue;
      if (CORE.navDistanceAt(navGrid, x, z) === CORE.UNREACHABLE) continue;
      // prefer roughly 20 m out, and behind the player's current facing
      const toX = x - player.pos.x, toZ = z - player.pos.z;
      const fwdX = -Math.sin(player.yaw), fwdZ = -Math.cos(player.yaw);
      const behind = CORE.relocateFacingAlignment(toX, toZ, fwdX, fwdZ, rad);
      const score = CORE.relocateCandidateScore(rad, behind);
      if (score > bestScore) { bestScore = score; best = [x, z]; }
    }
  }
  if (!best) return;
  en.pos.set(best[0], 0, best[1]);
  en.vel.set(0, 0, 0);
  en.stuck = {};
  en.state = 'chase';
  en.stateT = 0;
}

// Enemy frag: reuses the player's grenade physics and blast, with its own mesh so
// the existing pickup/HUD accounting is untouched.
const _enemyGrenadeVelOut = { x: 0, y: 0, z: 0 };
function throwEnemyGrenade(en, target) {
  const tgt = target || en.target || player;
  if (typeof liveGrenades === 'undefined' || !CORE.canSpawnEnemyGrenade(liveGrenades.length, CORE.ENEMY_LIVE_GRENADES_CAP)) return;
  en.spawnProtectionT = 0;
  // throwing arm pose (38_soldier.js)
  en.throwT = CORE.ENEMY_GRENADE_ARM_DURATION;
  const m = new THREE.Mesh(grenadeGeo, grenadeMat);
  const blink = new THREE.Mesh(fuseBlinkGeo, fuseLightMat);
  blink.position.y = 0.1; m.add(blink);
  m.position.set(en.pos.x, en.pos.y + 1.2, en.pos.z);
  const dx = tgt.pos.x - en.pos.x, dz = tgt.pos.z - en.pos.z;
  const d = Math.hypot(dx, dz) || 1;
  // lobbed, deliberately imprecise — it is a flush, not a snipe
  const speed = CORE.enemyGrenadeSpeed(d);
  CORE.enemyGrenadeVelocity(dx, dz, d, speed, CORE.ENEMY_GRENADE_ARC_Y, Math.random(), Math.random(), CORE.ENEMY_GRENADE_JITTER, _enemyGrenadeVelOut);
  const fuse = CORE.enemyGrenadeFuse(CFG.grenade.fuse, CORE.ENEMY_GRENADE_FUSE_BONUS);
  const rec = typeof getLiveGrenadeRecord === 'function'
    ? getLiveGrenadeRecord(m, _enemyGrenadeVelOut.x, _enemyGrenadeVelOut.y, _enemyGrenadeVelOut.z, fuse, blink, null, 0, 0, true, en)
    : { m: m, vel: new THREE.Vector3(_enemyGrenadeVelOut.x, _enemyGrenadeVelOut.y, _enemyGrenadeVelOut.z), fuse: fuse, blink: blink, atRest: false, ring: null, restFuse: CFG.grenade.fuse, fromEnemy: true, owner: en };
  liveGrenades.push(rec);
  scene.add(m);
  playSound3D(CORE.enemyGrenadeThrowSound(), en.pos.x, en.pos.y, en.pos.z);
  if (tgt === player || (tgt && tgt.isPlayer)) pushKillfeed('<span class="xp">INCOMING GRENADE</span>');
}

let _shieldMsgT = -99;
function showCenterMsgThrottled(txt) {
  if (gameT - _shieldMsgT < 3) return;
  _shieldMsgT = gameT;
  showCenterMsg(txt);
}

const _eshotFrom = new THREE.Vector3();
const _eshotTo = new THREE.Vector3();
const _eshotDir = new THREE.Vector3();
const _bulletMissOffset = { x: 0, y: 0, z: 0 };
function enemyShoot(en, dist, target) {
  const tgt = target || en.target || player;
  const earnedWeapon = gunGameBotWeapon(en);
  if (earnedWeapon && (earnedWeapon.type === 'MELEE' || dist > earnedWeapon.range)) return;
  // Capture the fired weapon: an in-flight round cannot turn into a knife kill.
  const shotType = earnedWeapon ? earnedWeapon.type : CORE.enemyWeaponType(en.kind, en.elite);
  // cannot aim at what it cannot see
  if (en.blindT > 0) return;
  en.spawnProtectionT = 0;
  // visible tracer from enemy, damage applied probabilistically (accuracy scales with wave)
  playSound3D(CORE.enemyGunfireSound(en.elite, en.kind), en.pos.x, en.pos.y, en.pos.z);
  en.lastShotT = gameT;
  const from = _eshotFrom.set(en.pos.x, en.pos.y + E_DIM.pelvisH + 0.55, en.pos.z);
  _eshotDir.set(tgt.pos.x - from.x, tgt.pos.y - from.y, tgt.pos.z - from.z).normalize();
  if (en.parts && en.parts.soldier && en.parts.J && en.parts.J.gun) {
    // out of the actual muzzle, with a flash the player can read the shooter by
    en.parts.J.gun.localToWorld(from.set(0, 0.015, 0.56));
    _eshotDir.set(tgt.pos.x - from.x, tgt.pos.y - from.y, tgt.pos.z - from.z).normalize();
  }
  if (typeof fxMuzzle === 'function') fxMuzzle(from, _eshotDir, shotType);
  if (typeof flashLight === 'function') {
    const elp = CORE.enemyMuzzleLightParams(en.elite);
    flashLight(from, elp.color, elp.intensity, elp.distance, elp.duration);
  }
  const accBonus = (typeof waveSpecial !== 'undefined' && waveSpecial && waveSpecial.accBonus)
    ? waveSpecial.accBonus : 0;
  const baseAcc = CORE.enemyAccuracy(CFG.ai.rangedAccuracy, CFG.ai.accPerWave, waveNum, CFG.ai.accMax, accBonus);
  const distAcc = CORE.enemyDistanceAccuracy(baseAcc, dist, CORE.ENEMY_ACCURACY_FALLOFF_DIST, CFG.ai.rangedRange, CORE.ENEMY_ACCURACY_MIN_FACTOR);
  const isTargetPlayer = (tgt === player || (tgt && tgt.isPlayer));
  const evaMul = isTargetPlayer ? CORE.enemyTargetEvasionMultiplier(
    !!player.sprinting,
    player.tacT > 0,
    !!player.sliding,
    !!player.crouching,
    !player.onGround
  ) : 1;
  const acc = CORE.enemyEffectiveAccuracy(distAcc, evaMul) * (enemyDifficulty(en).accuracy || 1);
  const isHit = Math.random() < acc;
  const to = _eshotTo.copy(tgt.pos);
  const chestOffsetY = isTargetPlayer ? CORE.ENEMY_SHOT_CHEST_Y_OFFSET : 0.95;
  to.y = CORE.enemyAimTargetY(tgt.pos.y, chestOffsetY);
  if (!isHit) {
    CORE.bulletNearMissOffset(
      (Math.random() - 0.5) * 2,
      (Math.random() - 0.5) * 2,
      CORE.BULLET_WHIZ_MIN_OFFSET,
      CORE.BULLET_WHIZ_MAX_DIST,
      _bulletMissOffset
    );
    to.x += _bulletMissOffset.x;
    to.y += _bulletMissOffset.y;
    to.z += _bulletMissOffset.z;
  }
  if (CORE.segmentBlocked(from.x, from.y, from.z, to.x, to.y, to.z, colliders, 0)) return;
  spawnTracer(from, to, CORE.tracerColor(true), shotType);
  const travelDelay = CORE.enemyBulletTravelDelay(dist, CORE.ENEMY_BULLET_DELAY_FACTOR, CORE.ENEMY_BULLET_MAX_DELAY_MS);
  const firedInRun = runId;
  const ox = from.x, oy = from.y, oz = from.z;
  const hitDeg = isTargetPlayer ? dirToDeg(en) : 0;
  if (isHit) {
    const dmg = earnedWeapon ? earnedWeapon.dmg * (earnedWeapon.pellets || 1) * CORE.gunGameBotDamageScale(runDifficulty)
      : CORE.enemyRangedDamage(CFG.ai.rangedDamage, waveNum, enemyDifficulty(en).dmg, en.elite, en.kind);
    setTimeout(function () {
      if (runId !== firedInRun) return;
      if (tgt.dead || !started || paused) return;
      // Re-check cover at IMPACT, not only at the trigger pull. The shot is
      // delayed by up to 300 ms for feel, and a sprinting player covers ~2.7 m in
      // that time — enough to climb the stairs and get behind the second-floor
      // slab. Without this, rounds fired a moment ago land through the floor the
      // player has already reached, which reads as being shot through the ceiling.
      const tgtCheckY = isTargetPlayer ? tgt.pos.y : (tgt.pos.y + ((typeof E_DIM !== 'undefined' && E_DIM && E_DIM.pelvisH) ? E_DIM.pelvisH : 0.95) + 0.55);
      if (CORE.segmentBlocked(ox, oy, oz,
          tgt.pos.x, tgtCheckY, tgt.pos.z, colliders, 0.25)) return;
      if (CORE.smokeBlocks(ox, oy, oz,
          tgt.pos.x, tgt.pos.y, tgt.pos.z, smokeVolumes())) return;
      if (isTargetPlayer) {
        damagePlayer(earnedWeapon ? dmg / actorDamageMul(en) : dmg, hitDeg, earnedWeapon ? shotType : 'bullet', en);
      } else if (tgt && tgt.isObjectiveTarget) {
        damageObjectiveTarget(tgt, earnedWeapon ? dmg / actorDamageMul(en) : dmg, en);
      } else if (typeof damageEnemy === 'function') {
        damageEnemy(tgt, earnedWeapon ? dmg / actorDamageMul(en) : dmg, tgt.pos, false, false, shotType, en);
      }
    }, travelDelay);
  } else if (isTargetPlayer) {
    const missX = to.x, missY = to.y, missZ = to.z;
    setTimeout(function () {
      if (runId !== firedInRun) return;
      if (player.dead || !started || paused) return;
      playSound3D(CORE.bulletWhizSound(), missX, missY, missZ, CORE.BULLET_WHIZ_MAX_DIST * 2);
      // Suppression only from rounds that could actually have reached the player.
      if (CORE.segmentBlocked(ox, oy, oz,
          player.pos.x, player.pos.y, player.pos.z, colliders, 0.25)) return;
      if (CORE.smokeBlocks(ox, oy, oz,
          player.pos.x, player.pos.y, player.pos.z, smokeVolumes())) return;
      noteNearMiss(hitDeg);
    }, travelDelay);
  }
}

// Breacher blast: pellets resolved as independent hits (CORE.breacherPelletHits),
// a spray of tracers for the read, and the same cover/smoke re-check at impact as
// a rifle round. A blast that lands nothing still suppresses.
const _breacherRolls = new Float32Array(8);
function breacherShoot(en, dist, target) {
  const tgt = target || en.target || player;
  if (en.blindT > 0) return;
  en.spawnProtectionT = 0;
  en.lastShotT = gameT;
  playSound3D('shotgun', en.pos.x, en.pos.y, en.pos.z);
  const from = _eshotFrom.set(en.pos.x, en.pos.y + E_DIM.pelvisH + 0.55, en.pos.z);
  if (en.parts.soldier && en.parts.J.gun) {
    en.parts.J.gun.localToWorld(from.set(0, 0.02, 0.56));
    fxMuzzle(from, _eshotDir.set(tgt.pos.x - from.x, tgt.pos.y - from.y, tgt.pos.z - from.z).normalize(), 'AR', false);
  }
  for (let i = 0; i < 3; i++) {
    const to = _eshotTo.copy(tgt.pos);
    to.x += (Math.random() - 0.5) * 1.2; to.y += (Math.random() - 0.7) * 0.8; to.z += (Math.random() - 0.5) * 1.2;
    if (!CORE.segmentBlocked(from.x, from.y, from.z, to.x, to.y, to.z, colliders, 0)) {
      spawnTracer(from, to, CORE.tracerColor(true), 'SMG');
    }
  }
  for (let i = 0; i < _breacherRolls.length; i++) _breacherRolls[i] = Math.random() / (enemyDifficulty(en).accuracy || 1);
  const hits = CORE.breacherPelletHits(dist, _breacherRolls);
  const perPellet = CORE.enemyRangedDamage(CFG.ai.rangedDamage, waveNum, enemyDifficulty(en).dmg, en.elite, en.kind) * CORE.BREACHER_PELLET_SHARE;
  const firedInRun = runId;
  const ox = from.x, oy = from.y, oz = from.z;
  const isTargetPlayer = (tgt === player || (tgt && tgt.isPlayer));
  const hitDeg = isTargetPlayer ? dirToDeg(en) : 0;
  setTimeout(function () {
    if (runId !== firedInRun) return;
    if (tgt.dead || !started || paused) return;
    const tgtCheckY = isTargetPlayer ? tgt.pos.y : (tgt.pos.y + ((typeof E_DIM !== 'undefined' && E_DIM && E_DIM.pelvisH) ? E_DIM.pelvisH : 0.95) + 0.55);
    if (CORE.segmentBlocked(ox, oy, oz, tgt.pos.x, tgtCheckY, tgt.pos.z, colliders, 0.25)) return;
    if (CORE.smokeBlocks(ox, oy, oz, tgt.pos.x, tgt.pos.y, tgt.pos.z, smokeVolumes())) return;
    if (hits > 0) {
      if (isTargetPlayer) damagePlayer(perPellet * hits, hitDeg, 'bullet', en);
      else if (tgt && tgt.isObjectiveTarget) damageObjectiveTarget(tgt, perPellet * hits, en);
      else if (typeof damageEnemy === 'function') damageEnemy(tgt, perPellet * hits, tgt.pos, false, false, 'SG', en);
    } else if (isTargetPlayer) {
      noteNearMiss(hitDeg);
    }
  }, Math.min(120, dist * 6));
}

function dirToDeg(en) {
  // Bearing from player to attacker; showDamageFx converts this to screen-relative rotation.
  return CORE.worldBearing(player.pos.x, player.pos.z, en.pos.x, en.pos.z);
}

const _enemyProcPoseOut = { legLRotX: 0, legRRotX: 0, armLRotX: 0, armRRotX: 0, bodyRotX: 0, bodyPosY: 0, moving: false };

function nearbyRigYaw(actor) { return actor.yaw + (actor.parts.soldier ? Math.PI : 0); }

function nearbyRigPose(actor, dt) {
  if (!actor.nearbyActor) return null;
  const state = actor.netPose;
  if (!state) return null;
  const pulse = name => (state.pulses?.[name] || 0) / LAN_ACTION_DURATION[name];
  const pose = actor.rigPose ||= {};
  pose.slide = Math.max(Number(state.slide) || 0, pulse('slide'));
  pose.crouch = Math.max(Number(state.crouch) || 0, pulse('crouch'), pose.slide);
  pose.run = Math.max(Number(state.sprint) || 0, pulse('sprint'));
  pose.air = Math.max(Number(state.air) || 0, pulse('jump'));
  pose.land = pulse('land');
  pose.aim = Math.max(state.aim || 0, pulse('aim'));
  pose.kick = pulse('fire');
  pose.reload = Math.max(state.reload ? .7 : 0, pulse('reload'));
  pose.swap = pulse('swap');
  if (state.pulses && dt > 0) {
    for (const name of Object.keys(state.pulses)) {
      state.pulses[name] -= dt;
      if (state.pulses[name] <= 0) delete state.pulses[name];
    }
  }
  return pose;
}

function animateEnemy(en, dt, dist) {
  const p = en.parts;
  const nearbyPose = en.dead ? null : nearbyRigPose(en, dt);
  if (p.soldier) { if (!en.dead) animateSoldier(en, dt, dist, nearbyPose); return; }
  p.group.position.set(en.pos.x, en.pos.y, en.pos.z);
  p.group.rotation.y = en.nearbyActor ? nearbyRigYaw(en) : en.yaw + Math.PI;
  // ---- procedural fallback (box-man) ----
  if (en.dead) return;
  const moveSpd = Math.hypot(en.vel.x, en.vel.z);
  const spd = CORE.enemyProcWalkSpeed(moveSpd, en.kind, CORE.ENEMY_PROC_WALK_THRESHOLD);
  en.walkPhase = CORE.stepEnemyProcWalkPhase(en.walkPhase, spd, dt);
  const pose = CORE.enemyProcPose(en.walkPhase, moveSpd, en.kind, dist, player.pos.y, en.pos.y, _enemyProcPoseOut);
  p.legL.rotation.x = pose.legLRotX;
  p.legR.rotation.x = pose.legRRotX;
  p.armL.rotation.x = pose.armLRotX;
  p.armR.rotation.x = pose.armRRotX;
  p.body.rotation.x = en.nearbyActor ? (en.netPitch || 0) : pose.bodyRotX;
  if (nearbyPose) {
    const n = nearbyPose;
    p.legL.rotation.x += -.55 * n.air - .38 * n.crouch + .7 * n.slide;
    p.legR.rotation.x += .48 * n.air + .20 * n.crouch + .45 * n.slide;
    p.body.rotation.x += .28 * n.run - .42 * n.slide + .25 * n.land;
    p.armR.rotation.x += -.7 * n.aim - .32 * n.kick + .5 * n.swap;
    p.armL.rotation.x += -.55 * n.aim - .9 * n.reload + .35 * n.swap;
    p.gun.rotation.set((en.netPitch || 0) + .35 * n.kick - .55 * n.reload - .7 * n.swap, .5 * n.swap, .5 * n.reload);
    p.gun.position.z = -.25 + .10 * n.kick - .1 * n.aim;
  } else if (en.nearbyActor) {
    p.gun.rotation.set(en.netPitch || 0, 0, 0);
    p.gun.position.z = -.25;
  }
  const crouchDrop = nearbyPose ? .42 * nearbyPose.crouch + .15 * nearbyPose.land : (en.crouch || 0) * 0.4;
  p.body.position.y = pose.bodyPosY - crouchDrop;
  if (p.hitBody) p.hitBody.position.y = 1.24 - crouchDrop;
  if (p.hitHead) p.hitHead.position.y = E_DIM.pelvisH + E_DIM.bodyH + 0.16 - crouchDrop;
}
