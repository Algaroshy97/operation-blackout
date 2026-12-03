'use strict';
// Core rules: Ballistics, recoil, spread, penetration, melee, attachments, weapon classes.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/weapons.test.js
const { test, assert, path, CORE, kindsAt, box, settle, M4 } = require('./_shared');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

function balanceConfig() {
  const source = readFileSync(path.join(__dirname, '../../src/10_config_world.js'), 'utf8');
  return runInNewContext(source.slice(source.indexOf('const CFG ='), source.indexOf('const $id =')) + '\nCFG;');
}

test('S5-06: every configured gun traces past falloff, retaining positive floor damage', () => {
  assert.equal(CORE.weaponTraceDistance(32), 150);
  for (const w of balanceConfig().weapons) {
    assert.equal(CORE.weaponTraceDistance(w.range), Math.max(w.range * 2, 150), w.name);
    const feel = CORE.weaponFeelKey(w);
    const floor = w.dmg * CORE.weaponFalloffParams(feel).minMul;
    const damage = CORE.playerBulletDamage(w.dmg, false, 1, 1.5 * w.range, w.range, 1, feel);
    assert.equal(damage, floor, w.name);
    assert.ok(damage > 0 && damage < w.dmg, w.name);
  }
});

function runnerBodyTtk(cfg, weapon, wave, distance) {
  const hp = CORE.enemyMaxHealth(0, cfg.ai.maxHealth, wave, cfg.wave.victoryWave, 1, 1, false);
  const damage = CORE.playerBulletDamage(weapon.dmg, false, cfg.ai.headshotMul, distance, weapon.range, 1, CORE.weaponFeelKey(weapon));
  const shots = Math.ceil(hp / damage);
  // First shot lands at t=0. Full-auto cadence only; no ADS time or reloads.
  return { shots, ms: (shots - 1) * CORE.weaponFireInterval(weapon.rpm) * 1000 };
}

test('S5-03: the MK18 matches or beats the M4 up close through wave 6', () => {
  const cfg = balanceConfig();
  const [m4, mk18] = cfg.weapons;
  for (let wave = 1; wave <= 6; wave++) {
    const rifle = runnerBodyTtk(cfg, m4, wave, 10);
    const smg = runnerBodyTtk(cfg, mk18, wave, 10);
    assert.ok(smg.ms <= rifle.ms + 1e-9, `wave ${wave}: MK18 ${smg.ms} ms vs M4 ${rifle.ms} ms`);
    if (wave <= 3) assert.strictEqual(rifle.shots, 4, `wave ${wave}: M4 shots`);
  }
});

test('S5-03: the M4 beats the MK18 at 40 m through the campaign', () => {
  const cfg = balanceConfig();
  const [m4, mk18] = cfg.weapons;
  for (let wave = 1; wave <= cfg.wave.victoryWave; wave++) {
    const rifle = runnerBodyTtk(cfg, m4, wave, 40).ms;
    const smg = runnerBodyTtk(cfg, mk18, wave, 40).ms;
    assert.ok(rifle < smg, `wave ${wave}: M4 ${rifle} ms vs MK18 ${smg} ms`);
  }
});

test('S5-03: MK18 damage tapers after 45% of its range', () => {
  const mk18 = balanceConfig().weapons[1];
  const damageAt = fraction => CORE.playerBulletDamage(mk18.dmg, false, 1, mk18.range * fraction, mk18.range, 1, CORE.weaponFeelKey(mk18));
  assert.strictEqual(damageAt(0.45), mk18.dmg);
  assert.ok(damageAt(0.46) < mk18.dmg);
});

test('S5-03: the SCAR-H has at most a 15% TTK lead over the M4 within 40 m', () => {
  const cfg = balanceConfig();
  const [m4, , scar] = cfg.weapons;
  for (let distance = 0; distance <= 40; distance++) {
    for (let wave = 1; wave <= cfg.wave.victoryWave; wave++) {
      const rifle = runnerBodyTtk(cfg, m4, wave, distance).ms;
      const battleRifle = runnerBodyTtk(cfg, scar, wave, distance).ms;
      assert.ok(battleRifle >= 0.85 * rifle, `wave ${wave}, ${distance} m: SCAR-H ${battleRifle} ms vs M4 ${rifle} ms`);
    }
  }
});

test('S5-03: the MK18 aims and strafes faster than its class defaults', () => {
  const mk18 = balanceConfig().weapons[1];
  const aim = CORE.weaponAdsSpeed(mk18.type, mk18.adsSpeed);
  const strafe = CORE.weaponAdsMoveMultiplier(mk18.type, mk18.moveMul);
  assert.strictEqual(aim, 1.35);
  assert.strictEqual(strafe, 1.28);
  assert.ok(aim > CORE.weaponAdsSpeed(mk18.type));
  assert.ok(strafe > CORE.weaponAdsMoveMultiplier(mk18.type));
});

test('S5-02: weapon feel prefers class and falls back to type', () => {
  for (const [name, type, cls] of [['M870', 'AR', 'SG'], ['M249', 'AR', 'LMG'], ['M1911', 'SMG', 'PST']]) {
    assert.strictEqual(CORE.weaponFeelKey({ name, type, cls }), cls);
  }
  assert.strictEqual(CORE.weaponFeelKey({ type: 'AR', cls: '' }), 'AR');
  assert.strictEqual(CORE.weaponFeelKey(null), '');
});

test('S5-02: the three feel profiles have their own tuning', () => {
  const flash = key => CORE.muzzleFlashBaseScale(key, false, 0.5, 0.5).k;
  assert.ok(flash('SG') > flash('BR'));
  assert.ok(CORE.weaponShotKickImpulse('SG', false) > CORE.weaponShotKickImpulse('BR', false));
  assert.deepStrictEqual(CORE.weaponFalloffParams('SG'), { kneeFrac: 0.35, minMul: 0.25 });
  assert.strictEqual(CORE.weaponHeadshotMultiplier('PST'), 2);
  for (const [cls, type] of [['SG', 'AR'], ['LMG', 'AR'], ['PST', 'SMG']]) {
    assert.notDeepStrictEqual(CORE.muzzleFlashLightParams(cls, false), CORE.muzzleFlashLightParams(type, false));
    assert.notDeepStrictEqual(CORE.muzzleVfxParams(cls, false), CORE.muzzleVfxParams(type, false));
    assert.notDeepStrictEqual(CORE.bloomParams(0.02, 0.01, false, cls), CORE.bloomParams(0.02, 0.01, false, type));
    assert.notStrictEqual(CORE.casingCaliberScale(cls), CORE.casingCaliberScale(type));
  }
});

// ---------------------------------------------------------------- BUG-07
test('BUG-07: damage falloff ramps smoothly instead of cliffing', () => {
  const range = 120;
  assert.strictEqual(CORE.distanceFalloff(10, range), 1);
  assert.strictEqual(CORE.distanceFalloff(72, range), 1);          // knee
  const justPast = CORE.distanceFalloff(73, range);
  assert.ok(justPast < 1 && justPast > 0.98,
    `one metre past the knee must barely change damage, got ${justPast}`);
  assert.ok(Math.abs(CORE.distanceFalloff(120, range) - 0.65) < 1e-9);
  assert.ok(Math.abs(CORE.distanceFalloff(200, range) - 0.65) < 1e-9);
});


test('BUG-07: falloff is monotonically non-increasing', () => {
  let prev = Infinity;
  for (let d = 0; d <= 140; d += 1) {
    const m = CORE.distanceFalloff(d, 120);
    assert.ok(m <= prev + 1e-12, `falloff increased at ${d} m`);
    prev = m;
  }
});


// ============================================================================
// Phase 9 — gunfeel
// ============================================================================

test('S5-01: ballistic spread stays symmetric across camera headings and pitch', () => {
  const spread = 0.02, count = 2000, out = {};
  const dot = (a, b) => a.x * b[0] + a.y * b[1] + a.z * b[2];
  let baseline;
  for (const [label, yaw, pitch] of [
    ['N', 0, 0], ['E', Math.PI / 2, 0], ['S', Math.PI, 0],
    ['W', -Math.PI / 2, 0], ['NE', Math.PI / 4, 0],
    ['up 60°', Math.PI / 4, Math.PI / 3], ['down 60°', Math.PI / 4, -Math.PI / 3],
    ['straight up', 0, Math.PI / 2], ['straight down', 0, -Math.PI / 2],
  ]) {
    const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const forward = [sy * cp, sp, -cy * cp];
    const right = [cy, 0, sy], up = [-sy * sp, cp, cy * sp];
    let state = 501, radial = 0, horizontal = 0, vertical = 0;
    const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < count; i++) {
      CORE.ballisticSpreadVector(...forward, spread, random(), random(), random(), out);
      const f = dot(out, forward), r = dot(out, right), u = dot(out, up);
      radial += Math.atan2(Math.hypot(r, u), f);
      horizontal += Math.atan2(Math.abs(r), f);
      vertical += Math.atan2(Math.abs(u), f);
      assert.ok(Math.abs(Math.hypot(out.x, out.y, out.z) - 1) < 1e-12, label);
    }
    const mean = radial / count;
    if (baseline === undefined) {
      assert.ok(mean > spread / 2 && mean < spread, 'spread remains nonzero and on scale');
      baseline = mean;
    }
    assert.ok(Math.abs(mean / baseline - 1) <= 0.05, `${label}: mean ${mean} vs ${baseline}`);
    assert.ok(Math.abs(horizontal / vertical - 1) <= 0.10, `${label}: uneven horizontal/vertical spread`);
  }
});

test('S5-01: the legacy longitudinal random sample no longer affects a shot', () => {
  const low = CORE.ballisticSpreadVector(0, 0, -1, 0.02, 1, 0.75, 0);
  const high = CORE.ballisticSpreadVector(0, 0, -1, 0.02, 1, 0.75, 1);
  assert.deepStrictEqual(low, high);
});

// ---- Recoil patterns (GUN-01) ----
// The point of a pattern is that it can be LEARNED. The shipped model was
// zero-mean random horizontally, so these tests would have been impossible to
// write against it — which is the defect stated as a test.
test('recoil pattern is deterministic with no jitter', () => {
  const a = [], b = [];
  for (let i = 0; i < 12; i++) {
    a.push(CORE.recoilAt('ar', i, 0, 0));
    b.push(CORE.recoilAt('ar', i, 0, 0));
  }
  assert.deepStrictEqual(a, b, 'the same burst must trace the same shape');
});


test('recoil pattern holds at its last entry instead of wrapping', () => {
  const p = CORE.RECOIL_PATTERNS.ar;
  const last = CORE.recoilAt('ar', p.length - 1, 0, 0);
  for (const i of [p.length, p.length + 5, 400]) {
    assert.deepStrictEqual(CORE.recoilAt('ar', i, 0, 0), last,
      'a long burst must settle into a steady drift, not wrap to shot 1');
  }
});


test('recoil pattern climbs before it drifts', () => {
  // The M4 shape: nearly straight up for the first few, leaning right later.
  const early = CORE.recoilAt('ar', 1, 0, 0);
  const late = CORE.recoilAt('ar', 8, 0, 0);
  assert.ok(Math.abs(early.x) < 0.2, 'early shots are near-vertical');
  assert.ok(late.x > 0.5, 'late shots lean right');
  assert.ok(late.y < early.y, 'vertical kick eases off as the drift takes over');
});


test('recoil jitter stays inside the declared band', () => {
  for (let i = 0; i < CORE.RECOIL_PATTERNS.smg.length; i++) {
    const base = CORE.recoilAt('smg', i, 0, 0);
    for (const j of [-1, -0.5, 0.5, 1]) {
      const k = CORE.recoilAt('smg', i, j, j);
      assert.ok(Math.abs(k.y - base.y) <= Math.abs(base.y) * CORE.RECOIL_JITTER + 1e-9);
      assert.ok(Math.abs(k.x - base.x) <= Math.abs(base.x) * CORE.RECOIL_JITTER + 1e-9);
    }
  }
});


test('recoil index resets between bursts but not inside one', () => {
  assert.strictEqual(CORE.recoilShotIndex(6, 0.08), 7, 'inside a burst the index advances');
  assert.strictEqual(CORE.recoilShotIndex(6, 0.9), 0, 'after a gap, shot 1 is shot 1 again');
  assert.strictEqual(CORE.recoilShotIndex(6, CORE.RECOIL_RESET), 0, 'boundary resets');
});


test('every weapon type maps to a real pattern', () => {
  for (const t of ['AR', 'SMG', 'BR', 'SR']) {
    const key = CORE.recoilPatternFor(t);
    assert.ok(CORE.RECOIL_PATTERNS[key], t + ' must have a pattern');
  }
  assert.strictEqual(CORE.recoilPatternFor('nonsense'), 'ar', 'unknown types fall back, never crash');
});


// ---- Recoil absorption (GUN-01, second half) ----
test('pulling down against recoil cancels it instead of stacking', () => {
  const r = CORE.absorbRecoil(0.05, -0.02);
  assert.ok(Math.abs(r.offset - 0.03) < 1e-9, 'the kick shrinks by what the player pulled');
  assert.strictEqual(r.delta, 0, 'and none of that pull reaches the real aim');
});


test('over-compensating passes the remainder through to the aim', () => {
  const r = CORE.absorbRecoil(0.02, -0.05);
  assert.strictEqual(r.offset, 0, 'the kick is fully cancelled');
  assert.ok(Math.abs(r.delta - -0.03) < 1e-9, 'the excess still moves the aim');
});


test('same-sign input is never absorbed', () => {
  // Looking further UP while the gun is kicking up is the player choosing to;
  // absorbing it would fight their input.
  const r = CORE.absorbRecoil(0.05, 0.02);
  assert.strictEqual(r.offset, 0.05);
  assert.strictEqual(r.delta, 0.02);
});


test('recoil absorption works in both directions', () => {
  const r = CORE.absorbRecoil(-0.04, 0.03);
  assert.ok(Math.abs(r.offset - -0.01) < 1e-9);
  assert.strictEqual(r.delta, 0);
});


// ---- Bloom (GUN-02) ----
test('bloom grows per shot and stops at the cap', () => {
  const bp = CORE.bloomParams(0.014, 0.004, false);
  let b = 0;
  for (let i = 0; i < 200; i++) b = CORE.bloomAfterShot(b, bp.perShot, bp.cap);
  assert.ok(Math.abs(b - bp.cap) < 1e-12, 'sustained fire reaches the ceiling and stays there');
});


test('bloom recovers to zero off the trigger', () => {
  const bp = CORE.bloomParams(0.014, 0.004, false);
  let b = bp.cap;
  for (let i = 0; i < 600; i++) b = CORE.bloomDecay(b, 1 / 60, bp.recover);
  assert.strictEqual(b, 0, 'and never goes negative');
});


test('tap-firing is more accurate than holding', () => {
  // The defect stated as a test: before bloom existed these two were identical.
  const bp = CORE.bloomParams(0.014, 0.004, false);
  let held = 0, tapped = 0;
  for (let i = 0; i < 10; i++) {
    held = CORE.bloomAfterShot(held, bp.perShot, bp.cap);
    tapped = CORE.bloomAfterShot(tapped, bp.perShot, bp.cap);
    tapped = CORE.bloomDecay(tapped, 0.25, bp.recover);   // pause between taps
  }
  assert.ok(tapped < held, 'a tapped burst must end tighter than a held one');
  assert.ok(CORE.effectiveSpread(0.014, tapped, 0, false) <
            CORE.effectiveSpread(0.014, held, 0, false));
});


test('ADS caps bloom far tighter than hipfire', () => {
  const hip = CORE.bloomParams(0.014, 0.004, false);
  const ads = CORE.bloomParams(0.014, 0.004, true);
  assert.ok(ads.cap < hip.cap * 0.2, 'aiming is the accurate option, not just the zoomed one');
});


test('movement and airborne still widen the cone', () => {
  const still = CORE.effectiveSpread(0.014, 0, 0, false);
  assert.ok(CORE.effectiveSpread(0.014, 0, 6, false) > still, 'running widens it');
  assert.ok(CORE.effectiveSpread(0.014, 0, 0, true) > still, 'jumping widens it');
});


test('plywood and concrete are no longer the same cover', () => {
  const wood = [box(0, 1, 5, 4, 2, 0.8, 'wood')];
  const conc = [box(0, 1, 5, 4, 2, 0.8, 'concrete')];
  const power = CORE.penetrationPower('AR');
  const w = CORE.penetrationWalk(0, 1, 0, 0, 0, 1, 60, wood, power);
  const c = CORE.penetrationWalk(0, 1, 0, 0, 0, 1, 60, conc, power);
  assert.ok(CORE.penetrationMulAt(w, 10) > 0, 'an AR punches plywood');
  assert.strictEqual(CORE.penetrationMulAt(c, 10), 0, 'and is stopped by concrete');
});


test('a wallbang always does less damage than a clean shot', () => {
  const boxes = [box(0, 1, 5, 4, 2, 0.8, 'wood')];
  const walk = CORE.penetrationWalk(0, 1, 0, 0, 0, 1, 60, boxes, CORE.penetrationPower('AR'));
  const through = CORE.penetrationMulAt(walk, 10);
  assert.ok(through > 0 && through < 1,
    'shooting through cover must be a real option and never the better one');
  assert.strictEqual(CORE.penetrationMulAt(walk, 2), 1, 'a target in front of the wall is unaffected');
});


test('penetration budget scales with weapon class', () => {
  const boxes = [box(0, 1, 5, 4, 2, 0.8, 'wood'), box(0, 1, 10, 4, 2, 0.8, 'concrete')];
  const at = (t) => CORE.penetrationMulAt(
    CORE.penetrationWalk(0, 1, 0, 0, 0, 1, 60, boxes, CORE.penetrationPower(t)), 20);
  assert.strictEqual(at('SMG'), 0, 'an SMG does not get through wood AND concrete');
  assert.strictEqual(at('AR'), 0);
  assert.ok(at('SR') > 0, 'a marksman round does');
});


test('penetration stops at the declared surface limit', () => {
  const boxes = [];
  for (let i = 1; i <= 6; i++) boxes.push(box(0, 1, i * 3, 4, 2, 0.2, 'glass'));
  const walk = CORE.penetrationWalk(0, 1, 0, 0, 0, 1, 60, boxes, 99);
  assert.strictEqual(walk.tiers.length, CORE.MAX_PENETRATIONS,
    'budget alone must not allow unlimited pass-through');
  assert.strictEqual(CORE.penetrationMulAt(walk, 50), 0);
});


test('an unobstructed shot is untouched by the penetration path', () => {
  const walk = CORE.penetrationWalk(0, 1, 0, 0, 0, 1, 60, [], CORE.penetrationPower('AR'));
  assert.strictEqual(CORE.penetrationMulAt(walk, 40), 1);
  assert.strictEqual(walk.tiers.length, 0);
});


test('an untagged collider defaults to concrete, not to free passage', () => {
  const boxes = [box(0, 1, 5, 4, 2, 0.8, undefined)];
  const walk = CORE.penetrationWalk(0, 1, 0, 0, 0, 1, 60, boxes, CORE.penetrationPower('AR'));
  assert.strictEqual(CORE.penetrationMulAt(walk, 10), 0,
    'the conservative default keeps pre-feature behaviour for anything untagged');
});


// ---- Melee (GUN-04) ----
test('melee picks the nearest target inside the cone, not the nearest overall', () => {
  const targets = [
    { x: 0.4, z: -1.0, dead: false },   // closer, but behind the player
    { x: 0, z: 1.8, dead: false }       // in front
  ];
  const i = CORE.meleeTarget(targets, 0, 0, 0, 1, CORE.MELEE_REACH, CORE.MELEE_CONE);
  assert.strictEqual(i, 1, 'the knife goes where the player is looking');
});


test('melee respects reach and ignores the dead', () => {
  assert.strictEqual(
    CORE.meleeTarget([{ x: 0, z: 3.5, dead: false }], 0, 0, 0, 1, CORE.MELEE_REACH, CORE.MELEE_CONE),
    -1, 'out of reach');
  assert.strictEqual(
    CORE.meleeTarget([{ x: 0, z: 1.5, dead: true }], 0, 0, 0, 1, CORE.MELEE_REACH, CORE.MELEE_CONE),
    -1, 'already down');
  assert.strictEqual(CORE.meleeTarget([], 0, 0, 0, 1, CORE.MELEE_REACH, CORE.MELEE_CONE), -1);
});


test('melee one-shots a base runner but not a tank', () => {
  // Runner base health is 100, tank 320: the knife has to answer the rusher that
  // closed inside the stop distance without trivialising the heavy.
  assert.ok(CORE.MELEE_DAMAGE >= 100, 'a runner dies to one knife');
  assert.ok(CORE.MELEE_DAMAGE < 320, 'a tank does not');
});


test('every attachment declares a real slot, a rank and a trade', () => {
  for (const a of CORE.ATTACHMENTS) {
    assert.ok(CORE.ATTACH_SLOTS.indexOf(a.slot) >= 0, a.key + ' has slot "' + a.slot + '"');
    assert.ok(a.rank >= 1, a.key + ' needs an unlock rank');
    assert.ok(a.name && a.blurb, a.key + ' needs a name and a blurb');
    assert.ok(Object.keys(a.mods).length > 0, a.key + ' modifies nothing');
    assert.strictEqual(CORE.attachmentByKey(a.key), a);
  }
  assert.strictEqual(CORE.attachmentByKey('laser_sight_9000'), null);
});


test('nothing is strictly better than an empty slot', () => {
  // If an attachment is all upside, the "choice" is a checklist.
  for (const a of CORE.ATTACHMENTS) {
    const d = CORE.attachmentDelta(a);
    assert.ok(d.down.length > 0, a.key + ' has no downside, so it is not a trade');
    assert.ok(d.up.length > 0, a.key + ' has no upside, so nobody would take it');
  }
});


test('every slot has something in it, and every attachment is reachable', () => {
  for (const slot of CORE.ATTACH_SLOTS) {
    assert.ok(CORE.attachmentsForSlot(slot).length > 0, slot + ' is empty');
    assert.ok(CORE.ATTACH_SLOT_NAME[slot], slot + ' has no display name');
  }
  for (const a of CORE.ATTACHMENTS) {
    assert.ok(a.rank <= CORE.MAX_RANK, a.key + ' needs rank ' + a.rank + ' but max is ' + CORE.MAX_RANK);
  }
  const keys = CORE.ATTACHMENTS.map((a) => a.key);
  assert.strictEqual(new Set(keys).size, keys.length, 'duplicate attachment key');
});


test('attachments multiply the fields they name and leave the rest alone', () => {
  const eff = CORE.applyAttachments(M4, { mag: 'extmag' });
  const ext = CORE.attachmentByKey('extmag');
  assert.strictEqual(eff.mag, Math.round(M4.mag * ext.mods.mag));
  assert.ok(Math.abs(eff.reload - M4.reload * ext.mods.reload) < 1e-9);
  assert.strictEqual(eff.dmg, M4.dmg, 'an untouched field must not move');
  assert.strictEqual(eff.name, M4.name);
});


test('applying attachments never mutates the base weapon', () => {
  // CFG.weapons is shared across runs; an in-place modify leaks into the next one.
  const snapshot = JSON.stringify(M4);
  CORE.applyAttachments(M4, { mag: 'extmag', barrel: 'longbarrel', under: 'foregrip' });
  assert.strictEqual(JSON.stringify(M4), snapshot);
});


test('a full loadout composes, one slot at a time', () => {
  const full = { optic: 'reddot', barrel: 'longbarrel', under: 'foregrip',
                 mag: 'extmag', stock: 'heavystock' };
  const eff = CORE.applyAttachments(M4, full);
  let expectedRecoilV = M4.recoilV;
  for (const key of ['reddot', 'longbarrel', 'foregrip', 'extmag', 'heavystock']) {
    const m = CORE.attachmentByKey(key).mods.recoilV;
    if (m !== undefined) expectedRecoilV *= m;
  }
  assert.ok(Math.abs(eff.recoilV - expectedRecoilV) < 1e-12, 'recoil must compose across slots');
  assert.strictEqual(eff.attachments.length, 5);
});


test('magazine and reserve stay whole numbers', () => {
  for (const w of [M4, { mag: 5, reserveMax: 35, dmg: 120 }, { mag: 32, reserveMax: 160, dmg: 18 }]) {
    const eff = CORE.applyAttachments(w, { mag: 'extmag' });
    assert.strictEqual(eff.mag, Math.round(eff.mag), 'a magazine of 7.5 rounds is not a thing');
    assert.strictEqual(eff.reserveMax, Math.round(eff.reserveMax));
    assert.ok(eff.mag >= 1, 'a magazine can never round down to zero');
  }
  // Even a shrinking magazine must leave at least one round. mag 1 x 0.85 rounds
  // back to 1, so the case that actually exercises the floor is a zero.
  assert.ok(CORE.applyAttachments({ mag: 1, reserveMax: 0 }, { mag: 'fastmag' }).mag >= 1);
  assert.ok(CORE.applyAttachments({ mag: 0, reserveMax: 0 }, { mag: 'fastmag' }).mag >= 1,
    'a weapon can never end up unable to hold a round');
  assert.ok(CORE.applyAttachments({ mag: 0, reserveMax: 0 }, {}).mag >= 1);
});


test('a non-numeric weapon field is left alone rather than turned into NaN', () => {
  // applyAttachments walks a fixed field list, so the only thing standing between a
  // malformed weapon and a NaN magazine is the type guard.
  // '30' and null both COERCE to numbers, so they prove nothing — the values that
  // expose a missing type guard are the ones that coerce to NaN.
  const weird = { mag: 'thirty', reserveMax: undefined, reload: 2.1, dmg: 26 };
  const eff = CORE.applyAttachments(weird, { mag: 'extmag' });
  assert.ok(!Number.isNaN(eff.reserveMax), 'reserveMax must not become NaN');
  assert.ok(!Number.isNaN(eff.mag), 'mag must not become NaN, it must be left as it was');
  assert.strictEqual(eff.mag, 'thirty', 'a non-numeric field is left untouched');
  assert.ok(Math.abs(eff.reload - 2.1 * CORE.attachmentByKey('extmag').mods.reload) < 1e-9,
    'and the fields that ARE numeric still apply');
});


test('fields the base weapon lacks get a neutral default', () => {
  const eff = CORE.applyAttachments(M4, {});
  assert.strictEqual(eff.adsSpeed, 1);
  assert.strictEqual(eff.penetration, 1);
  assert.strictEqual(eff.sway, 1);
  assert.strictEqual(eff.moveMul, 1);
});


test('a loadout is sanitised against slot, existence and rank', () => {
  assert.deepStrictEqual(CORE.sanitizeLoadout({ optic: 'foregrip' }, 99), {},
    'a foregrip is not an optic');
  assert.deepStrictEqual(CORE.sanitizeLoadout({ optic: 'not_a_thing' }, 99), {});
  assert.deepStrictEqual(CORE.sanitizeLoadout({ optic: 'reddot' }, 1), {},
    'rank 1 cannot equip a rank 2 optic');
  assert.deepStrictEqual(CORE.sanitizeLoadout({ optic: 'reddot' }, 99), { optic: 'reddot' });
  assert.deepStrictEqual(CORE.sanitizeLoadout(null, 99), {});
  assert.deepStrictEqual(CORE.sanitizeLoadout('nope', 99), {});
});


test('a loadout can never stack two attachments in one slot', () => {
  const lo = CORE.sanitizeLoadout({ optic: 'reddot', barrel: 'longbarrel' }, 99);
  assert.strictEqual(Object.keys(lo).length, 2);
  for (const slot in lo) {
    assert.strictEqual(CORE.attachmentByKey(lo[slot]).slot, slot);
  }
});


test('an unsanitised loadout cannot smuggle a locked attachment through', () => {
  // applyAttachments trusts its input, so the rank gate lives in sanitizeLoadout and
  // every read path has to go through it.
  const gated = CORE.sanitizeLoadout({ optic: 'scope4x' }, 1);
  assert.deepStrictEqual(gated, {});
  const eff = CORE.applyAttachments(M4, gated);
  assert.strictEqual(eff.adsSpread, M4.adsSpread, 'nothing should have been applied');
});


test('the delta flips the arrow for stats where lower is better', () => {
  const grip = CORE.attachmentDelta(CORE.attachmentByKey('foregrip'));
  const fields = grip.up.map((x) => x.field);
  assert.ok(fields.indexOf('recoilV') >= 0, 'less recoil has to read as an upside');
  assert.ok(grip.down.map((x) => x.field).indexOf('adsSpeed') >= 0, 'slower ADS is a downside');
  const ext = CORE.attachmentDelta(CORE.attachmentByKey('extmag'));
  assert.ok(ext.down.map((x) => x.field).indexOf('reload') >= 0, 'a longer reload is a downside');
  assert.deepStrictEqual(CORE.attachmentDelta(null), { up: [], down: [] });
});


// ---------------------------------------------------------------- ORDNANCE & MELEE BALANCE RULES
test('grenadeBlastDamage computes explosive damage with floor and linear distance falloff', () => {
  // Ground zero (dist = 0): 100% damage (120)
  assert.strictEqual(CORE.grenadeBlastDamage(0, 7, 120, 1.0), 120);

  // Half-distance (dist = 3.5): 0.35 + 0.65 * 0.5 = 0.675 -> 120 * 0.675 = 81
  assert.ok(Math.abs(CORE.grenadeBlastDamage(3.5, 7, 120, 1.0) - 81) < 1e-6);

  // Scaled damage (e.g. thermite scale 0.45): 120 * 1.0 * 0.45 = 54
  assert.ok(Math.abs(CORE.grenadeBlastDamage(0, 7, 120, 0.45) - 54) < 1e-6);

  // Exactly at boundary or beyond -> 0
  assert.strictEqual(CORE.grenadeBlastDamage(7, 7, 120, 1.0), 0);
  assert.strictEqual(CORE.grenadeBlastDamage(10, 7, 120, 1.0), 0);

  // Edge cases and fallbacks
  assert.strictEqual(CORE.grenadeBlastDamage(-1, 7, 120), 0);
  assert.strictEqual(CORE.grenadeBlastDamage(2, 0, 120), 0);
  assert.strictEqual(CORE.grenadeBlastDamage(NaN, 7, 120), 0);
  assert.strictEqual(CORE.grenadeBlastDamage(0, NaN, 120), 0);
});


test('grenadeSelfDamage computes player explosive self-damage within danger radius', () => {
  // Danger radius = 7 * 0.8 = 5.6 m
  // Ground zero (dist = 0): 55 HP self damage
  assert.strictEqual(CORE.grenadeSelfDamage(0, 7, 55), 55);

  // Half danger radius (dist = 2.8): 55 * (1 - 2.8 / 5.6) = 27.5 -> rounded 28
  assert.strictEqual(CORE.grenadeSelfDamage(2.8, 7, 55), 28);

  // Quarter danger radius (dist = 1.4): 55 * (1 - 1.4 / 5.6) = 55 * 0.75 = 41.25 -> rounded 41
  assert.strictEqual(CORE.grenadeSelfDamage(1.4, 7, 55), 41);

  // At or beyond danger radius -> 0
  assert.strictEqual(CORE.grenadeSelfDamage(5.6, 7, 55), 0);
  assert.strictEqual(CORE.grenadeSelfDamage(6.0, 7, 55), 0);

  // Edge cases
  assert.strictEqual(CORE.grenadeSelfDamage(-1, 7, 55), 0);
  assert.strictEqual(CORE.grenadeSelfDamage(1, 0, 55), 0);
  assert.strictEqual(CORE.grenadeSelfDamage(NaN, 7, 55), 0);
});


test('grenadeChargedSpeed and grenadeThrowSpeed resolve lob velocities and tap thresholds', () => {
  // Ramp duration 1.0s, min speed 6.0 m/s, max speed 13.0 m/s
  assert.strictEqual(CORE.grenadeChargedSpeed(0), 6.0);
  assert.strictEqual(CORE.grenadeChargedSpeed(0.5), 9.5);
  assert.strictEqual(CORE.grenadeChargedSpeed(1.0), 13.0);
  assert.strictEqual(CORE.grenadeChargedSpeed(2.5), 13.0, 'overshooting ramp clamps to max speed');
  assert.strictEqual(CORE.grenadeChargedSpeed(-0.5), 6.0, 'negative charge clamps to min speed');

  // Tap vs hold throw speed (tap threshold 0.22s)
  assert.strictEqual(CORE.grenadeThrowSpeed(0.1, 9.5), 9.5, 'tap throw uses configured default speed');
  assert.strictEqual(CORE.grenadeThrowSpeed(0.22, 9.5), 9.5, 'tap threshold boundary uses default speed');
  assert.strictEqual(CORE.grenadeThrowSpeed(0.5, 9.5), 9.5, 'charged throw at 0.5s resolves charged speed');
  assert.strictEqual(CORE.grenadeThrowSpeed(1.0, 9.5), 13.0, 'charged throw at 1.0s reaches max speed');
});


test('meleeTarget directly supports game entity agents with .pos coordinates', () => {
  const agents = [
    { pos: { x: 0, z: 1.5 }, dead: false },
    { pos: { x: 3.0, z: 0 }, dead: false },
    { pos: { x: 0, z: 1.0 }, dead: true }
  ];

  // Facing forward (+z): agent 0 is within reach (1.5m <= 2.2m) and inside cone; agent 2 is dead
  const idx = CORE.meleeTarget(agents, 0, 0, 0, 1, CORE.MELEE_REACH, CORE.MELEE_CONE);
  assert.strictEqual(idx, 0, 'should select alive agent directly via .pos without intermediate allocations');

  // Facing right (+x): agent 1 is outside reach (3.0m > 2.2m)
  const idxRight = CORE.meleeTarget(agents, 0, 0, 1, 0, CORE.MELEE_REACH, CORE.MELEE_CONE);
  assert.strictEqual(idxRight, -1);
});


test('isSteadyActive, stepSteadyAim, swayAmplitude, swayOffsets, isScoped, recoilDecay, aimAssistAngle, and aimAssistPull govern marksman precision balance', () => {
  // isSteadyActive
  assert.strictEqual(CORE.isSteadyActive('SR', 0.85, true, 2.0), true);
  assert.strictEqual(CORE.isSteadyActive('SR', 0.85, false, 2.0), false);
  assert.strictEqual(CORE.isSteadyActive('SR', 0.75, true, 2.0), false);
  assert.strictEqual(CORE.isSteadyActive('SR', 0.85, true, 0), false);
  assert.strictEqual(CORE.isSteadyActive('AR', 0.85, true, 2.0), false);
  assert.strictEqual(CORE.isSteadyActive('SMG', 0.85, true, 2.0), false);
  assert.strictEqual(CORE.isSteadyActive('BR', 0.85, true, 2.0), false);

  // stepSteadyAim
  assert.ok(Math.abs(CORE.stepSteadyAim(2.0, true, 0.5, 2.2, 2.2) - 1.5) < 1e-4);
  assert.ok(Math.abs(CORE.stepSteadyAim(0.3, true, 0.5, 2.2, 2.2) - 0.0) < 1e-4);
  assert.ok(Math.abs(CORE.stepSteadyAim(1.0, false, 0.5, 2.2, 2.2) - 2.1) < 1e-4);
  assert.ok(Math.abs(CORE.stepSteadyAim(2.0, false, 0.5, 2.2, 2.2) - 2.2) < 1e-4);

  // swayAmplitude
  assert.ok(Math.abs(CORE.swayAmplitude(0.0042, false, 0.14, 1.0) - 0.0042) < 1e-6);
  assert.ok(Math.abs(CORE.swayAmplitude(0.0042, true, 0.14, 1.0) - 0.0042 * 0.14) < 1e-6);
  assert.ok(Math.abs(CORE.swayAmplitude(0.0042, false, 0.14, 1.5) - 0.0042 * 1.5) < 1e-6);

  // swayOffsets
  const s1 = CORE.swayOffsets(0, 0.01);
  assert.ok(Math.abs(s1.x - 0) < 1e-6);
  assert.ok(Math.abs(s1.y - (Math.sin(1.2) * 0.01 * 0.8)) < 1e-6);
  const reuse = { x: 0, y: 0 };
  const s2 = CORE.swayOffsets(1.0, 0.005, reuse);
  assert.strictEqual(s2, reuse);
  assert.ok(Math.abs(reuse.x - (Math.sin(1.7) * 0.005 + Math.sin(0.9) * 0.005 * 0.6)) < 1e-6);

  // isScoped
  assert.strictEqual(CORE.isScoped(0.85, 'SR'), true);
  assert.strictEqual(CORE.isScoped(0.80, 'SR'), false);
  assert.strictEqual(CORE.isScoped(0.85, 'AR'), false);
  assert.strictEqual(CORE.isScoped(0.85, 'SMG'), false);

  // recoilDecay
  assert.ok(Math.abs(CORE.recoilDecay(1.0, 0, 0.02) - 1.0) < 1e-4);
  assert.ok(Math.abs(CORE.recoilDecay(1.0, 1.0, 0.02) - 0.02) < 1e-4);
  assert.ok(Math.abs(CORE.recoilDecay(0.5, 0.5, 0.04) - 0.1) < 1e-4);

  // aimAssistAngle
  assert.ok(Math.abs(CORE.aimAssistAngle(0.14, false, 1.6) - 0.14) < 1e-4);
  assert.ok(Math.abs(CORE.aimAssistAngle(0.14, true, 1.6) - 0.224) < 1e-4);

  // aimAssistPull
  assert.ok(Math.abs(CORE.aimAssistPull(2.2, 0.25) - 0.55) < 1e-4);
  assert.ok(Math.abs(CORE.aimAssistPull(5.0, 0.5) - 1.0) < 1e-4);
});


test('crosshairGapOffset, crosshairOpacity, sprintIndicatorState, and sprintIndicatorLabel govern dynamic crosshair and mobility visuals', () => {
  // crosshairGapOffset
  assert.strictEqual(CORE.crosshairGapOffset(0.05, 0, true), 0);
  assert.strictEqual(CORE.crosshairGapOffset(0.010, 0, false), 0);
  assert.strictEqual(CORE.crosshairGapOffset(0.020, 0, false), 2);
  assert.strictEqual(CORE.crosshairGapOffset(0.065, 0, false), 12);
  assert.strictEqual(CORE.crosshairGapOffset(0.200, 0, false), 24);
  assert.strictEqual(CORE.crosshairGapOffset(0.014, 0.5, false), -3);
  assert.strictEqual(CORE.crosshairGapOffset(0.014, 1.0, false), -6);

  // crosshairOpacity
  assert.strictEqual(CORE.crosshairOpacity(0, false, true), 0);
  // scoped weapon (SR/BR)
  assert.strictEqual(CORE.crosshairOpacity(0, true, false), 1);
  assert.strictEqual(CORE.crosshairOpacity(0.2, true, false), 1);
  assert.ok(Math.abs(CORE.crosshairOpacity(0.525, true, false) - 0.5) < 1e-4);
  assert.strictEqual(CORE.crosshairOpacity(0.75, true, false), 0);
  assert.strictEqual(CORE.crosshairOpacity(1.0, true, false), 0);
  // non-scoped weapon (AR/SMG)
  assert.strictEqual(CORE.crosshairOpacity(0, false, false), 1);
  assert.ok(Math.abs(CORE.crosshairOpacity(0.35, false, false) - 0.5) < 1e-4);
  assert.strictEqual(CORE.crosshairOpacity(0.70, false, false), 0);
  assert.strictEqual(CORE.crosshairOpacity(1.0, false, false), 0);

  // sprintIndicatorState
  assert.strictEqual(CORE.sprintIndicatorState(true, true, true), 'exhausted');
  assert.strictEqual(CORE.sprintIndicatorState(false, true, false), 'slide');
  assert.strictEqual(CORE.sprintIndicatorState(true, false, false), 'tac');
  assert.strictEqual(CORE.sprintIndicatorState(false, false, false), '');

  // sprintIndicatorLabel
  assert.strictEqual(CORE.sprintIndicatorLabel('exhausted'), 'EXHAUSTED');
  assert.strictEqual(CORE.sprintIndicatorLabel('slide'), 'SLIDE');
  assert.strictEqual(CORE.sprintIndicatorLabel('tac'), 'TAC SPRINT');
  assert.strictEqual(CORE.sprintIndicatorLabel(''), '');
});


test('weaponAdsZoom, mobilityFovBoost, targetCameraFov, strafeDirection, cameraRoll, and cameraPositionOffsets govern tactical camera dynamics', () => {
  // Constants
  assert.strictEqual(CORE.SNIPER_ADS_ZOOM, 52);
  assert.strictEqual(CORE.DEFAULT_ADS_ZOOM, 24);
  assert.strictEqual(CORE.SLIDE_FOV_BOOST, 6);
  assert.strictEqual(CORE.TAC_SPRINT_FOV_BOOST, 4);
  assert.strictEqual(CORE.CAMERA_MIN_FOV, 20);
  assert.strictEqual(CORE.CAMERA_MAX_FOV, 130);
  assert.strictEqual(CORE.CAMERA_BOB_X_SCALE, 0.025);
  assert.strictEqual(CORE.CAMERA_BOB_Y_SCALE, 0.05);
  assert.strictEqual(CORE.CAMERA_SLIDE_DIP, 0.45);
  assert.strictEqual(CORE.CAMERA_BOB_ROLL_SCALE, 0.008);
  assert.strictEqual(CORE.CAMERA_SLIDE_ROLL, 0.16);
  assert.strictEqual(CORE.CAMERA_STRAFE_ROLL_SCALE, 0.012);

  // weaponAdsZoom
  assert.strictEqual(CORE.weaponAdsZoom('SR'), 52);
  assert.strictEqual(CORE.weaponAdsZoom('AR'), 24);
  assert.strictEqual(CORE.weaponAdsZoom('SMG'), 24);
  assert.strictEqual(CORE.weaponAdsZoom('SG'), 24);
  assert.strictEqual(CORE.weaponAdsZoom('BR'), 24);
  assert.strictEqual(CORE.weaponAdsZoom(''), 24);
  assert.strictEqual(CORE.weaponAdsZoom(undefined), 24);

  // mobilityFovBoost
  // Nominal standing/running
  assert.strictEqual(CORE.mobilityFovBoost(false, false, 0, false), 0);
  // Slide boost (+6 deg)
  assert.strictEqual(CORE.mobilityFovBoost(true, false, 0, false), 6);
  // Tactical sprint boost (+4 deg)
  assert.strictEqual(CORE.mobilityFovBoost(false, true, 0, false), 4);
  // Slide takes precedence over tac sprint
  assert.strictEqual(CORE.mobilityFovBoost(true, true, 0, false), 6);
  // Reduced motion suppresses mobility FOV boosts
  assert.strictEqual(CORE.mobilityFovBoost(true, false, 0, true), 0);
  assert.strictEqual(CORE.mobilityFovBoost(false, true, 0, true), 0);
  // ADS suppresses mobility FOV boosts to prioritize sight alignment
  assert.strictEqual(CORE.mobilityFovBoost(true, false, 0.8, false), 0);
  assert.strictEqual(CORE.mobilityFovBoost(false, true, 0.6, false), 0);
  assert.strictEqual(CORE.mobilityFovBoost(true, false, 0.4, false), 6);

  // targetCameraFov
  // Base hip-fire
  assert.strictEqual(CORE.targetCameraFov(75, 0, 24, 0), 75);
  // Standard weapon ADS zoom
  assert.strictEqual(CORE.targetCameraFov(75, 1, 24, 0), 51);
  // Sniper rifle ADS zoom
  assert.strictEqual(CORE.targetCameraFov(75, 1, 52, 0), 23);
  // Partial ADS zoom
  assert.strictEqual(CORE.targetCameraFov(75, 0.5, 24, 0), 63);
  // Slide FOV kick
  assert.strictEqual(CORE.targetCameraFov(75, 0, 24, 6), 81);
  // Tactical sprint FOV kick
  assert.strictEqual(CORE.targetCameraFov(75, 0, 24, 4), 79);
  // Bounds clamping
  assert.strictEqual(CORE.targetCameraFov(150, 0, 24, 0), 130);
  assert.strictEqual(CORE.targetCameraFov(10, 1, 52, 0), 20);
  // Fallbacks for corrupt input
  assert.strictEqual(CORE.targetCameraFov(NaN, 0, 24, 0), 75);
  assert.strictEqual(CORE.targetCameraFov(75, NaN, 24, 0), 75);
  assert.strictEqual(CORE.targetCameraFov(75, 0, NaN, 0), 75);

  // strafeDirection
  // Neutral
  assert.strictEqual(CORE.strafeDirection(false, false, 0), 0);
  // Keyboard keys
  assert.strictEqual(CORE.strafeDirection(true, false, 0), -1);
  assert.strictEqual(CORE.strafeDirection(false, true, 0), 1);
  assert.strictEqual(CORE.strafeDirection(true, true, 0), 0);
  // Analog stick
  assert.strictEqual(CORE.strafeDirection(false, false, -0.7), -1);
  assert.strictEqual(CORE.strafeDirection(false, false, 0.8), 1);
  // Analog deadzone (<= 0.15)
  assert.strictEqual(CORE.strafeDirection(false, false, 0.10), 0);
  assert.strictEqual(CORE.strafeDirection(false, false, -0.12), 0);
  // Analog overrides keys if active
  assert.strictEqual(CORE.strafeDirection(true, false, 0.5), 1);

  // cameraRoll
  // Reduced motion suppresses motion roll
  assert.strictEqual(CORE.cameraRoll(1.5, 1.0, 1.0, 1, true, 0, false), 0);
  // Scoped sway roll is preserved even under reduced motion
  assert.strictEqual(CORE.cameraRoll(1.5, 1.0, 1.0, 1, true, 0.08, true), 0.04);
  // Strafe banking roll: left is negative, right is positive
  const rollLeft = CORE.cameraRoll(0, 0, 0, -1, false, 0, false);
  const rollRight = CORE.cameraRoll(0, 0, 0, 1, false, 0, false);
  assert.strictEqual(rollLeft, -0.012);
  assert.strictEqual(rollRight, 0.012);
  // Slide roll tilt (+0.16)
  assert.strictEqual(CORE.cameraRoll(0, 0, 1, 0, false, 0, false), 0.16);
  // Bob roll
  const bobR = CORE.cameraRoll(Math.PI / 2, 1, 0, 0, false, 0, false);
  assert.ok(Math.abs(bobR - 0.008) < 1e-4);

  // cameraPositionOffsets
  const posOut = { x: 0, y: 0 };
  // Reduced motion zeroes position offsets
  CORE.cameraPositionOffsets(1.5, 1.0, 1.0, true, posOut);
  assert.strictEqual(posOut.x, 0);
  assert.strictEqual(posOut.y, 0);
  // Slide dip (-0.45 m)
  CORE.cameraPositionOffsets(0, 0, 1.0, false, posOut);
  assert.strictEqual(posOut.x, 0);
  assert.strictEqual(posOut.y, -0.45);
  // Bob oscillation
  CORE.cameraPositionOffsets(Math.PI / 2, 1.0, 0, false, posOut);
  assert.ok(Math.abs(posOut.x - 0.025) < 1e-4);
  assert.ok(Math.abs(posOut.y - 0.05) < 1e-4);
  // Return new object if not passed
  const freshOut = CORE.cameraPositionOffsets(0, 0, 0, false);
  assert.strictEqual(freshOut.x, 0);
  assert.strictEqual(freshOut.y, 0);
});


test('playerMoveSpeed, movementAccelRate, stepHorizontalVelocity, stepHeadBob, landingStunDuration, stepJumpTimers, canInitiateJump, stepAdsTransition, stepGunSwitch, applyShotKick, decayShotKick, and sniperUnscopeAds govern mobility and combat balance', () => {
  // Constants
  assert.strictEqual(CORE.TAC_SPRINT_SPEED_MUL, 1.25);
  assert.strictEqual(CORE.LAND_STUN_SPEED_MUL, 0.55);
  assert.strictEqual(CORE.ADS_MOVE_SPEED_MUL, 0.65);
  assert.strictEqual(CORE.AIR_SLIDE_ACCEL_RATE, 4);
  assert.strictEqual(CORE.AIR_MOVE_ACCEL_RATE, 7);
  assert.strictEqual(CORE.GROUND_DECEL_DEFAULT, 38);
  assert.strictEqual(CORE.VELOCITY_SNAP_THRESHOLD, 0.05);
  assert.strictEqual(CORE.BOB_SPEED_THRESHOLD, 0.5);
  assert.strictEqual(CORE.BOB_FREQ_SPRINT, 13);
  assert.strictEqual(CORE.BOB_FREQ_WALK, 9);
  assert.strictEqual(CORE.BOB_SPEED_SCALE, 6);
  assert.strictEqual(CORE.BOB_GROW_RATE, 6);
  assert.strictEqual(CORE.BOB_DECAY_RATE, 8);
  assert.strictEqual(CORE.LAND_STUN_BASE_TIME, 0.25);
  assert.strictEqual(CORE.LAND_STUN_SCALE, 0.5);
  assert.strictEqual(CORE.COYOTE_TIME, 0.12);
  assert.strictEqual(CORE.JUMP_BUFFER_TIME, 0.15);
  assert.strictEqual(CORE.ADS_BASE_SPEED, 12);
  assert.strictEqual(CORE.GUN_SWITCH_SPEED, 3.5);
  assert.strictEqual(CORE.SNIPER_UNSCOPE_FACTOR, 0.45);
  assert.strictEqual(CORE.SHOT_KICK_IMPULSE, 0.5);
  assert.strictEqual(CORE.SHOT_KICK_MAX, 1.4);
  assert.strictEqual(CORE.SHOT_KICK_DECAY_BASE, 0.001);

  // playerMoveSpeed:
  // Base walking speed
  assert.strictEqual(CORE.playerMoveSpeed(5.4, 1, false, false, false, false, false, false, 1.65, 0.55, 1), 5.4);
  // Analog partial tilt (0.5x)
  assert.strictEqual(CORE.playerMoveSpeed(5.4, 0.5, false, false, false, false, false, false, 1.65, 0.55, 1), 2.7);
  // Standard sprint (5.4 * 1.65 = 8.91)
  assert.ok(Math.abs(CORE.playerMoveSpeed(5.4, 1, true, false, false, false, false, false, 1.65, 0.55, 1) - 8.91) < 1e-4);
  // Tactical sprint burst (5.4 * 1.65 * 1.25 = 11.1375)
  assert.ok(Math.abs(CORE.playerMoveSpeed(5.4, 1, true, true, false, false, false, false, 1.65, 0.55, 1) - 11.1375) < 1e-4);
  // Downed penalty (5.4 * 0.35 = 1.89)
  assert.ok(Math.abs(CORE.playerMoveSpeed(5.4, 1, false, false, true, false, false, false, 1.65, 0.55, 1) - 1.89) < 1e-4);
  // Hard landing stun penalty (5.4 * 0.55 = 2.97)
  assert.ok(Math.abs(CORE.playerMoveSpeed(5.4, 1, false, false, false, true, false, false, 1.65, 0.55, 1) - 2.97) < 1e-4);
  // Crouch walk (5.4 * 0.55 = 2.97)
  assert.ok(Math.abs(CORE.playerMoveSpeed(5.4, 1, false, false, false, false, true, false, 1.65, 0.55, 1) - 2.97) < 1e-4);
  // Aiming down sights (5.4 * 0.65 = 3.51)
  assert.ok(Math.abs(CORE.playerMoveSpeed(5.4, 1, false, false, false, false, false, true, 1.65, 0.55, 1) - 3.51) < 1e-4);
  // ADS with lightweight stock attachment (+15% mobility -> moveMul 1.15)
  assert.ok(Math.abs(CORE.playerMoveSpeed(5.4, 1, false, false, false, false, false, true, 1.65, 0.55, 1.15) - (5.4 * 0.65 * 1.15)) < 1e-4);

  // movementAccelRate:
  assert.strictEqual(CORE.movementAccelRate(true, false, true, 16, 38), 16);
  assert.strictEqual(CORE.movementAccelRate(true, false, false, 16, 38), 38);
  assert.strictEqual(CORE.movementAccelRate(false, false, true, 16, 38), 7);
  assert.strictEqual(CORE.movementAccelRate(false, true, true, 16, 38), 4);

  // stepHorizontalVelocity:
  const vOut = { x: 0, z: 0 };
  CORE.stepHorizontalVelocity(0, 0, 10, 0, 16, 0.05, true, true, vOut);
  // blend = min(1, 16 * 0.05) = 0.8 -> vx = 8
  assert.ok(Math.abs(vOut.x - 8.0) < 1e-4);
  assert.strictEqual(vOut.z, 0);
  // Stop snap to 0 below threshold (0.05 m/s) when on ground with no input
  CORE.stepHorizontalVelocity(0.03, 0.02, 0, 0, 38, 0.05, true, false, vOut);
  assert.strictEqual(vOut.x, 0);
  assert.strictEqual(vOut.z, 0);

  // stepHeadBob:
  const bobOut = { phase: 0, amp: 0 };
  // Stationary on ground -> decays amplitude
  CORE.stepHeadBob(1.0, 0.8, true, 0.2, false, 0.05, bobOut);
  assert.strictEqual(bobOut.phase, 1.0);
  assert.ok(bobOut.amp < 0.8);
  // Walking -> advances phase by 9 rad/s
  CORE.stepHeadBob(0, 0, true, 3.0, false, 0.1, bobOut);
  assert.ok(Math.abs(bobOut.phase - 0.9) < 1e-4);
  assert.ok(bobOut.amp > 0);
  // Sprinting -> advances phase by 13 rad/s
  CORE.stepHeadBob(0, 0, true, 8.0, true, 0.1, bobOut);
  assert.ok(Math.abs(bobOut.phase - 1.3) < 1e-4);

  // landingStunDuration:
  assert.strictEqual(CORE.landingStunDuration(1.0), 0.25);
  assert.strictEqual(CORE.landingStunDuration(0.5), 0.50);
  assert.strictEqual(CORE.landingStunDuration(0.0), 0.75);

  // stepJumpTimers:
  const jOut = { coyoteT: 0, jumpBufT: 0 };
  // On ground refreshes coyote timer to 0.12s
  CORE.stepJumpTimers(0, 0, true, false, 0.016, jOut);
  assert.strictEqual(jOut.coyoteT, 0.12);
  assert.strictEqual(jOut.jumpBufT, 0);
  // Space pressed registers buffer timer to 0.15s
  CORE.stepJumpTimers(0.1, 0, false, true, 0.016, jOut);
  assert.strictEqual(jOut.jumpBufT, 0.15);
  assert.ok(Math.abs(jOut.coyoteT - (0.1 - 0.016)) < 1e-4);

  // canInitiateJump:
  assert.strictEqual(CORE.canInitiateJump(0.15, 0.12, false, false, false, 0), true);
  // Blocked if no jump buffered
  assert.strictEqual(CORE.canInitiateJump(0, 0.12, false, false, false, 0), false);
  // Blocked if coyote expired
  assert.strictEqual(CORE.canInitiateJump(0.15, 0, false, false, false, 0), false);
  // Blocked if crouching
  assert.strictEqual(CORE.canInitiateJump(0.15, 0.12, true, false, false, 0), false);
  // Blocked if sliding
  assert.strictEqual(CORE.canInitiateJump(0.15, 0.12, false, true, false, 0), false);
  // Blocked if downed
  assert.strictEqual(CORE.canInitiateJump(0.15, 0.12, false, false, true, 0), false);
  // Blocked if stunned by hard landing
  assert.strictEqual(CORE.canInitiateJump(0.15, 0.12, false, false, false, 0.2), false);

  // stepAdsTransition & stepGunSwitch:
  // ADS transition in
  const adsIn = CORE.stepAdsTransition(0, true, 0.05, 1, 1);
  assert.ok(Math.abs(adsIn - (12 * 0.05)) < 1e-4);
  // ADS transition out
  const adsOut = CORE.stepAdsTransition(1, false, 0.05, 1, 1);
  assert.ok(Math.abs(adsOut - (1 - 12 * 0.05)) < 1e-4);
  // Gun switch step
  const switchStep = CORE.stepGunSwitch(0.2, 0.1);
  assert.ok(Math.abs(switchStep - (0.2 + 0.1 * 3.5)) < 1e-4);
  assert.strictEqual(CORE.stepGunSwitch(0.95, 0.1), 1.0);

  // applyShotKick, decayShotKick, sniperUnscopeAds:
  assert.strictEqual(CORE.applyShotKick(0), 0.5);
  assert.strictEqual(CORE.applyShotKick(1.2), 1.4);
  const decayedKick = CORE.decayShotKick(1.0, 0.05);
  assert.ok(decayedKick < 1.0 && decayedKick > 0);
  assert.ok(Math.abs(CORE.sniperUnscopeAds(1.0) - 0.45) < 1e-4);
});


test('viewmodelStance, viewmodelPose, reloadAnimationOffsets, viewmodelBoltOffset, and VFX scaling govern procedural weapon dynamics', () => {
  // 1) viewmodelStance:
  assert.strictEqual(CORE.viewmodelStance(false, false, false, true), 'ads');
  assert.strictEqual(CORE.viewmodelStance(true, true, false, true), 'ads'); // ADS overrides all movement
  assert.strictEqual(CORE.viewmodelStance(true, false, true, false), 'slide'); // Slide overrides sprint
  assert.strictEqual(CORE.viewmodelStance(true, true, false, false), 'tac_sprint'); // Tac sprint overrides regular sprint
  assert.strictEqual(CORE.viewmodelStance(true, false, false, false), 'sprint');
  assert.strictEqual(CORE.viewmodelStance(false, false, false, false), 'idle');

  // 2) viewmodelStanceOffsets:
  const oIdle = CORE.viewmodelStanceOffsets('idle');
  assert.strictEqual(oIdle.posX, 0);
  assert.strictEqual(oIdle.posY, 0);
  assert.strictEqual(oIdle.posZ, 0);
  assert.strictEqual(oIdle.rotX, 0);
  assert.strictEqual(oIdle.rotY, 0);
  assert.strictEqual(oIdle.rotZ, 0);

  const oSprint = CORE.viewmodelStanceOffsets('sprint');
  assert.strictEqual(oSprint.posX, 0.08);
  assert.strictEqual(oSprint.posY, -0.06);
  assert.strictEqual(oSprint.rotY, -0.35);
  assert.strictEqual(oSprint.rotZ, 0.30);

  const oTac = CORE.viewmodelStanceOffsets('tac_sprint');
  assert.strictEqual(oTac.posX, -0.04);
  assert.strictEqual(oTac.posY, 0.06);
  assert.strictEqual(oTac.rotX, 0.28);
  assert.strictEqual(oTac.rotY, -0.18);
  assert.strictEqual(oTac.rotZ, 0.38);

  const oSlide = CORE.viewmodelStanceOffsets('slide');
  assert.strictEqual(oSlide.posX, 0.05);
  assert.strictEqual(oSlide.posY, -0.08);
  assert.strictEqual(oSlide.rotX, -0.12);

  // Zero-allocation out object reuse:
  const outAlloc = { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0 };
  const resAlloc = CORE.viewmodelStanceOffsets('tac_sprint', outAlloc);
  assert.strictEqual(resAlloc, outAlloc);
  assert.strictEqual(outAlloc.posY, 0.06);

  // 3) reloadAnimationOffsets:
  const rInactive = CORE.reloadAnimationOffsets(-1, 2.5);
  assert.strictEqual(rInactive.dip, 0);
  assert.strictEqual(rInactive.rot, 0);
  assert.strictEqual(rInactive.magY, CORE.VIEWMODEL_MAG_REST_Y);

  const rMid = CORE.reloadAnimationOffsets(1.25, 2.5); // p = 0.5 (peak bump)
  assert.ok(Math.abs(rMid.dip - CORE.VIEWMODEL_RELOAD_DIP) < 1e-4);
  assert.ok(Math.abs(rMid.rot - CORE.VIEWMODEL_RELOAD_ROT) < 1e-4);
  assert.ok(rMid.magY < CORE.VIEWMODEL_MAG_REST_Y);

  const rDone = CORE.reloadAnimationOffsets(2.5, 2.5);
  assert.strictEqual(rDone.dip, 0);
  assert.strictEqual(rDone.rot, 0);
  assert.strictEqual(rDone.magY, CORE.VIEWMODEL_MAG_REST_Y);

  // 4) viewmodelBoltOffset:
  assert.strictEqual(CORE.viewmodelBoltOffset(0), CORE.VIEWMODEL_BOLT_REST_Z);
  assert.ok(Math.abs(CORE.viewmodelBoltOffset(0.5) - (CORE.VIEWMODEL_BOLT_REST_Z + 0.5 * CORE.VIEWMODEL_BOLT_KICK_SCALE)) < 1e-5);
  assert.strictEqual(CORE.viewmodelBoltOffset(999), CORE.VIEWMODEL_BOLT_REST_Z + CORE.VIEWMODEL_BOLT_KICK_MAX);

  // 5) viewmodelPose:
  const poseOut = { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0 };
  // Hip idle:
  CORE.viewmodelPose(0, 'idle', 0, 0, 0, 0, 0, false, 1, 0, 0, 0, 1.77, false, poseOut);
  assert.ok(Math.abs(poseOut.posX - CORE.VIEWMODEL_HIP_X) < 1e-4);
  assert.ok(Math.abs(poseOut.posY - CORE.VIEWMODEL_HIP_Y) < 1e-4);
  assert.ok(Math.abs(poseOut.posZ - CORE.VIEWMODEL_HIP_Z) < 1e-4);
  assert.ok(Math.abs(poseOut.rotY - 0.06) < 1e-4);

  // Full ADS: aligns to sight center regardless of stance offsets:
  CORE.viewmodelPose(1, 'sprint', 0, 0, 0, 0, 0, false, 1, 0, 0, 0, 1.77, false, poseOut);
  assert.ok(Math.abs(poseOut.posX - CORE.VIEWMODEL_ADS_X) < 1e-4);
  assert.ok(Math.abs(poseOut.posY - CORE.VIEWMODEL_ADS_Y) < 1e-4);
  assert.ok(Math.abs(poseOut.posZ - CORE.VIEWMODEL_ADS_Z) < 1e-4);
  assert.ok(Math.abs(poseOut.rotX) < 1e-4);
  assert.ok(Math.abs(poseOut.rotY) < 1e-4);
  assert.ok(Math.abs(poseOut.rotZ) < 1e-4);

  // Tactical sprint hip pose:
  CORE.viewmodelPose(0, 'tac_sprint', 0, 0, 0, 0, 0, false, 1, 0, 0, 0, 1.77, false, poseOut);
  assert.ok(Math.abs(poseOut.posX - (CORE.VIEWMODEL_HIP_X - 0.04)) < 1e-4);
  assert.ok(Math.abs(poseOut.posY - (CORE.VIEWMODEL_HIP_Y + 0.06)) < 1e-4);
  assert.ok(Math.abs(poseOut.rotX - 0.28) < 1e-4);
  assert.ok(Math.abs(poseOut.rotY - (0.06 - 0.18)) < 1e-4);
  assert.ok(Math.abs(poseOut.rotZ - 0.38) < 1e-4);

  // Reduced motion suppresses bobbing:
  const poseBobNormal = CORE.viewmodelPose(0, 'idle', 0, 0, 0, Math.PI / 2, 1, false, 1, 0, 0, 0, 1.77, false);
  const poseBobReduced = CORE.viewmodelPose(0, 'idle', 0, 0, 0, Math.PI / 2, 1, false, 1, 0, 0, 0, 1.77, true);
  assert.ok(Math.abs(poseBobNormal.posX - (CORE.VIEWMODEL_HIP_X + CORE.VIEWMODEL_BOB_SCALE)) < 1e-4);
  assert.ok(Math.abs(poseBobReduced.posX - CORE.VIEWMODEL_HIP_X) < 1e-4);

  // 6) stepMuzzleFlash:
  assert.ok(Math.abs(CORE.stepMuzzleFlash(1, 0.05, 12) - 0.4) < 1e-4);
  assert.strictEqual(CORE.stepMuzzleFlash(0.2, 0.05, 12), 0);

  // 7) stepMuzzleLight:
  assert.ok(Math.abs(CORE.stepMuzzleLight(3.2 * 4, 0.05, 26, 1) - (12.8 - 0.05 * 26 * 4)) < 1e-4);
  assert.strictEqual(CORE.stepMuzzleLight(1, 0.1, 26, 1), 0);

  // 8) impactVfxScale:
  assert.strictEqual(CORE.impactVfxScale(0.25, 0.25), 1.0);
  assert.ok(Math.abs(CORE.impactVfxScale(0.125, 0.25) - (1 + (0.125) * 6) * 0.5) < 1e-4);
  assert.strictEqual(CORE.impactVfxScale(0, 0.25), 0.001);
});


test('canReload, effectiveReloadDuration, isReloadComplete, completeReload, munitionsAmmoRestore, airstrike, enemy ballistics, and pickup lifecycle govern combat ordnance and balance', () => {
  // 1) canReload
  assert.strictEqual(CORE.canReload(15, 30, 90, false), true);
  assert.strictEqual(CORE.canReload(0, 30, 90, false), true);
  assert.strictEqual(CORE.canReload(30, 30, 90, false), false, 'full magazine cannot reload');
  assert.strictEqual(CORE.canReload(35, 30, 90, false), false, 'overfilled magazine cannot reload');
  assert.strictEqual(CORE.canReload(15, 30, 0, false), false, 'zero reserve cannot reload');
  assert.strictEqual(CORE.canReload(15, 30, -5, false), false, 'negative reserve cannot reload');
  assert.strictEqual(CORE.canReload(15, 30, 90, true), false, 'already reloading cannot reload');
  assert.strictEqual(CORE.canReload(null, NaN, undefined, false), false, 'invalid inputs cannot reload');

  // 2) effectiveReloadDuration & isReloadComplete
  assert.strictEqual(CORE.CAN_RELOAD_MIN_DURATION, 0.05);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.1, 1.0) - 2.1) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.1, 0.7) - 1.47) < 1e-4);
  assert.strictEqual(CORE.effectiveReloadDuration(0, 0), 0.05);
  assert.strictEqual(CORE.isReloadComplete(1.46, 1.47), false);
  assert.strictEqual(CORE.isReloadComplete(1.47, 1.47), true);
  assert.strictEqual(CORE.isReloadComplete(2.0, 1.47), true);
  assert.strictEqual(CORE.isReloadComplete(NaN, 1.47), false);

  // 3) completeReload
  const out = { ammo: 0, reserve: 0, take: 0 };
  const r1 = CORE.completeReload(10, 30, 50, out);
  assert.strictEqual(r1.ammo, 30);
  assert.strictEqual(r1.reserve, 30);
  assert.strictEqual(r1.take, 20);
  assert.strictEqual(r1, out, 'reuses output object without allocation');

  // Partial reload when reserve is lower than needed
  const r2 = CORE.completeReload(25, 30, 3);
  assert.strictEqual(r2.ammo, 28);
  assert.strictEqual(r2.reserve, 0);
  assert.strictEqual(r2.take, 3);

  // Full mag reload does nothing
  const r3 = CORE.completeReload(30, 30, 50);
  assert.strictEqual(r3.ammo, 30);
  assert.strictEqual(r3.reserve, 50);
  assert.strictEqual(r3.take, 0);

  // 4) munitionsAmmoRestore
  assert.strictEqual(CORE.MUNITIONS_MAG_RATIO, 0.5);
  assert.strictEqual(CORE.munitionsAmmoRestore(30, 120, 30, 0.5), 45);
  assert.strictEqual(CORE.munitionsAmmoRestore(110, 120, 30, 0.5), 120, 'clamps to reserveMax');
  assert.strictEqual(CORE.munitionsAmmoRestore(50, 100, 20), 60, 'defaults to MUNITIONS_MAG_RATIO');

  // 5) Sentry combat constants & deploy offsets
  assert.strictEqual(CORE.SENTRY_RANGE, 26);
  assert.strictEqual(CORE.SENTRY_ROF, 0.22);
  assert.strictEqual(CORE.SENTRY_DMG, 22);
  assert.strictEqual(CORE.SENTRY_DEPLOY_OFFSET, 2.2);
  assert.strictEqual(CORE.MUNITIONS_DEPLOY_OFFSET, 1.8);

  // 6) Airstrike scheduling and coordinates
  assert.strictEqual(CORE.AIRSTRIKE_LEAD_DIST, 14);
  assert.strictEqual(CORE.AIRSTRIKE_BOMB_COUNT, 6);
  assert.strictEqual(CORE.AIRSTRIKE_SPACING, 5);
  assert.strictEqual(CORE.AIRSTRIKE_BASE_DELAY, 700);
  assert.strictEqual(CORE.AIRSTRIKE_STEP_DELAY, 260);
  assert.strictEqual(CORE.AIRSTRIKE_JITTER, 6);

  assert.strictEqual(CORE.airstrikeDelay(0), 700);
  assert.strictEqual(CORE.airstrikeDelay(1), 960);
  assert.strictEqual(CORE.airstrikeDelay(5), 2000);

  const strikeCoord = CORE.airstrikeBombCoord(0, 0, 0, 1, 2, 14, 5, 0.5, -0.5);
  assert.ok(Math.abs(strikeCoord.x - 0.5) < 1e-4);
  assert.ok(Math.abs(strikeCoord.z - (14 + 10 - 0.5)) < 1e-4);

  // 7) Enemy grenade ballistics and burst intervals
  assert.strictEqual(CORE.ENEMY_GRENADE_MIN_SPEED, 6);
  assert.strictEqual(CORE.ENEMY_GRENADE_MAX_SPEED, 13);
  assert.strictEqual(CORE.ENEMY_GRENADE_SPEED_DIST_SCALE, 0.32);
  assert.strictEqual(CORE.ENEMY_GRENADE_ARC_Y, 0.62);
  assert.strictEqual(CORE.ENEMY_GRENADE_FUSE_BONUS, 0.4);
  assert.strictEqual(CORE.ENEMY_GRENADE_JITTER, 1.2);

  assert.strictEqual(CORE.enemyGrenadeSpeed(0), 6);
  assert.ok(Math.abs(CORE.enemyGrenadeSpeed(10) - 9.2) < 1e-4);
  assert.strictEqual(CORE.enemyGrenadeSpeed(100), 13, 'clamps to max speed');

  assert.ok(Math.abs(CORE.enemyGrenadeFuse(2.5, 0.4) - 2.9) < 1e-4);
  assert.ok(Math.abs(CORE.enemyGrenadeFuse(3.0) - 3.4) < 1e-4);

  assert.ok(Math.abs(CORE.enemyGrenadeCooldown(true, 10, 0.5) - (10 + 5.5 + 2)) < 1e-4);
  assert.ok(Math.abs(CORE.enemyGrenadeCooldown(false, 10, 0.5) - (10 + 11 + 4.5)) < 1e-4);

  assert.strictEqual(CORE.enemyBurstInterval(2, 0.4, 0.5), 0.12);
  assert.ok(Math.abs(CORE.enemyBurstInterval(0, 0.4, 0.5) - 0.4 * 1.6 * (0.8 + 0.2)) < 1e-4);

  // 8) Tactical equipment & pickup lifecycle dynamics
  assert.strictEqual(CORE.PICKUP_LIFE, 25);
  assert.strictEqual(CORE.PICKUP_BLINK_START, 20);
  assert.strictEqual(CORE.PICKUP_COLLECT_RADIUS, 1.3);
  assert.strictEqual(CORE.PICKUP_POWER_ROT_SPEED, 4);
  assert.strictEqual(CORE.PICKUP_STANDARD_ROT_SPEED, 2);
  assert.strictEqual(CORE.FLASH_OVERLAY_MAX_ALPHA, 0.92);
  assert.strictEqual(CORE.FLASH_OVERLAY_DURATION_SCALE, 1.5);

  assert.ok(Math.abs(CORE.pickupBobHeight(0, false) - 0.3) < 1e-4);
  assert.ok(Math.abs(CORE.pickupBobHeight(0, true) - 0.55) < 1e-4);

  assert.strictEqual(CORE.isPickupVisible(10, 20, 25), true);
  assert.strictEqual(CORE.isPickupVisible(26, 20, 25), false, 'despawned after max life');
  assert.strictEqual(typeof CORE.isPickupVisible(21, 20, 25), 'boolean', 'blinking phase returns boolean');

  // pickupBlinkOpacity: smooth opacity for despawn blink window
  assert.strictEqual(CORE.pickupBlinkOpacity(10, 20, 25), 1, 'fully opaque before blink window');
  assert.strictEqual(CORE.pickupBlinkOpacity(25, 20, 25), 0, 'zero at maxLife');
  assert.strictEqual(CORE.pickupBlinkOpacity(30, 20, 25), 0, 'zero past maxLife');
  const midBlink = CORE.pickupBlinkOpacity(22.5, 20, 25);
  assert.ok(midBlink >= 0.08 && midBlink <= 1, 'mid-blink opacity in [0.08, 1], got ' + midBlink);
  // Edge cases
  assert.strictEqual(CORE.pickupBlinkOpacity(0, 20, 25), 1, 'zero time = fully opaque');
  assert.strictEqual(CORE.pickupBlinkOpacity(NaN, 20, 25), 1, 'NaN time treated as 0');

  assert.strictEqual(CORE.canCollectPickup(0, 0, 0.5, 0.5, 1.3), true);
  assert.strictEqual(CORE.canCollectPickup(0, 0, 2, 2, 1.3), false);

  assert.strictEqual(typeof CORE.grenadeBlinkVisible(1.5, 0, 0), 'boolean');
  assert.strictEqual(CORE.grenadeBlinkVisible(Infinity, 0.6, 0.5), true);
  assert.strictEqual(CORE.grenadeBlinkVisible(Infinity, 0.3, 0.5), false);

  assert.ok(Math.abs(CORE.flashOverlayOpacity(1.5, 1.5, 0.92) - 0.92) < 1e-4);
  assert.ok(Math.abs(CORE.flashOverlayOpacity(0.75, 1.5, 0.92) - 0.5) < 1e-4);
  assert.strictEqual(CORE.flashOverlayOpacity(0, 1.5, 0.92), 0);

  assert.ok(Math.abs(CORE.smokeCloudScale(0, 4, 1.0) - 1.0) < 1e-4);
  assert.ok(Math.abs(CORE.smokeCloudScale(1.0, 4, 1.0) - 4.0) < 1e-4);
  assert.ok(Math.abs(CORE.smokeCloudOpacity(1.5, 1.5, 0.62) - 0.62) < 1e-4);
  assert.strictEqual(CORE.smokeCloudOpacity(0, 1.5, 0.62), 0);

  assert.ok(Math.abs(CORE.burnPatchOpacity(1.0, 2.0, 0.5) - 0.25) < 1e-4);
  assert.strictEqual(CORE.burnPatchOpacity(0, 2.0, 0.5), 0);
});


test('casing dynamics, ground settling, smooth scale fade, and viewmodel kinematics govern visual polish', () => {
  // 1) Constants
  assert.strictEqual(CORE.CASING_MAX, 24);
  assert.strictEqual(CORE.CASING_LIFETIME, 2.2);
  assert.strictEqual(CORE.CASING_FADE_DURATION, 0.35);
  assert.strictEqual(CORE.CASING_FLOOR_Y, 0.02);
  assert.strictEqual(CORE.CASING_GRAVITY, 12);
  assert.strictEqual(CORE.CASING_BOUNCE, 0.35);
  assert.strictEqual(CORE.CASING_FRICTION, 0.5);
  assert.strictEqual(CORE.CASING_SPIN_DAMP, 0.4);
  assert.strictEqual(CORE.CASING_REST_SPEED, 0.6);
  assert.strictEqual(CORE.CASING_SND_GAP, 0.09);
  assert.strictEqual(CORE.VIEWMODEL_MANTLE_IN_RATE, 8);
  assert.strictEqual(CORE.VIEWMODEL_MANTLE_OUT_RATE, 5);

  // 2) casingScale
  assert.strictEqual(CORE.casingScale(2.2, 2.2, 0.35), 1.0);
  assert.strictEqual(CORE.casingScale(0.35, 2.2, 0.35), 1.0);
  assert.ok(Math.abs(CORE.casingScale(0.175, 2.2, 0.35) - 0.5) < 1e-4);
  assert.strictEqual(CORE.casingScale(0, 2.2, 0.35), 0.001);
  assert.strictEqual(CORE.casingScale(-0.5, 2.2, 0.35), 0.001);
  assert.strictEqual(CORE.casingScale(NaN), 0.001);

  // 3) casingEjectVelocity
  const vel = CORE.casingEjectVelocity(1, 0, 0, 0.5, 0.5);
  assert.ok(Math.abs(vel.x - 2.1) < 1e-4);
  assert.ok(Math.abs(vel.y - 1.9) < 1e-4);
  assert.ok(Math.abs(vel.z - 0) < 1e-4);

  // 4) stepCasingPhysics
  const outAir = CORE.stepCasingPhysics(0, 1.0, 0, 1.0, 2.0, 0, 0, 0, 0, 0.1, 12, 0.35, 0.5, 0.4, 0.02, 0.6);
  assert.ok(Math.abs(outAir.y - 1.08) < 1e-4);
  assert.ok(Math.abs(outAir.vy - 0.8) < 1e-4);
  assert.strictEqual(outAir.rest, false);
  assert.strictEqual(outAir.bounced, false);

  const outFloor = CORE.stepCasingPhysics(0, 0.05, 0, 1.0, -2.0, 0, 2.0, 0, 0, 0.05, 12, 0.35, 0.5, 0.4, 0.02, 0.6);
  assert.strictEqual(outFloor.y, 0.02);
  assert.strictEqual(outFloor.bounced, true);
  assert.ok(Math.abs(outFloor.vy - 0.91) < 1e-4);
  assert.ok(Math.abs(outFloor.vx - 0.5) < 1e-4);
  assert.ok(Math.abs(outFloor.spinX - 0.8) < 1e-4);

  const outRest = CORE.stepCasingPhysics(0, 0.02, 0, 0.2, -0.3, 0, 1.0, 0, 0, 0.05, 12, 0.35, 0.5, 0.4, 0.02, 0.6);
  assert.strictEqual(outRest.rest, true);
  assert.strictEqual(outRest.vx, 0);
  assert.strictEqual(outRest.vy, 0);
  assert.strictEqual(outRest.vz, 0);
  assert.strictEqual(outRest.spinX, 0);
  assert.strictEqual(outRest.spinY, 0);
  assert.strictEqual(outRest.spinZ, 0);

  // 5) casingRestRotation
  const rot = CORE.casingRestRotation(0.2, 1.5, 0.8);
  assert.ok(Math.abs(rot.rotX - Math.PI * 0.5) < 1e-4);
  assert.strictEqual(rot.rotY, 1.5);
  assert.strictEqual(rot.rotZ, 0);

  // 6) stepMeleeKnifePose
  const kPose = CORE.stepMeleeKnifePose(CORE.MELEE_CONTACT_PROGRESS);
  const kStart = CORE.stepMeleeKnifePose(0);
  assert.ok(Math.abs(kPose.posX) < 0.05);
  assert.ok(kPose.posY > kStart.posY);
  assert.ok(kPose.posZ < kStart.posZ);
  const kEnd = CORE.stepMeleeKnifePose(1);
  for (const axis of Object.keys(kStart)) assert.ok(Math.abs(kStart[axis] - kEnd[axis]) < 1e-6);

  // 7) meleeGunDodgeOffsets
  const dStart = CORE.meleeGunDodgeOffsets(0);
  assert.strictEqual(dStart.posY, 0);
  assert.strictEqual(dStart.rotX, 0);
  assert.strictEqual(dStart.rotZ, 0);
  const dMid = CORE.meleeGunDodgeOffsets(0.5);
  assert.ok(Math.abs(dMid.posY - (-0.25)) < 1e-4);
  assert.ok(Math.abs(dMid.rotX - (-0.5)) < 1e-4);
  assert.ok(Math.abs(dMid.rotZ - 0.4) < 1e-4);

  // 8) stepViewmodelMantle & viewmodelMantleOffsets
  assert.strictEqual(CORE.stepViewmodelMantle(0, true, 0.05), 0.4);
  assert.strictEqual(CORE.stepViewmodelMantle(1, false, 0.05), 0.75);
  const mOffsets = CORE.viewmodelMantleOffsets(1.0);
  assert.ok(Math.abs(mOffsets.posY - (-0.18)) < 1e-4);
  assert.ok(Math.abs(mOffsets.rotX - (-0.3)) < 1e-4);
  assert.ok(Math.abs(mOffsets.rotZ - 0.5) < 1e-4);

  // 9) reloadHandOffsets
  const handRest = CORE.reloadHandOffsets(0, 0, 0, 0, 0, 0, 0);
  assert.strictEqual(handRest.posX, 0);
  assert.strictEqual(handRest.posY, 0);
  assert.strictEqual(handRest.posZ, 0);
  const handMid = CORE.reloadHandOffsets(0.4, 0.05, 0, 0.1, 0, 0, 0);
  assert.ok(handMid.posX !== 0);
  assert.ok(handMid.posY !== 0);
  assert.ok(handMid.posZ !== 0);

  // 10) viewmodelLateralSpeed, stepViewmodelTilt, viewmodelLookInertiaTarget
  assert.ok(Math.abs(CORE.viewmodelLateralSpeed(5, 0, 0) - 5) < 1e-4);
  assert.ok(Math.abs(CORE.viewmodelLateralSpeed(0, 5, Math.PI / 2) - (-5)) < 1e-4);
  const tilt = CORE.stepViewmodelTilt(0, 5, 0, 1, 0.05);
  assert.ok(tilt < 0);
  const lookX = CORE.viewmodelLookInertiaTarget(0.02, false, 0, 1);
  assert.ok(lookX > 0);
  const lookY = CORE.viewmodelLookInertiaTarget(0.02, true, 0, 1);
  assert.ok(lookY < 0);
});


test('enemy combat kinematics, slide steering kinetics, tactical sprint gating, bleedout lifecycle, and objective progress balance rules govern gameplay dynamics', () => {
  // 1) Constants
  assert.strictEqual(CORE.STEP_HEIGHT, 0.60);
  assert.strictEqual(CORE.SLIDE_STEER_RATE, 2.2);
  assert.strictEqual(CORE.TAC_TAP_WINDOW, 0.32);
  assert.strictEqual(CORE.TAC_DURATION, 2.5);
  assert.strictEqual(CORE.GRENADE_BOUNCE_LAT_DAMP, 0.55);
  assert.strictEqual(CORE.GRENADE_ROLL_LAT_DAMP, 0.30);

  // 2) Enemy archetype scales, collider radius, and head height
  assert.strictEqual(CORE.enemyScale(0), 1.0);
  assert.strictEqual(CORE.enemyScale(1), 1.0);
  assert.strictEqual(CORE.enemyScale(2), 1.25);
  assert.strictEqual(CORE.enemyScale(3), 1.1);
  assert.strictEqual(CORE.enemyScale(4), 0.88);
  assert.strictEqual(CORE.enemyScale(5), 1.0);

  assert.strictEqual(CORE.enemyColliderRadius(0), 0.4);
  assert.strictEqual(CORE.enemyColliderRadius(1), 0.4);
  assert.ok(Math.abs(CORE.enemyColliderRadius(2) - 0.56) < 1e-4);
  assert.strictEqual(CORE.enemyColliderRadius(3), 0.4);

  assert.strictEqual(CORE.enemyHeadHeight(0, 0), 1.85);
  assert.strictEqual(CORE.enemyHeadHeight(1.0, 0), 2.85);
  assert.strictEqual(CORE.enemyHeadHeight(0, 2), 2.3);
  assert.strictEqual(CORE.enemyHeadHeight(2.0, 2), 4.3);

  // 3) Spawn speed multiplier and flanking determination
  assert.strictEqual(CORE.enemySpawnSpeedMultiplier(0, false, 1.0), 0.85);
  assert.strictEqual(CORE.enemySpawnSpeedMultiplier(1, false, 1.0), 1.15);
  const eliteMul = CORE.enemySpawnSpeedMultiplier(0.5, true, 1.0);
  assert.ok(Math.abs(eliteMul - (1.0 * CORE.ELITE.speedMul)) < 1e-4);
  assert.strictEqual(CORE.enemySpawnSpeedMultiplier(0.5, false, 1.5), 1.5);

  assert.strictEqual(CORE.isEnemyFlanker(4, false, 0.9), true, 'scout always flanks');
  assert.strictEqual(CORE.isEnemyFlanker(3, true, 0.1), false, 'shield never flanks');
  assert.strictEqual(CORE.isEnemyFlanker(5, true, 0.1), false, 'grenadier never flanks');
  assert.strictEqual(CORE.isEnemyFlanker(1, false, 0.1), false, 'waveFlanking off prevents flanking');
  assert.strictEqual(CORE.isEnemyFlanker(1, true, 0.3), true, 'rifleman flanks when rolled');
  assert.strictEqual(CORE.isEnemyFlanker(1, true, 0.6), false, 'rifleman does not flank when roll exceeds 0.45');

  // 4) Enemy steering velocities and strafe duration
  const fbOut = { x: 0, z: 0 };
  const fbRes = CORE.enemyFallbackVelocity(0, 1, 1, fbOut);
  assert.strictEqual(fbRes, fbOut, 'fallback velocity reuses out object');
  assert.ok(Math.abs(fbOut.z - (-0.8)) < 0.05, 'backs away from player');
  assert.ok(Math.abs(Math.hypot(fbOut.x, fbOut.z) - 1.0) < 1e-4, 'normalized velocity');

  const strOut = { x: 0, z: 0 };
  const strRes = CORE.enemyStrafeVelocity(0, 1, 1, strOut);
  assert.strictEqual(strRes, strOut, 'strafe velocity reuses out object');
  assert.ok(Math.abs(strOut.x - (-1.0)) < 1e-4, 'moves perpendicular');
  assert.ok(Math.abs(strOut.z) < 1e-4);

  assert.strictEqual(CORE.enemyStrafeDuration(0), 1.5);
  assert.strictEqual(CORE.enemyStrafeDuration(1), 3.5);

  // 5) Enemy grenade throwing distance windows
  assert.strictEqual(CORE.canEnemyThrowGrenade(5, 20, false), true);
  assert.strictEqual(CORE.canEnemyThrowGrenade(5, 5, false), false, 'too close for grenadier');
  assert.strictEqual(CORE.canEnemyThrowGrenade(5, 40, false), false, 'too far for grenadier');
  assert.strictEqual(CORE.canEnemyThrowGrenade(5, 20, true), false, 'cannot throw when player dead');
  assert.strictEqual(CORE.canEnemyThrowGrenade(1, 15, false), true);
  assert.strictEqual(CORE.canEnemyThrowGrenade(1, 5, false), false, 'too close for rifleman');
  assert.strictEqual(CORE.canEnemyThrowGrenade(1, 35, false), false, 'too far for rifleman');
  assert.strictEqual(CORE.canEnemyThrowGrenade(0, 15, false), false, 'runners do not throw');

  // 6) Enemy footstep rates and interval
  assert.strictEqual(CORE.enemyFootstepRate(0), 1.7);
  assert.strictEqual(CORE.enemyFootstepRate(2), 0.9);
  assert.strictEqual(CORE.enemyFootstepRate(1), 1.1);
  assert.strictEqual(CORE.enemyFootstepInterval(1.0), 0.55);
  assert.strictEqual(CORE.enemyFootstepInterval(2.0), 0.275);

  // 7) Relocation facing alignment and candidate scoring
  const behindAlign = CORE.relocateFacingAlignment(0, 10, 0, -1, 10);
  assert.strictEqual(behindAlign, 1.0, 'target is directly behind player');
  const frontAlign = CORE.relocateFacingAlignment(0, -10, 0, -1, 10);
  assert.strictEqual(frontAlign, -1.0, 'target is in front of player');
  const scoreBehind = CORE.relocateCandidateScore(20, 1.0);
  assert.strictEqual(scoreBehind, 5.0);
  const scoreOffset = CORE.relocateCandidateScore(28, 0);
  assert.strictEqual(scoreOffset, -8.0);

  // 8) Slide steering kinetics
  const slideDirOut = { x: 0, z: -1 };
  const steerRes = CORE.stepSlideSteering(slideDirOut.x, slideDirOut.z, 1, 0, 0.05, 2.2, slideDirOut);
  assert.strictEqual(steerRes, slideDirOut, 'steer reuses out object');
  assert.ok(slideDirOut.x > 0, 'steers to the right with A/D input');
  assert.ok(Math.abs(Math.hypot(slideDirOut.x, slideDirOut.z) - 1.0) < 1e-4, 'normalized steering dir');
  const noSteer = CORE.stepSlideSteering(0, -1, 0, 0, 0.05, 2.2);
  assert.strictEqual(noSteer.x, 0);
  assert.strictEqual(noSteer.z, -1);

  // 9) Tactical sprint double-tap gating
  assert.strictEqual(CORE.isTacSprintTriggered(10.2, 10.0, false, 0.32), true);
  assert.strictEqual(CORE.isTacSprintTriggered(10.5, 10.0, false, 0.32), false, 'outside window');
  assert.strictEqual(CORE.isTacSprintTriggered(10.2, 10.0, true, 0.32), false, 'exhausted');

  // 10) Grenade ground bounce velocity and rest detection
  const bounceOut = { x: 0, y: 0, z: 0 };
  const b1 = CORE.stepGrenadeBounceVelocity(4.0, -6.0, 2.0, 0.45, 1, bounceOut);
  assert.strictEqual(b1, bounceOut);
  assert.ok(Math.abs(b1.y - 2.7) < 1e-4, 'inverts vy with bounce factor');
  assert.ok(Math.abs(b1.x - 2.2) < 1e-4, 'first bounce applies 0.55 lateral damping');
  const b2 = CORE.stepGrenadeBounceVelocity(2.2, -2.7, 1.1, 0.45, 2, bounceOut);
  assert.ok(Math.abs(b2.x - (2.2 * 0.55 * 0.30)) < 1e-4, 'subsequent rolling applies heavy 0.30 friction');

  assert.strictEqual(CORE.isGrenadeAtRest(0.04, 0.05, 0.10, 2), true);
  assert.strictEqual(CORE.isGrenadeAtRest(0.2, 0.05, 0.10, 2), false, 'moving too fast horizontally');
  assert.strictEqual(CORE.isGrenadeAtRest(0.04, 0.3, 0.10, 2), false, 'moving too fast vertically');
  assert.strictEqual(CORE.isGrenadeAtRest(0.04, 0.05, 0.10, 1), false, 'not grounded enough times');

  // 11) Bleedout countdown formatting
  assert.strictEqual(CORE.downBleedoutLabel(9.43), 'BLEEDING OUT — 9.4s');
  assert.strictEqual(CORE.downBleedoutLabel(0), 'BLEEDING OUT — 0.0s');
  assert.strictEqual(CORE.downBleedoutLabel(-2), 'BLEEDING OUT — 0.0s');

  // 12) Multi-kill bonus scaling
  assert.strictEqual(CORE.multikillBonus(60, 1), 0);
  assert.strictEqual(CORE.multikillBonus(60, 2), 60);
  assert.strictEqual(CORE.multikillBonus(60, 3), 120);
  assert.strictEqual(CORE.multikillBonus(60, 4), 180);

  // 13) Wave countdown label and wave banners
  assert.strictEqual(CORE.waveCountdownLabel(0, 3.2), 'COMBAT IN 4');
  assert.strictEqual(CORE.waveCountdownLabel(3, 2.1), 'NEXT WAVE IN 3');

  const bReady = CORE.waveBannerLabels(0, false, 15);
  assert.strictEqual(bReady.big, 'GET READY');
  assert.strictEqual(bReady.sub, '');

  const bClear = CORE.waveBannerLabels(5, true, 15);
  assert.strictEqual(bClear.big, 'WAVE 5 CLEARED');
  assert.strictEqual(bClear.sub, '');

  const bMid = CORE.waveBannerLabels(5, false, 15);
  assert.strictEqual(bMid.big, 'WAVE 5');
  assert.strictEqual(bMid.sub, 'HOSTILES INBOUND');

  const bFinal = CORE.waveBannerLabels(15, false, 15);
  assert.strictEqual(bFinal.big, 'WAVE 15');
  assert.strictEqual(bFinal.sub, 'FINAL WAVE');
});


test('tactical stance spread, blast camera shake, weapon headshots, and enemy accuracy balance rules (v119 balance tuning)', () => {
  // 1. Constants verification
  assert.strictEqual(CORE.STANCE_SPREAD_CROUCH, 0.80);
  assert.strictEqual(CORE.STANCE_SPREAD_SLIDE, 1.25);
  assert.strictEqual(CORE.STANCE_SPREAD_AIRBORNE_PENALTY, 0.80);
  assert.strictEqual(CORE.EXPLOSION_KICK_MAX_DIST, 20.0);
  assert.strictEqual(CORE.EXPLOSION_POST_KICK_MAX, 0.80);
  assert.strictEqual(CORE.EXPLOSION_SHOT_KICK_MAX, 1.4);
  assert.strictEqual(CORE.EXPLOSION_SHOT_KICK_CAP, 2.0);
  assert.strictEqual(CORE.HEADSHOT_MUL_SR, 2.4);
  assert.strictEqual(CORE.HEADSHOT_MUL_BR, 2.0);
  assert.strictEqual(CORE.HEADSHOT_MUL_AR, 1.8);
  assert.strictEqual(CORE.HEADSHOT_MUL_SMG, 1.5);
  assert.strictEqual(CORE.ENEMY_ACCURACY_FALLOFF_DIST, 16.0);
  assert.strictEqual(CORE.ENEMY_ACCURACY_MIN_FACTOR, 0.55);

  // 2. stanceSpreadMultiplier
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, false), 1.0);  // standing
  assert.strictEqual(CORE.stanceSpreadMultiplier(true, false), 0.80);  // crouched
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, true), 1.25);  // sliding
  assert.strictEqual(CORE.stanceSpreadMultiplier(true, true), 1.25);   // sliding takes priority over crouch

  // 3. effectiveSpread with stance
  const baseSpread = 0.02;
  const stillSpread = CORE.effectiveSpread(baseSpread, 0, 0, false);
  assert.strictEqual(stillSpread, 0.02);

  const crouchSpread = CORE.effectiveSpread(baseSpread, 0, 0, false, CORE.stanceSpreadMultiplier(true, false));
  assert.ok(Math.abs(crouchSpread - 0.016) < 1e-6);
  assert.ok(crouchSpread < stillSpread, 'crouching must tighten spread');

  const slideSpread = CORE.effectiveSpread(baseSpread, 0, 0, false, CORE.stanceSpreadMultiplier(false, true));
  assert.ok(Math.abs(slideSpread - 0.025) < 1e-6);
  assert.ok(slideSpread > stillSpread, 'sliding must widen spread');

  // Airborne penalty with stance
  const airCrouchSpread = CORE.effectiveSpread(baseSpread, 0, 0, true, 0.80);
  assert.ok(Math.abs(airCrouchSpread - (baseSpread * 1.80 * 0.80)) < 1e-6);

  // 4. Explosion kick & intensity
  assert.strictEqual(CORE.explosionKickIntensity(0, 20), 1.0);       // point blank
  assert.strictEqual(CORE.explosionKickIntensity(10, 20), 0.5);      // halfway
  assert.strictEqual(CORE.explosionKickIntensity(20, 20), 0);        // at max dist
  assert.strictEqual(CORE.explosionKickIntensity(35, 20), 0);        // beyond max dist
  assert.strictEqual(CORE.explosionKickIntensity(-5, 20), 1.0);      // negative clamped
  assert.strictEqual(CORE.explosionKickIntensity(null, 20), 0);      // invalid clamped

  // Explosion post kick
  assert.strictEqual(CORE.explosionPostKick(0, 20, 0.80), 0.80);
  assert.strictEqual(CORE.explosionPostKick(10, 20, 0.80), 0.40);
  assert.strictEqual(CORE.explosionPostKick(25, 20, 0.80), 0);

  // Explosion shot kick
  assert.strictEqual(CORE.explosionShotKick(0, 20, 1.4), 1.4);
  assert.strictEqual(CORE.explosionShotKick(10, 20, 1.4), 0.7);
  assert.strictEqual(CORE.explosionShotKick(30, 20, 1.4), 0);

  // applyExplosionShotKick
  assert.strictEqual(CORE.applyExplosionShotKick(0.5, 0.7, 2.0), 1.2);
  assert.strictEqual(CORE.applyExplosionShotKick(1.5, 1.0, 2.0), 2.0); // capped at 2.0
  assert.strictEqual(CORE.applyExplosionShotKick(0, 0, 2.0), 0);

  // 5. weaponHeadshotMultiplier
  assert.strictEqual(CORE.weaponHeadshotMultiplier('SR'), 2.4);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('sr'), 2.4);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('BR'), 2.0);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('br'), 2.0);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('AR'), 1.8);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('ar'), 1.8);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('SMG'), 1.5);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('smg'), 1.5);
  assert.strictEqual(CORE.weaponHeadshotMultiplier('custom', 1.9), 1.9); // fallback to default
  assert.strictEqual(CORE.weaponHeadshotMultiplier(null), 1.8);

  // 6. enemyDistanceAccuracy
  const baseAcc = 0.60;
  // Inside nominal distance (<=16m): full base accuracy
  assert.strictEqual(CORE.enemyDistanceAccuracy(baseAcc, 5, 16, 44, 0.55), 0.60);
  assert.strictEqual(CORE.enemyDistanceAccuracy(baseAcc, 16, 16, 44, 0.55), 0.60);
  // At maximum range (44m): 55% of base accuracy
  assert.strictEqual(CORE.enemyDistanceAccuracy(baseAcc, 44, 16, 44, 0.55), 0.60 * 0.55);
  // Beyond maximum range: clamped to 55% of base accuracy
  assert.strictEqual(CORE.enemyDistanceAccuracy(baseAcc, 60, 16, 44, 0.55), 0.60 * 0.55);
  // Midpoint between 16m and 44m (30m): halfway between 1.0 and 0.55 = 0.775 factor
  const midAcc = CORE.enemyDistanceAccuracy(baseAcc, 30, 16, 44, 0.55);
  assert.ok(Math.abs(midAcc - (0.60 * 0.775)) < 1e-5);
});


test('tactical combat balance, target evasion, backstab execution, and weapon falloff rules (v124 balance tuning)', () => {
  // 1. Weapon-class ballistic falloff constants & params
  assert.strictEqual(CORE.FALLOFF_SMG_KNEE, 0.45);
  assert.strictEqual(CORE.FALLOFF_SMG_MIN_MUL, 0.45);
  assert.strictEqual(CORE.FALLOFF_AR_KNEE, 0.58);
  assert.strictEqual(CORE.FALLOFF_AR_MIN_MUL, 0.65);
  assert.strictEqual(CORE.FALLOFF_BR_KNEE, 0.72);
  assert.strictEqual(CORE.FALLOFF_BR_MIN_MUL, 0.78);
  assert.strictEqual(CORE.FALLOFF_SR_KNEE, 0.85);
  assert.strictEqual(CORE.FALLOFF_SR_MIN_MUL, 0.90);

  const smgParams = CORE.weaponFalloffParams('SMG');
  assert.strictEqual(smgParams.kneeFrac, 0.45);
  assert.strictEqual(smgParams.minMul, 0.45);

  const arParams = CORE.weaponFalloffParams('AR');
  assert.strictEqual(arParams.kneeFrac, 0.58);
  assert.strictEqual(arParams.minMul, 0.65);

  const brParams = CORE.weaponFalloffParams('BR');
  assert.strictEqual(brParams.kneeFrac, 0.72);
  assert.strictEqual(brParams.minMul, 0.78);

  const srParams = CORE.weaponFalloffParams('SR');
  assert.strictEqual(srParams.kneeFrac, 0.85);
  assert.strictEqual(srParams.minMul, 0.90);

  const defParams = CORE.weaponFalloffParams('UNKNOWN');
  assert.strictEqual(defParams.kneeFrac, 0.6);
  assert.strictEqual(defParams.minMul, 0.65);

  // Weapon distance falloff and player bullet damage
  assert.strictEqual(CORE.weaponDistanceFalloff('SMG', 10, 80), 1.0);
  assert.strictEqual(CORE.weaponDistanceFalloff('SMG', 80, 80), 0.45);
  assert.strictEqual(CORE.weaponDistanceFalloff('SR', 100, 260), 1.0);
  assert.strictEqual(CORE.weaponDistanceFalloff('SR', 260, 260), 0.90);

  const smgDmgPointBlank = CORE.playerBulletDamage(18, false, 1.5, 10, 80, 1.0, 'SMG');
  assert.strictEqual(smgDmgPointBlank, 18);
  const smgDmgMaxRange = CORE.playerBulletDamage(18, false, 1.5, 80, 80, 1.0, 'SMG');
  assert.ok(Math.abs(smgDmgMaxRange - (18 * 0.45)) < 1e-4);

  // 2. Tactical melee backstab execution & kinetic momentum
  assert.strictEqual(CORE.MELEE_BACKSTAB_MUL, 2.4);
  assert.strictEqual(CORE.MELEE_SLIDE_MOMENTUM_MUL, 1.30);
  assert.strictEqual(CORE.MELEE_SPRINT_MOMENTUM_MUL, 1.15);
  assert.strictEqual(CORE.MELEE_BACKSTAB_COS_THRESHOLD, 0.50);

  // Behind enemy facing +Z (yaw = 0 -> enFwd = (0, 1)), player at (0, -1) attacking toward +Z (dir = (0, 1))
  const bsValid = CORE.isMeleeBackstab(0, 1, 0, 0, -1, 0, 0);
  assert.strictEqual(bsValid, true);

  // In front of enemy facing +Z, player at (0, 1) attacking toward -Z (dir = (0, -1)) -> frontal hit, not backstab
  const bsFront = CORE.isMeleeBackstab(0, -1, 0, 0, 1, 0, 0);
  assert.strictEqual(bsFront, false);

  // Flanking enemy from side at 90 deg -> flank hit, not backstab
  const bsFlank = CORE.isMeleeBackstab(1, 0, 0, -1, 0, 0, 0);
  assert.strictEqual(bsFlank, false);

  // Player behind enemy but looking away -> whiff / looking wrong way
  const bsLookingAway = CORE.isMeleeBackstab(0, -1, 0, 0, -1, 0, 0);
  assert.strictEqual(bsLookingAway, false);

  // Invalid parameters
  assert.strictEqual(CORE.isMeleeBackstab(NaN, 0, 0, 0, 0, 0, 0), false);

  // Melee damage scaling
  assert.strictEqual(CORE.playerMeleeDamage(150, true, false, false), 150 * 2.4); // 360
  assert.strictEqual(CORE.playerMeleeDamage(150, false, true, false), 150 * 1.30); // 195
  assert.strictEqual(CORE.playerMeleeDamage(150, false, false, true), 150 * 1.15); // 172.5
  assert.strictEqual(CORE.playerMeleeDamage(150, false, false, false), 150);

  // 3. Target movement & stance evasion multipliers on enemy accuracy
  assert.strictEqual(CORE.ENEMY_EVASION_SPRINT_MUL, 0.82);
  assert.strictEqual(CORE.ENEMY_EVASION_TAC_SPRINT_MUL, 0.70);
  assert.strictEqual(CORE.ENEMY_EVASION_SLIDE_MUL, 0.75);
  assert.strictEqual(CORE.ENEMY_EVASION_CROUCH_MUL, 0.85);
  assert.strictEqual(CORE.ENEMY_EVASION_AIRBORNE_MUL, 0.80);

  assert.strictEqual(CORE.enemyTargetEvasionMultiplier(false, false, true, false, false), 0.75); // slide
  assert.strictEqual(CORE.enemyTargetEvasionMultiplier(true, true, false, false, false), 0.70); // tac sprint
  assert.strictEqual(CORE.enemyTargetEvasionMultiplier(true, false, false, false, false), 0.82); // sprint
  assert.strictEqual(CORE.enemyTargetEvasionMultiplier(false, false, false, false, true), 0.80); // airborne
  assert.strictEqual(CORE.enemyTargetEvasionMultiplier(false, false, false, true, false), 0.85); // crouch
  assert.strictEqual(CORE.enemyTargetEvasionMultiplier(false, false, false, false, false), 1.0); // standing

  assert.ok(Math.abs(CORE.enemyEffectiveAccuracy(0.6, 0.75) - 0.45) < 1e-4);
  assert.strictEqual(CORE.enemyEffectiveAccuracy(0.5, 1.0), 0.5);
  assert.strictEqual(CORE.enemyEffectiveAccuracy(0, 0.8), 0);
  assert.strictEqual(CORE.enemyEffectiveAccuracy(1.0, 1.2), 1.0); // clamped to 1.0
});


// ============================================================================
// Phase 127 — Visual polish (v127 visual polish)
// ============================================================================
test('v127 visual polish: sentry gun muzzle flash VFX, barrel light dynamics, through-cover penetration impacts, and melee surface strike visual polish', () => {
  // 1. Sentry muzzle position kinematics and shoot direction
  assert.strictEqual(CORE.SENTRY_MUZZLE_FORWARD_OFFSET, 0.85);
  assert.strictEqual(CORE.SENTRY_MUZZLE_HEIGHT_OFFSET, 0.60);
  assert.strictEqual(CORE.SENTRY_MUZZLE_LIGHT_COLOR, 0xffaa44);
  assert.strictEqual(CORE.SENTRY_MUZZLE_LIGHT_INTENSITY, 2.8);
  assert.strictEqual(CORE.SENTRY_MUZZLE_LIGHT_DIST, 8.0);
  assert.strictEqual(CORE.SENTRY_MUZZLE_LIGHT_DUR, 0.06);

  const mPos = CORE.sentryMuzzlePosition(10, 0, 20, 0); // facing north (yaw=0, dirX=0, dirZ=-1)
  assert.strictEqual(Math.abs(mPos.x - 10) < 1e-5, true);
  assert.strictEqual(Math.abs(mPos.y - 0.60) < 1e-5, true);
  assert.strictEqual(Math.abs(mPos.z - (20 - 0.85)) < 1e-5, true);

  const mPosEast = CORE.sentryMuzzlePosition(0, 0, 0, -Math.PI / 2); // facing east (yaw=-pi/2, dirX=1, dirZ=0)
  assert.strictEqual(Math.abs(mPosEast.x - 0.85) < 1e-5, true);
  assert.strictEqual(Math.abs(mPosEast.y - 0.60) < 1e-5, true);
  assert.strictEqual(Math.abs(mPosEast.z - 0) < 1e-5, true);

  // Reusable output object check
  const reusableMuzzle = { x: 0, y: 0, z: 0 };
  const resM = CORE.sentryMuzzlePosition(5, 1, 5, 0, 0.85, 0.60, reusableMuzzle);
  assert.strictEqual(resM, reusableMuzzle);

  // Shoot direction calculation
  const dirOut = { x: 0, y: 0, z: 0 };
  const dirRes = CORE.sentryShootDirection(0, 0, 0, 10, 0, 0, dirOut);
  assert.strictEqual(dirRes, dirOut);
  assert.strictEqual(Math.abs(dirOut.x - 1.0) < 1e-5, true);
  assert.strictEqual(Math.abs(dirOut.y - 0.0) < 1e-5, true);
  assert.strictEqual(Math.abs(dirOut.z - 0.0) < 1e-5, true);

  // Sentry light parameters
  const lightParams = CORE.sentryMuzzleLightParams();
  assert.strictEqual(lightParams.color, 0xffaa44);
  assert.strictEqual(lightParams.intensity, 2.8);
  assert.strictEqual(lightParams.distance, 8.0);
  assert.strictEqual(lightParams.duration, 0.06);

  // 2. Through-cover penetration visual impact gating
  assert.strictEqual(CORE.shouldSpawnPenetrationCoverVfx(0.75, 4.0, 10.0), true);
  assert.strictEqual(CORE.shouldSpawnPenetrationCoverVfx(0.50, 2.5, 6.0), true);
  // Full damage (penMul === 1, no penetration happened)
  assert.strictEqual(CORE.shouldSpawnPenetrationCoverVfx(1.0, 4.0, 10.0), false);
  // Blocked shot (penMul === 0)
  assert.strictEqual(CORE.shouldSpawnPenetrationCoverVfx(0, 4.0, 10.0), false);
  // Enemy was in front of cover (world hit distance >= enemy hit distance)
  assert.strictEqual(CORE.shouldSpawnPenetrationCoverVfx(0.75, 12.0, 10.0), false);
  // Invalid inputs
  assert.strictEqual(CORE.shouldSpawnPenetrationCoverVfx(null, 4.0, 10.0), false);
  assert.strictEqual(CORE.shouldSpawnPenetrationCoverVfx(0.75, null, 10.0), false);

  // 3. Melee world surface strike gating
  // When no enemy in cone (enemyTargetIdx < 0) and world surface within reach
  assert.strictEqual(CORE.canMeleeStrikeWorld(-1, 1.5, 2.2), true);
  assert.strictEqual(CORE.canMeleeStrikeWorld(-1, 2.2, 2.2), true);
  // Out of reach
  assert.strictEqual(CORE.canMeleeStrikeWorld(-1, 2.5, 2.2), false);
  // Enemy was hit (idx >= 0, strikes flesh instead of world)
  assert.strictEqual(CORE.canMeleeStrikeWorld(0, 1.5, 2.2), false);
  assert.strictEqual(CORE.canMeleeStrikeWorld(2, 1.0, 2.2), false);
  // Invalid distances
  assert.strictEqual(CORE.canMeleeStrikeWorld(-1, 0, 2.2), false);
  assert.strictEqual(CORE.canMeleeStrikeWorld(-1, -1, 2.2), false);
  assert.strictEqual(CORE.canMeleeStrikeWorld(-1, null, 2.2), false);
});


// ============================================================================
// Phase 129 — Balance tuning (v129 tactical combat balance)
// ============================================================================
test('v129 balance tuning: damage-type armor mitigation, fall-damage bypass, and weapon handling agility rules', () => {
  // 1. Damage-type armor absorption ratios
  assert.strictEqual(CORE.ARMOR_ABSORB_RATIO_BULLET, 0.65);
  assert.strictEqual(CORE.ARMOR_ABSORB_RATIO_BLAST, 0.75);
  assert.strictEqual(CORE.ARMOR_ABSORB_RATIO_MELEE, 0.50);
  assert.strictEqual(CORE.ARMOR_ABSORB_RATIO_FALL, 0.00);

  assert.strictEqual(CORE.armorAbsorbRatioForType('bullet'), 0.65);
  assert.strictEqual(CORE.armorAbsorbRatioForType('blast'), 0.75);
  assert.strictEqual(CORE.armorAbsorbRatioForType('explosion'), 0.75);
  assert.strictEqual(CORE.armorAbsorbRatioForType('melee'), 0.50);
  assert.strictEqual(CORE.armorAbsorbRatioForType('fall'), 0.00);
  assert.strictEqual(CORE.armorAbsorbRatioForType('unknown'), 0.65);
  assert.strictEqual(CORE.armorAbsorbRatioForType(null), 0.65);

  // 2. resolveArmorDamage with damageType and absorbedDamage property
  // Bullet damage (65% absorbed)
  const rBullet = CORE.resolveArmorDamage(20, 50, undefined, 'bullet');
  assert.strictEqual(rBullet.absorbed, 13);
  assert.strictEqual(rBullet.absorbedDamage, 13);
  assert.strictEqual(rBullet.healthDamage, 7);
  assert.strictEqual(rBullet.remainingArmor, 37);

  // Blast damage (75% absorbed by armor/flak)
  const rBlast = CORE.resolveArmorDamage(40, 50, undefined, 'blast');
  assert.strictEqual(rBlast.absorbed, 30);
  assert.strictEqual(rBlast.absorbedDamage, 30);
  assert.strictEqual(rBlast.healthDamage, 10);
  assert.strictEqual(rBlast.remainingArmor, 20);

  // Melee damage (50% absorbed, blunt kinetic trauma slips through)
  const rMelee = CORE.resolveArmorDamage(20, 50, undefined, 'melee');
  assert.strictEqual(rMelee.absorbed, 10);
  assert.strictEqual(rMelee.absorbedDamage, 10);
  assert.strictEqual(rMelee.healthDamage, 10);
  assert.strictEqual(rMelee.remainingArmor, 40);

  // Fall damage (0% absorbed, blunt landing shock bypasses torso plates)
  const rFall = CORE.resolveArmorDamage(30, 50, undefined, 'fall');
  assert.strictEqual(rFall.absorbed, 0);
  assert.strictEqual(rFall.absorbedDamage, 0);
  assert.strictEqual(rFall.healthDamage, 30);
  assert.strictEqual(rFall.remainingArmor, 50);

  // Explicit absorbRatio override takes precedence over damageType
  const rCustom = CORE.resolveArmorDamage(20, 50, 0.80, 'bullet');
  assert.strictEqual(rCustom.absorbed, 16);
  assert.strictEqual(rCustom.absorbedDamage, 16);
  assert.strictEqual(rCustom.healthDamage, 4);
  assert.strictEqual(rCustom.remainingArmor, 34);

  // 3. Weapon archetype switch speeds
  assert.strictEqual(CORE.WEAPON_SWITCH_SPEED_SMG, 4.6);
  assert.strictEqual(CORE.WEAPON_SWITCH_SPEED_AR, 3.6);
  assert.strictEqual(CORE.WEAPON_SWITCH_SPEED_BR, 3.0);
  assert.strictEqual(CORE.WEAPON_SWITCH_SPEED_SR, 2.4);
  assert.strictEqual(CORE.FAST_HANDS_SWITCH_MUL, 1.35);

  assert.strictEqual(CORE.weaponSwitchSpeed('SMG', false), 4.6);
  assert.ok(Math.abs(CORE.weaponSwitchSpeed('SMG', true) - 4.6 * 1.35) < 1e-4);
  assert.strictEqual(CORE.weaponSwitchSpeed('AR', false), 3.6);
  assert.ok(Math.abs(CORE.weaponSwitchSpeed('AR', true) - 3.6 * 1.35) < 1e-4);
  assert.strictEqual(CORE.weaponSwitchSpeed('BR', false), 3.0);
  assert.ok(Math.abs(CORE.weaponSwitchSpeed('BR', true) - 3.0 * 1.35) < 1e-4);
  assert.strictEqual(CORE.weaponSwitchSpeed('SR', false), 2.4);
  assert.ok(Math.abs(CORE.weaponSwitchSpeed('SR', true) - 2.4 * 1.35) < 1e-4);
  assert.strictEqual(CORE.weaponSwitchSpeed('other', false), 3.5);

  // 4. Weapon archetype ADS speeds
  assert.strictEqual(CORE.WEAPON_ADS_SPEED_SMG, 1.25);
  assert.strictEqual(CORE.WEAPON_ADS_SPEED_AR, 1.00);
  assert.strictEqual(CORE.WEAPON_ADS_SPEED_BR, 0.88);
  assert.strictEqual(CORE.WEAPON_ADS_SPEED_SR, 0.70);

  assert.strictEqual(CORE.weaponAdsSpeed('SMG'), 1.25);
  assert.strictEqual(CORE.weaponAdsSpeed('AR'), 1.00);
  assert.strictEqual(CORE.weaponAdsSpeed('BR'), 0.88);
  assert.strictEqual(CORE.weaponAdsSpeed('SR'), 0.70);
  assert.strictEqual(CORE.weaponAdsSpeed('AR', 1.6), 1.6);
  assert.strictEqual(CORE.weaponAdsSpeed('other'), 1.00);
});


test('v134 balance tuning: weapon ADS strafe mobility, empty reload duration penalty, bloom recovery, and enemy melee balance rules', () => {
  // 1. Weapon ADS strafe mobility
  assert.strictEqual(CORE.WEAPON_ADS_MOVE_SMG, 1.20);
  assert.strictEqual(CORE.WEAPON_ADS_MOVE_AR, 1.00);
  assert.strictEqual(CORE.WEAPON_ADS_MOVE_BR, 0.88);
  assert.strictEqual(CORE.WEAPON_ADS_MOVE_SR, 0.70);
  assert.strictEqual(CORE.weaponAdsMoveMultiplier('SMG'), 1.20);
  assert.strictEqual(CORE.weaponAdsMoveMultiplier('AR'), 1.00);
  assert.strictEqual(CORE.weaponAdsMoveMultiplier('BR'), 0.88);
  assert.strictEqual(CORE.weaponAdsMoveMultiplier('SR'), 0.70);
  assert.strictEqual(CORE.weaponAdsMoveMultiplier('AR', 1.35), 1.35);
  assert.strictEqual(CORE.weaponAdsMoveMultiplier('other'), 1.00);
  assert.strictEqual(CORE.weaponAdsMoveMultiplier(undefined), 1.00);

  // 2. Empty magazine reload duration penalty
  assert.strictEqual(CORE.EMPTY_RELOAD_TIME_MUL, 1.15);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, true) - 2.30) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, false) - 2.00) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0) - 2.00) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.1, 0.6, true) - (2.1 * 0.6 * 1.15)) < 1e-4);

  // 3. Weapon bloom recovery agility
  assert.strictEqual(CORE.BLOOM_RECOVER_SMG, 1.30);
  assert.strictEqual(CORE.BLOOM_RECOVER_AR, 1.00);
  assert.strictEqual(CORE.BLOOM_RECOVER_BR, 0.85);
  assert.strictEqual(CORE.BLOOM_RECOVER_SR, 0.65);
  assert.strictEqual(CORE.weaponBloomRecoveryMultiplier('SMG'), 1.30);
  assert.strictEqual(CORE.weaponBloomRecoveryMultiplier('AR'), 1.00);
  assert.strictEqual(CORE.weaponBloomRecoveryMultiplier('BR'), 0.85);
  assert.strictEqual(CORE.weaponBloomRecoveryMultiplier('SR'), 0.65);
  assert.strictEqual(CORE.weaponBloomRecoveryMultiplier(''), 1.00);
  const smgBloom = CORE.bloomParams(0.02, 0.008, false, 'SMG');
  assert.ok(Math.abs(smgBloom.recover - (0.02 * CORE.BLOOM_RECOVER * 1.30)) < 1e-6);
  const arBloom = CORE.bloomParams(0.014, 0.004, false, 'AR');
  assert.ok(Math.abs(arBloom.recover - (0.014 * CORE.BLOOM_RECOVER * 1.00)) < 1e-6);

  // 4. Enemy archetype melee damage calibration
  assert.strictEqual(CORE.ENEMY_MELEE_TANK_BONUS, 10);
  assert.strictEqual(CORE.ENEMY_MELEE_SHIELD_BONUS, 5);
  assert.strictEqual(CORE.ENEMY_MELEE_SCOUT_PENALTY, -4);
  assert.ok(Math.abs(CORE.enemyMeleeDamage(18, 2, 1, 1, false) - 28.4) < 1e-4);
  assert.ok(Math.abs(CORE.enemyMeleeDamage(18, 3, 1, 1, false) - 23.4) < 1e-4);
  assert.ok(Math.abs(CORE.enemyMeleeDamage(18, 4, 1, 1, false) - 14.4) < 1e-4);
  assert.ok(Math.abs(CORE.enemyMeleeDamage(18, 0, 1, 1, false) - 18.4) < 1e-4);
  assert.ok(Math.abs(CORE.enemyMeleeDamage(18, true, 1, 1, false) - 28.4) < 1e-4);
  assert.ok(Math.abs(CORE.enemyMeleeDamage(18, false, 1, 1, false) - 18.4) < 1e-4);
});


test('v139 tactical combat balance: weapon bloom per-shot accumulation, tactical sprint melee momentum & armor plate action gating', () => {
  // 1. Weapon-archetype bloom per-shot accumulation constants & multiplier
  assert.strictEqual(CORE.BLOOM_PER_SHOT_SMG, 0.75);
  assert.strictEqual(CORE.BLOOM_PER_SHOT_AR, 1.00);
  assert.strictEqual(CORE.BLOOM_PER_SHOT_BR, 1.25);
  assert.strictEqual(CORE.BLOOM_PER_SHOT_SR, 1.60);
  assert.strictEqual(CORE.weaponBloomPerShotMultiplier('SMG'), 0.75);
  assert.strictEqual(CORE.weaponBloomPerShotMultiplier('AR'), 1.00);
  assert.strictEqual(CORE.weaponBloomPerShotMultiplier('BR'), 1.25);
  assert.strictEqual(CORE.weaponBloomPerShotMultiplier('SR'), 1.60);
  assert.strictEqual(CORE.weaponBloomPerShotMultiplier('unknown'), 1.00);
  assert.strictEqual(CORE.weaponBloomPerShotMultiplier(undefined), 1.00);

  // bloomParams evaluates calibrated per-shot bloom accumulation
  const smg = CORE.bloomParams(0.020, 0.008, false, 'SMG');
  assert.ok(Math.abs(smg.perShot - (0.020 * CORE.BLOOM_PER_SHOT * 0.75)) < 1e-6);
  const ar = CORE.bloomParams(0.014, 0.004, false, 'AR');
  assert.ok(Math.abs(ar.perShot - (0.014 * CORE.BLOOM_PER_SHOT * 1.00)) < 1e-6);
  const br = CORE.bloomParams(0.011, 0.003, false, 'BR');
  assert.ok(Math.abs(br.perShot - (0.011 * CORE.BLOOM_PER_SHOT * 1.25)) < 1e-6);
  const sr = CORE.bloomParams(0.055, 0.0006, false, 'SR');
  assert.ok(Math.abs(sr.perShot - (0.055 * CORE.BLOOM_PER_SHOT * 1.60)) < 1e-6);

  // 2. Tactical sprint kinetic melee momentum strike balance
  assert.strictEqual(CORE.MELEE_TAC_SPRINT_MOMENTUM_MUL, 1.28);
  assert.strictEqual(CORE.playerMeleeDamage(150, false, false, false, true), 192);
  assert.strictEqual(CORE.playerMeleeDamage(150, false, false, true, false), 172.5);
  assert.strictEqual(CORE.playerMeleeDamage(150, false, true, false, false), 195);
  assert.strictEqual(CORE.playerMeleeDamage(150, true, false, false, false), 360);
  assert.strictEqual(CORE.playerMeleeDamage(150, false, false, false, false), 150);
  assert.ok(Math.abs(CORE.playerMeleeDamage(100, false, false, false, true) - 128) < 1e-4);
  assert.ok(Math.abs(CORE.playerMeleeDamage(100, false, false, true, false) - 115) < 1e-4);
  // Backwards compatibility: omitting isTacSprint defaults to falsy
  assert.strictEqual(CORE.playerMeleeDamage(150, false, false, true), 172.5);

  // 3. Armor plate action gating & eligibility
  assert.strictEqual(CORE.canPlayerUsePlate(false, false, 2, 20, 50, false), true);
  assert.strictEqual(CORE.canPlayerUsePlate(true, false, 2, 20, 50, false), false);   // dead
  assert.strictEqual(CORE.canPlayerUsePlate(false, true, 2, 20, 50, false), false);   // downed
  assert.strictEqual(CORE.canPlayerUsePlate(false, false, 0, 20, 50, false), false);  // no plates
  assert.strictEqual(CORE.canPlayerUsePlate(false, false, -1, 20, 50, false), false);
  assert.strictEqual(CORE.canPlayerUsePlate(false, false, 2, 50, 50, false), false);  // armor full
  assert.strictEqual(CORE.canPlayerUsePlate(false, false, 2, 55, 50, false), false);
  assert.strictEqual(CORE.canPlayerUsePlate(false, false, 2, 20, 50, true), false);   // inserting
});


test('v140 performance optimization: aim assist range culling & cosine cone gating, and hit arc HUD change-detection rules', () => {
  // 1. Aim assist spatial distance-squared culling
  assert.strictEqual(CORE.AIM_ASSIST_MAX_DIST, 48.0);
  const assistDistSq = CORE.AIM_ASSIST_MAX_DIST * CORE.AIM_ASSIST_MAX_DIST;
  assert.strictEqual(CORE.isTargetInAimAssistRange(20, 20, assistDistSq), true);
  assert.strictEqual(CORE.isTargetInAimAssistRange(35, 35, assistDistSq), false);
  assert.strictEqual(CORE.isTargetInAimAssistRange(48, 0), true);
  assert.strictEqual(CORE.isTargetInAimAssistRange(49, 0), false);
  assert.strictEqual(CORE.isTargetInAimAssistRange(NaN, 0), false);
  assert.strictEqual(CORE.isTargetInAimAssistRange(0, NaN), false);

  // 2. Aim assist cosine threshold and candidate selection
  const minCosStandard = CORE.aimAssistMinCos(0.14, false, 1.6);
  assert.ok(Math.abs(minCosStandard - Math.cos(0.14)) < 1e-6);
  const minCosSteady = CORE.aimAssistMinCos(0.14, true, 1.6);
  assert.ok(Math.abs(minCosSteady - Math.cos(0.224)) < 1e-6);
  assert.strictEqual(CORE.isAimAssistCandidateCloser(0.998, 0.995), true);
  assert.strictEqual(CORE.isAimAssistCandidateCloser(0.990, 0.995), false);
  assert.strictEqual(CORE.isAimAssistCandidateCloser(NaN, 0.995), false);

  // 3. Aim assist nudge projection skip check
  const baseDir = { x: 0, y: 0, z: -1 };
  const nudgedDir = { x: 0.05, y: 0, z: -0.99 };
  assert.strictEqual(CORE.hasAimAssistNudge(nudgedDir, baseDir), true);
  assert.strictEqual(CORE.hasAimAssistNudge(baseDir, baseDir), false);
  assert.strictEqual(CORE.hasAimAssistNudge(null, baseDir), false);
  assert.strictEqual(CORE.hasAimAssistNudge(nudgedDir, null), false);

  // 4. Hit arc active-state and opacity change detection
  assert.strictEqual(CORE.hasActiveHitArcs(0), false);
  assert.strictEqual(CORE.hasActiveHitArcs(3), true);
  assert.strictEqual(CORE.hasActiveHitArcs(-1), false);
  assert.strictEqual(CORE.hasActiveHitArcs(NaN), false);

  assert.strictEqual(CORE.hitArcOpacityChanged(undefined, 0.9), true);
  assert.strictEqual(CORE.hitArcOpacityChanged(null, 0.9), true);
  assert.strictEqual(CORE.hitArcOpacityChanged(0.9, 0.89, 0.015), false);
  assert.strictEqual(CORE.hitArcOpacityChanged(0.9, 0.85, 0.015), true);
  assert.strictEqual(CORE.hitArcOpacityChanged(0.04, 0.0, 0.015), true);
  assert.strictEqual(CORE.hitArcOpacityChanged(0.0, 0.0, 0.015), false);

  const arcState = { lastOp: null };
  CORE.syncHitArcOpacity(arcState, 0.85);
  assert.strictEqual(arcState.lastOp, 0.85);
  assert.strictEqual(CORE.hitArcOpacityChanged(arcState.lastOp, 0.85), false);
});


test('v144 tactical combat balance: weapon recoil decay agility, empty weapon swap boost, and tactical sprint slide momentum', () => {
  // 1. Weapon archetype recoil decay rates and stance stabilization
  assert.strictEqual(CORE.RECOIL_DECAY_SMG, 0.006);
  assert.strictEqual(CORE.RECOIL_DECAY_AR, 0.02);
  assert.strictEqual(CORE.RECOIL_DECAY_BR, 0.05);
  assert.strictEqual(CORE.RECOIL_DECAY_SR, 0.10);
  assert.strictEqual(CORE.RECOIL_DECAY_CROUCH_MUL, 0.65);
  assert.strictEqual(CORE.RECOIL_DECAY_SLIDE_MUL, 0.85);

  assert.strictEqual(CORE.weaponRecoilDecayRate('SMG', false, false), 0.006);
  assert.strictEqual(CORE.weaponRecoilDecayRate('AR', false, false), 0.02);
  assert.strictEqual(CORE.weaponRecoilDecayRate('BR', false, false), 0.05);
  assert.strictEqual(CORE.weaponRecoilDecayRate('SR', false, false), 0.10);
  assert.strictEqual(CORE.weaponRecoilDecayRate('', false, false), 0.02);

  // Stance stabilization: crouching and sliding reduce rate base (faster exponential decay)
  assert.ok(Math.abs(CORE.weaponRecoilDecayRate('AR', true, false) - (0.02 * 0.65)) < 1e-6);
  assert.ok(Math.abs(CORE.weaponRecoilDecayRate('SMG', true, false) - (0.006 * 0.65)) < 1e-6);
  assert.ok(Math.abs(CORE.weaponRecoilDecayRate('BR', false, true) - (0.05 * 0.85)) < 1e-6);

  // 2. Empty magazine emergency weapon swap boost
  assert.strictEqual(CORE.EMPTY_SWAP_SPEED_MUL, 1.25);
  const baseSmgSwitch = CORE.weaponSwitchSpeed('SMG', false, false);
  const emptySmgSwitch = CORE.weaponSwitchSpeed('SMG', false, true);
  assert.ok(Math.abs(emptySmgSwitch - baseSmgSwitch * 1.25) < 1e-6);

  const fastEmptyArSwitch = CORE.weaponSwitchSpeed('AR', true, true);
  const fastArSwitch = CORE.weaponSwitchSpeed('AR', true, false);
  assert.ok(Math.abs(fastEmptyArSwitch - fastArSwitch * 1.25) < 1e-6);

  // 3. Tactical sprint slide kinetic momentum
  const normalSprintBase = CORE.slideBaseSprintSpeed(5.4, 1.65, false);
  assert.ok(Math.abs(normalSprintBase - (5.4 * 1.65)) < 1e-6);
  const tacSprintBase = CORE.slideBaseSprintSpeed(5.4, 1.65, true);
  assert.ok(Math.abs(tacSprintBase - (5.4 * 1.65 * CORE.TAC_SPRINT_SPEED_MUL)) < 1e-6);
});


test('v149 combat balance: weapon sprint-to-fire agility, sprint stance spread, and armor plate action gating rules', () => {
  // 1. Weapon sprint-to-fire agility constants and transition delay
  assert.strictEqual(CORE.WEAPON_STF_SMG, 0.12);
  assert.strictEqual(CORE.WEAPON_STF_AR, 0.18);
  assert.strictEqual(CORE.WEAPON_STF_BR, 0.24);
  assert.strictEqual(CORE.WEAPON_STF_SR, 0.32);
  assert.strictEqual(CORE.TAC_SPRINT_STF_MUL, 1.45);
  assert.strictEqual(CORE.FAST_HANDS_STF_MUL, 0.80);

  assert.strictEqual(CORE.weaponSprintToFireTime('SMG', false, false), 0.12);
  assert.ok(Math.abs(CORE.weaponSprintToFireTime('SMG', true, false) - (0.12 * 1.45)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponSprintToFireTime('SMG', false, true) - (0.12 * 0.80)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponSprintToFireTime('SMG', true, true) - (0.12 * 1.45 * 0.80)) < 1e-4);
  assert.strictEqual(CORE.weaponSprintToFireTime('AR', false, false), 0.18);
  assert.strictEqual(CORE.weaponSprintToFireTime('BR', false, false), 0.24);
  assert.strictEqual(CORE.weaponSprintToFireTime('SR', false, false), 0.32);
  assert.strictEqual(CORE.weaponSprintToFireTime('', false, false), 0.18);
  assert.strictEqual(CORE.weaponSprintToFireTime(undefined, false, false), 0.18);

  // 2. Stance spread multiplier sprint & tactical sprint penalties
  assert.strictEqual(CORE.STANCE_SPREAD_SPRINT, 1.35);
  assert.strictEqual(CORE.STANCE_SPREAD_TAC_SPRINT, 1.60);
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, false, false, false), 1.0);
  assert.strictEqual(CORE.stanceSpreadMultiplier(true, false, false, false), 0.80);
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, true, false, false), 1.25);
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, false, true, false), 1.35);
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, false, true, true), 1.60);
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, false, false, true), 1.60);
  assert.strictEqual(CORE.stanceSpreadMultiplier(true, false, true, false), 1.35);
  assert.strictEqual(CORE.stanceSpreadMultiplier(false, true, true, false), 1.25);

  // 3. Armor plate insertion action gating and deliberate mobility
  assert.strictEqual(CORE.PLATE_MOVE_SPEED_MUL, 0.78);
  assert.strictEqual(CORE.canPlayerFire(false, false, false, 30, true), false);
  assert.strictEqual(CORE.canPlayerFire(false, false, false, 30, false), true);
  assert.strictEqual(CORE.canPlayerFire(false, false, false, 30), true);
  assert.strictEqual(CORE.canPlayerReload(false, false, 10, 30, 90, true), false);
  assert.strictEqual(CORE.canPlayerReload(false, false, 10, 30, 90, false), true);
  assert.strictEqual(CORE.canPlayerReload(false, false, 10, 30, 90), true);

  const baseSpeed = 5.4;
  const normalMove = CORE.playerMoveSpeed(baseSpeed, 1, false, false, false, false, false, false, 1.65, 0.55, 1, false);
  const platingMove = CORE.playerMoveSpeed(baseSpeed, 1, false, false, false, false, false, false, 1.65, 0.55, 1, true);
  assert.strictEqual(normalMove, 5.4);
  assert.ok(Math.abs(platingMove - (5.4 * 0.78)) < 1e-4);
});


test('v154 combat balance: weapon shot kick impulses, stance ADS agility, and enemy ranged damage scaling rules', () => {
  // 1. Weapon shot kick impulse constants & function with suppressor dampening
  assert.strictEqual(CORE.WEAPON_SHOT_KICK_SMG, 0.35);
  assert.strictEqual(CORE.WEAPON_SHOT_KICK_AR, 0.50);
  assert.strictEqual(CORE.WEAPON_SHOT_KICK_BR, 0.70);
  assert.strictEqual(CORE.WEAPON_SHOT_KICK_SR, 1.10);
  assert.strictEqual(CORE.SUPPRESSOR_KICK_MUL, 0.85);

  assert.strictEqual(CORE.weaponShotKickImpulse('SMG', false), 0.35);
  assert.strictEqual(CORE.weaponShotKickImpulse('AR', false), 0.50);
  assert.strictEqual(CORE.weaponShotKickImpulse('BR', false), 0.70);
  assert.strictEqual(CORE.weaponShotKickImpulse('SR', false), 1.10);
  assert.strictEqual(CORE.weaponShotKickImpulse('', false), 0.50);
  assert.strictEqual(CORE.weaponShotKickImpulse(undefined, false), 0.50);

  assert.ok(Math.abs(CORE.weaponShotKickImpulse('SMG', true) - (0.35 * 0.85)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponShotKickImpulse('AR', true) - (0.50 * 0.85)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponShotKickImpulse('BR', true) - (0.70 * 0.85)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponShotKickImpulse('SR', true) - (1.10 * 0.85)) < 1e-4);

  // 2. Stance ADS transition agility multiplier rules
  assert.strictEqual(CORE.STANCE_ADS_CROUCH_MUL, 1.15);
  assert.strictEqual(CORE.STANCE_ADS_SLIDE_MUL, 0.80);

  assert.strictEqual(CORE.stanceAdsSpeedMultiplier(false, false), 1.0);
  assert.strictEqual(CORE.stanceAdsSpeedMultiplier(true, false), 1.15);
  assert.strictEqual(CORE.stanceAdsSpeedMultiplier(false, true), 0.80);
  assert.strictEqual(CORE.stanceAdsSpeedMultiplier(true, true), 0.80); // sliding takes precedence over crouch
  assert.strictEqual(CORE.stanceAdsSpeedMultiplier(), 1.0);

  assert.strictEqual(CORE.weaponAdsSpeed('SMG'), CORE.WEAPON_ADS_SPEED_SMG);
  assert.ok(Math.abs(CORE.weaponAdsSpeed('SMG', undefined, 1.15) - (CORE.WEAPON_ADS_SPEED_SMG * 1.15)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponAdsSpeed('SMG', undefined, 0.80) - (CORE.WEAPON_ADS_SPEED_SMG * 0.80)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponAdsSpeed('AR', undefined, 1.15) - (CORE.WEAPON_ADS_SPEED_AR * 1.15)) < 1e-4);
  assert.ok(Math.abs(CORE.weaponAdsSpeed('AR', 1.5, 1.15) - (1.5 * 1.15)) < 1e-4);

  // 3. Enemy archetype ranged weapon ballistic scaling rules
  assert.strictEqual(CORE.ENEMY_RANGED_TANK_BONUS, 3);
  assert.strictEqual(CORE.ENEMY_RANGED_SHIELD_PENALTY, -2);

  // Default / Rifleman: base 8 + wave 1 * 0.35 = 8.35
  const baseDmg = 8, wave = 1, diff = 1.0, isElite = false;
  const dmgDefault = CORE.enemyRangedDamage(baseDmg, wave, diff, isElite);
  assert.ok(Math.abs(dmgDefault - 8.35) < 1e-4);

  // Tank (kind 2 or 'tank'): (8 + 3 + 1 * 0.35) = 11.35
  const dmgTankNum = CORE.enemyRangedDamage(baseDmg, wave, diff, isElite, 2);
  const dmgTankStr = CORE.enemyRangedDamage(baseDmg, wave, diff, isElite, 'tank');
  assert.ok(Math.abs(dmgTankNum - 11.35) < 1e-4);
  assert.ok(Math.abs(dmgTankStr - 11.35) < 1e-4);

  // Shielded (kind 3 or 'shielded'): (8 - 2 + 1 * 0.35) = 6.35
  const dmgShieldNum = CORE.enemyRangedDamage(baseDmg, wave, diff, isElite, 3);
  const dmgShieldStr = CORE.enemyRangedDamage(baseDmg, wave, diff, isElite, 'shielded');
  assert.ok(Math.abs(dmgShieldNum - 6.35) < 1e-4);
  assert.ok(Math.abs(dmgShieldStr - 6.35) < 1e-4);

  // Elite multiplier still applies on top
  const dmgTankElite = CORE.enemyRangedDamage(baseDmg, wave, diff, true, 2);
  assert.ok(Math.abs(dmgTankElite - (11.35 * CORE.ELITE.dmgMul)) < 1e-4);
});


test('v159 combat balance: weapon empty reload caliber scaling, enemy scout archetype combat tuning, and fast hands plate insertion agility rules', () => {
  // 1. Weapon empty reload caliber multipliers
  assert.strictEqual(CORE.EMPTY_RELOAD_TIME_SMG, 1.10);
  assert.strictEqual(CORE.EMPTY_RELOAD_TIME_AR, 1.15);
  assert.strictEqual(CORE.EMPTY_RELOAD_TIME_BR, 1.22);
  assert.strictEqual(CORE.EMPTY_RELOAD_TIME_SR, 1.30);

  assert.strictEqual(CORE.weaponEmptyReloadMultiplier('SMG'), 1.10);
  assert.strictEqual(CORE.weaponEmptyReloadMultiplier('AR'), 1.15);
  assert.strictEqual(CORE.weaponEmptyReloadMultiplier('BR'), 1.22);
  assert.strictEqual(CORE.weaponEmptyReloadMultiplier('SR'), 1.30);
  assert.strictEqual(CORE.weaponEmptyReloadMultiplier(''), 1.15);
  assert.strictEqual(CORE.weaponEmptyReloadMultiplier(undefined), 1.15);
  assert.strictEqual(CORE.weaponEmptyReloadMultiplier(null), 1.15);

  // effectiveReloadDuration with caliber scaling
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, true, 'SMG') - 2.20) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, true, 'AR') - 2.30) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, true, 'BR') - 2.44) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, true, 'SR') - 2.60) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, false, 'SR') - 2.00) < 1e-4);
  assert.ok(Math.abs(CORE.effectiveReloadDuration(2.0, 1.0, true) - 2.30) < 1e-4);

  // 2. Enemy scout archetype combat tuning
  assert.strictEqual(CORE.ENEMY_RANGED_SCOUT_PENALTY, -1);
  const baseDmg = 8, wave = 3, diff = 1.0, isElite = false;
  assert.ok(Math.abs(CORE.enemyRangedDamage(baseDmg, wave, diff, isElite, 4) - 8.05) < 1e-4);
  assert.ok(Math.abs(CORE.enemyRangedDamage(baseDmg, wave, diff, isElite, 'scout') - 8.05) < 1e-4);
  assert.strictEqual(CORE.enemyWeaponType(4, false), 'SMG');
  assert.strictEqual(CORE.enemyWeaponType('scout', false), 'SMG');
  assert.strictEqual(CORE.enemyWeaponType(4, true), 'SMG');

  // 3. Fast Hands tactical armor plate insertion duration
  assert.strictEqual(CORE.FAST_HANDS_PLATE_MUL, 0.80);
  assert.ok(Math.abs(CORE.plateApplyDuration(false) - 1.10) < 1e-4);
  assert.ok(Math.abs(CORE.plateApplyDuration(true) - (1.10 * 0.80)) < 1e-4);
  assert.ok(Math.abs(CORE.plateApplyDuration() - 1.10) < 1e-4);
});


test('v160 performance optimization: ballistic enemy raycast spatial culling and grenade blast delta distance rules', () => {
  // 1. Constants
  assert.strictEqual(CORE.ENEMY_RAY_BOUNDING_RADIUS, 1.8);
  assert.strictEqual(CORE.ENEMY_RAY_CENTER_OFFSET_Y, 0.9);

  // 2. Ballistic ray candidate spatial culling
  const fromX = 0, fromY = 1.7, fromZ = 0;
  const dirX = 0, dirY = 0, dirZ = -1;
  const maxRange = 50.0;

  // Direct hit at 10m forward
  assert.strictEqual(CORE.isEnemyRayCandidate(fromX, fromY, fromZ, dirX, dirY, dirZ, maxRange, 0, 0, -10), true);
  // Behind shooter
  assert.strictEqual(CORE.isEnemyRayCandidate(fromX, fromY, fromZ, dirX, dirY, dirZ, maxRange, 0, 0, 10), false);
  // Beyond max range
  assert.strictEqual(CORE.isEnemyRayCandidate(fromX, fromY, fromZ, dirX, dirY, dirZ, maxRange, 0, 0, -60), false);
  // Lateral offset far away
  assert.strictEqual(CORE.isEnemyRayCandidate(fromX, fromY, fromZ, dirX, dirY, dirZ, maxRange, 15, 0, -10), false);
  // Grazing within bounding radius
  assert.strictEqual(CORE.isEnemyRayCandidate(fromX, fromY, fromZ, dirX, dirY, dirZ, maxRange, 1.5, 0, -10), true);
  // Just outside bounding radius
  assert.strictEqual(CORE.isEnemyRayCandidate(fromX, fromY, fromZ, dirX, dirY, dirZ, maxRange, 2.5, 0, -10), false);
  // Invalid inputs
  assert.strictEqual(CORE.isEnemyRayCandidate(NaN, fromY, fromZ, dirX, dirY, dirZ, maxRange, 0, 0, -10), false);
  assert.strictEqual(CORE.isEnemyRayCandidate(fromX, fromY, fromZ, dirX, dirY, dirZ, -5, 0, 0, -10), false);

  // 3. Grenade blast delta distance reuse
  assert.ok(Math.abs(CORE.blastTargetDistance(3, 4, 0) - 5.0) < 1e-4);
  assert.ok(Math.abs(CORE.blastTargetDistance(2, 3, 6) - 7.0) < 1e-4);
  assert.strictEqual(CORE.blastTargetDistance(0, 0, 0), 0);
  assert.strictEqual(CORE.blastTargetDistance(NaN, 0, 0), 0);
});






test('grenadeWarnUrgency warns inside the blast margin for timed payloads only', () => {
  const R = 7, reach = R * CORE.GRENADE_WARN_MARGIN;
  assert.strictEqual(CORE.grenadeWarnUrgency(reach, R, 2, 2.2, 'timed', false), 0);
  assert.strictEqual(CORE.grenadeWarnUrgency(1, R, 0, 2.2, 'timed', false), 0);
  assert.strictEqual(CORE.grenadeWarnUrgency(NaN, R, 2, 2.2, 'timed', false), 0);
  assert.strictEqual(CORE.grenadeWarnUrgency(1, R, Infinity, 2.2, 'timed', false), 0);
  // claymores, thermite and tacticals never warn; nor does the player's own throw mid-air
  for (const mode of ['proximity', 'burn', 'tactical']) {
    assert.strictEqual(CORE.grenadeWarnUrgency(1, R, 1, 2.2, mode, false), 0);
  }
  assert.strictEqual(CORE.grenadeWarnUrgency(1, R, 1, 2.2, 'timed', true), 0);
  const edge = CORE.grenadeWarnUrgency(reach - 0.01, R, 2.2, 2.2, 'timed', false);
  assert.ok(edge > 0 && Math.abs(edge - 0.2) < 1e-9, 'just inside the edge with a fresh fuse: shown, at the floor');
  assert.ok(CORE.grenadeWarnUrgency(2, R, 2.2, 2.2, 'timed', false) > CORE.grenadeWarnUrgency(6, R, 2.2, 2.2, 'timed', false));
  assert.ok(CORE.grenadeWarnUrgency(8, R, 0.3, 2.2, 'timed', false) > CORE.grenadeWarnUrgency(8, R, 2, 2.2, 'timed', false));
  assert.strictEqual(CORE.grenadeWarnUrgency(0, R, 0.01, 2.2, 'timed', false), 1);
});



test('shotgun: pellet cone, shell-by-shell loading, class sounds and price', () => {
  // ADS tightens the fixed cone; hipfire bloom widens it a little
  assert.ok(Math.abs(CORE.pelletConeSpread(0.05, 0, false) - 0.05) < 1e-12);
  assert.ok(Math.abs(CORE.pelletConeSpread(0.05, 0, true) - 0.05 * CORE.PELLET_ADS_TIGHTEN) < 1e-12);
  assert.ok(CORE.pelletConeSpread(0.05, 0.02, false) > CORE.pelletConeSpread(0.05, 0, false));
  assert.strictEqual(CORE.pelletConeSpread(NaN, NaN, false), 0);
  // one shell at a time, done when full or dry
  let r = CORE.loadShell(0, 6, 10);
  assert.deepStrictEqual([r.ammo, r.reserve, r.loaded, r.done], [1, 9, true, false]);
  r = CORE.loadShell(5, 6, 10);
  assert.deepStrictEqual([r.ammo, r.reserve, r.loaded, r.done], [6, 9, true, true]);
  r = CORE.loadShell(2, 6, 1);
  assert.deepStrictEqual([r.ammo, r.reserve, r.loaded, r.done], [3, 0, true, true]);
  r = CORE.loadShell(6, 6, 10);
  assert.deepStrictEqual([r.ammo, r.reserve, r.loaded, r.done], [6, 10, false, true]);
  r = CORE.loadShell(3, 6, 0);
  assert.strictEqual(r.loaded, false); assert.strictEqual(r.done, true);
  // class sounds fall back to the type sound for the rifle family
  assert.strictEqual(CORE.weaponClassFireSound('SG', 'AR', false), 'shotgun');
  assert.strictEqual(CORE.weaponClassFireSound('SG', 'AR', true), 'shot_suppressed');
  assert.strictEqual(CORE.weaponClassFireSound(undefined, 'SR', false), CORE.weaponFireSound('SR', false));
  assert.strictEqual(CORE.weaponClassFireSound('', 'SMG', true), CORE.weaponFireSound('SMG', true));
  // the cheapest wall buy, and reachable early
  assert.ok(CORE.wallBuyPrice('SG') < CORE.wallBuyPrice('SMG'));
  assert.ok(CORE.weaponUnlockRank(4) <= CORE.MAX_RANK);
});



test('LMG heat: builds per shot, holds briefly, bleeds off, and scales spread and kick', () => {
  let h = 0;
  for (let i = 0; i < 30; i++) h = CORE.lmgHeatAfterShot(h, 0.016);
  assert.ok(Math.abs(h - 0.48) < 1e-9);
  for (let i = 0; i < 100; i++) h = CORE.lmgHeatAfterShot(h, 0.016);
  assert.strictEqual(h, 1, 'capped');
  assert.strictEqual(CORE.lmgHeatDecay(0.8, 0.1, CORE.LMG_HEAT_HOLD - 0.01), 0.8, 'holds right after a shot');
  assert.ok(CORE.lmgHeatDecay(0.8, 0.1, 1) < 0.8);
  assert.strictEqual(CORE.lmgHeatDecay(0.01, 1, 5), 0);
  assert.strictEqual(CORE.lmgHeatDecay(NaN, 0.1, 5), 0);
  // quadratic: the opening of a burst is clean, a held trigger is not
  assert.strictEqual(CORE.lmgHeatSpreadMul(0), 1);
  assert.ok(CORE.lmgHeatSpreadMul(0.2) < 1.1);
  assert.ok(CORE.lmgHeatSpreadMul(1) > 2);
  assert.ok(CORE.lmgHeatRecoilMul(1) > 1.5 && CORE.lmgHeatRecoilMul(1) < CORE.lmgHeatSpreadMul(1));
  assert.ok(CORE.wallBuyPrice('LMG') > CORE.wallBuyPrice('BR'));
  assert.strictEqual(CORE.weaponClassFireSound('LMG', 'AR', false), 'lmg');
});



test('sidearm: a completely dry gun quick-draws it; reserve left still reloads', () => {
  assert.strictEqual(CORE.shouldQuickDrawSidearm(0, 0, 0, 3, true), true);
  assert.strictEqual(CORE.shouldQuickDrawSidearm(0, 30, 0, 3, true), false, 'reserve left: reload instead');
  assert.strictEqual(CORE.shouldQuickDrawSidearm(4, 0, 0, 3, true), false, 'rounds in the mag');
  assert.strictEqual(CORE.shouldQuickDrawSidearm(0, 0, 3, 3, true), false, 'already holding it');
  assert.strictEqual(CORE.shouldQuickDrawSidearm(0, 0, 0, 3, false), false, 'no sidearm carried');
  assert.strictEqual(CORE.shouldQuickDrawSidearm(NaN, 0, 0, 3, true), false);
  assert.ok(CORE.SIDEARM_QUICK_DRAW > 0 && CORE.SIDEARM_QUICK_DRAW < 1);
  // touch SWAP names the class for the new guns, the type for the rifle family
  const list = [{ type: 'AR' }, { type: 'AR', cls: 'SG' }, { type: 'SMG', cls: 'PST' }];
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 1, -1, 2], list, false, false, false), 'SG');
  assert.strictEqual(CORE.touchSwapLabel(1, [0, 1, -1, 2], list, false, false, false), 'PST');
  assert.strictEqual(CORE.touchSwapLabel(3, [0, 1, -1, 2], list, false, false, false), 'AR');
  assert.strictEqual(CORE.weaponClassFireSound('PST', 'SMG', false), 'pistol');
});



test('breacher: wave 7 shotgun archetype, lethal close and harmless past its range', () => {
  assert.ok(!kindsAt(6).has(6), 'no breachers before wave 7');
  assert.ok(kindsAt(7).has(6), 'breachers from wave 7');
  assert.ok(CORE.enemyBaseHealth(6, 100) > CORE.enemyBaseHealth(1, 100), 'tougher than a rifleman');
  assert.strictEqual(CORE.isEnemyFlanker(6, true, 0), false, 'charges, never flanks');
  assert.strictEqual(CORE.enemyHasHelmet(6), true);
  assert.ok(CORE.enemyMoveSpeed(6, 'chase', 20, 44, 1) > CORE.enemyMoveSpeed(1, 'chase', 60, 44, 1), 'charges faster than a rifleman walks');
  // hit chance falls with range and is zero at the edge
  assert.ok(CORE.breacherPelletHitChance(3) > CORE.breacherPelletHitChance(8));
  assert.strictEqual(CORE.breacherPelletHitChance(CORE.BREACHER_RANGE), 0);
  assert.strictEqual(CORE.canBreacherFire(CORE.BREACHER_RANGE + 1, true, false), false);
  assert.strictEqual(CORE.canBreacherFire(5, false, false), false, 'needs line of sight');
  assert.strictEqual(CORE.canBreacherFire(5, true, true), false);
  assert.strictEqual(CORE.canBreacherFire(5, true, false), true);
  // pellets: rolls under the chance hit
  const all = new Array(CORE.BREACHER_PELLETS).fill(0);
  const none = new Array(CORE.BREACHER_PELLETS).fill(0.999);
  assert.strictEqual(CORE.breacherPelletHits(3, all), CORE.BREACHER_PELLETS);
  assert.strictEqual(CORE.breacherPelletHits(3, none), 0);
  assert.strictEqual(CORE.breacherPelletHits(20, all), 0, 'out of range: nothing lands');
  assert.strictEqual(CORE.breacherPelletHits(3, null), 0);
});



test('modes and teams: hostility rules, nearest hostile selection, and scoreboard data', () => {
  // 1. isHostile rules
  assert.strictEqual(typeof CORE.isHostile, 'function');
  const allyA = { team: 'friendly', dead: false };
  const allyB = { team: 'friendly', dead: false };
  const enemyA = { team: 'enemy', dead: false };
  const enemyB = { team: 'enemy', dead: false };
  const deadEnemy = { team: 'enemy', dead: true };

  assert.strictEqual(CORE.isHostile(allyA, allyA), false, 'self is never hostile');
  assert.strictEqual(CORE.isHostile(allyA, allyB), false, 'teammates are friendly');
  assert.strictEqual(CORE.isHostile(enemyA, enemyB), false, 'enemy teammates are friendly');
  assert.strictEqual(CORE.isHostile(allyA, enemyA), true, 'different teams are hostile');
  assert.strictEqual(CORE.isHostile(enemyA, allyA), true, 'hostility is symmetric');
  assert.strictEqual(CORE.isHostile(allyA, deadEnemy), false, 'dead actors cannot be hostile');
  assert.strictEqual(CORE.isHostile(null, enemyA), false);

  // Default team resolution when team property is omitted
  assert.strictEqual(CORE.isHostile({ isPlayer: true, dead: false }, { dead: false }), true);
  assert.strictEqual(CORE.isHostile({ isPlayer: true, dead: false }, { isPlayer: true, dead: false }), false);

  // 2. pickNearestHostile
  assert.strictEqual(typeof CORE.pickNearestHostile, 'function');
  const me = { team: 'enemy', pos: { x: 0, z: 0 }, dead: false };
  const allyNear = { team: 'enemy', pos: { x: 2, z: 0 }, dead: false };
  const enemyNear = { team: 'friendly', pos: { x: 10, z: 0 }, dead: false };
  const enemyFar = { team: 'friendly', pos: { x: 30, z: 0 }, dead: false };
  const deadNear = { team: 'friendly', pos: { x: 1, z: 0 }, dead: true };

  assert.strictEqual(CORE.pickNearestHostile(me, [allyNear, deadNear, enemyFar, enemyNear]), enemyNear);
  assert.strictEqual(CORE.pickNearestHostile(me, [enemyFar], 20), null, 'out of range');
  assert.strictEqual(CORE.pickNearestHostile(me, [enemyNear], 20), enemyNear, 'within range');
  assert.strictEqual(CORE.pickNearestHostile(me, [allyNear]), null);

  // 3. Scoreboard & isModeOver
  assert.strictEqual(typeof CORE.modeScoreboardData, 'function');
  assert.strictEqual(typeof CORE.isModeOver, 'function');
  const sb = CORE.modeScoreboardData('survival', { wave: 4, score: 9000, kills: 30, headshots: 12, credits: 2100 });
  assert.strictEqual(sb.mode, 'survival');
  assert.strictEqual(sb.wave, 4);
  assert.strictEqual(sb.score, 9000);
  assert.strictEqual(sb.kills, 30);
  assert.strictEqual(sb.headshots, 12);
  assert.strictEqual(sb.credits, 2100);

  assert.strictEqual(CORE.isModeOver('survival', { gameEnded: false, playerDead: false, playerDowned: false }), false);
  assert.strictEqual(CORE.isModeOver('survival', { gameEnded: true, playerDead: false, playerDowned: false }), true);
  assert.strictEqual(CORE.isModeOver('survival', { gameEnded: false, playerDead: true, playerDowned: false }), true);
  assert.strictEqual(CORE.isModeOver('survival', { gameEnded: false, playerDead: true, playerDowned: true }), false);
});
