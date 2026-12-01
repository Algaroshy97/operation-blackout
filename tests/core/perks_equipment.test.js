'use strict';
// Core rules: Perks, wall buys/armory, stations, equipment, plates, last stand, streaks, power-ups.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/perks_equipment.test.js
const { test, assert, CORE, box, M4 } = require('./_shared');

test('armory upgrade keeps every base weapon runtime field while changing upgrade stats', () => {
  const base = {
    name: 'Test Rifle', type: 'AR', dmg: 26, rpm: 750, mag: 30, reserveMax: 150,
    reload: 2.1, spread: 0.014, adsSpread: 0.004, recoilV: 0.014, recoilH: 0.006,
    range: 120, auto: true, penetration: 1.25, sway: 0.8
  };
  const upgraded = CORE.armoryUpgrade(base);
  const effective = CORE.applyAttachments(upgraded, {});
  for (const key of ['rpm', 'reload', 'spread', 'adsSpread', 'recoilV', 'recoilH', 'range', 'auto', 'type', 'penetration', 'sway']) {
    assert.strictEqual(effective[key], base[key], key + ' must survive armory construction');
  }
  assert.strictEqual(effective.dmg, base.dmg * 1.8);
  assert.strictEqual(upgraded.mag, 45);
  assert.strictEqual(upgraded.reserveMax, 225);
  assert.strictEqual(upgraded.upgraded, true);
});


test('power-up table covers the whole roll range and is stable at the edges', () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i++) seen.add(CORE.pickPowerUp(i / 1000).key);
  assert.strictEqual(seen.size, CORE.POWERUPS.length, 'every power-up must be reachable');
  assert.ok(CORE.pickPowerUp(0).key, 'roll 0 returns something');
  assert.ok(CORE.pickPowerUp(1).key, 'roll 1 does not fall off the end');
  assert.ok(CORE.pickPowerUp(-3).key && CORE.pickPowerUp(9).key, 'out-of-range rolls are clamped');
});


test('MAX AMMO is the common drop and NUKE is rare', () => {
  const count = {};
  for (let i = 0; i < 10000; i++) {
    const k = CORE.pickPowerUp(i / 10000).key;
    count[k] = (count[k] || 0) + 1;
  }
  assert.ok(count.maxammo > count.nuke * 3,
    'the drop that answers the ammo economy has to be the one you actually see');
});


test('power-ups are a rare drop, not a routine one', () => {
  assert.ok(CORE.POWERUP_CHANCE > 0 && CORE.POWERUP_CHANCE < 0.1);
  assert.strictEqual(CORE.powerUpDropped(0.9), false);
  assert.strictEqual(CORE.powerUpDropped(0.001), true);
});


test('timed power-ups declare a duration and instant ones do not', () => {
  for (const p of CORE.POWERUPS) {
    assert.ok(typeof p.label === 'string' && p.label.length, p.key + ' needs a banner label');
    assert.ok(p.dur >= 0, p.key + ' duration must not be negative');
  }
  const byKey = {};
  CORE.POWERUPS.forEach((p) => { byKey[p.key] = p; });
  assert.strictEqual(byKey.maxammo.dur, 0, 'MAX AMMO is instant');
  assert.ok(byKey.double.dur > 0, 'DOUBLE POINTS is timed');
  assert.ok(byKey.instakill.dur > 0, 'INSTA-KILL is timed');
});


// ============================================================================
// Phase 10 — the economy
// ============================================================================

// ---- Stations (SYS-01) ----
test('the nearest station in range wins, and out of range means none', () => {
  const st = [{ x: 0, z: 0 }, { x: 1.5, z: 0 }];
  assert.strictEqual(CORE.nearestStation(st, 1.4, 0, CORE.BUY_RADIUS), 1);
  assert.strictEqual(CORE.nearestStation(st, -0.2, 0, CORE.BUY_RADIUS), 0);
  assert.strictEqual(CORE.nearestStation(st, 40, 40, CORE.BUY_RADIUS), -1);
  assert.strictEqual(CORE.nearestStation([], 0, 0, CORE.BUY_RADIUS), -1);
});


test('station range is horizontal, not 3-D', () => {
  // player.pos is anchored at eye height (1.7 m). A 3-D test would read that as
  // separation — the same class of bug as BUG-02, which put enemies inside the
  // player's body. nearestStation takes no Y at all, which is the fix.
  assert.strictEqual(CORE.nearestStation.length, 4, 'signature is (stations, px, pz, radius)');
  assert.strictEqual(CORE.nearestStation([{ x: 0, z: 0 }], 0, 2.5, CORE.BUY_RADIUS), 0);
});


test('a disabled station is never offered', () => {
  assert.strictEqual(CORE.nearestStation([{ x: 0, z: 0, disabled: true }], 0, 0, CORE.BUY_RADIUS), -1);
});


// ---- Wall buys (SYS-02) ----
test('wall buy offers a purchase, a refill, or nothing', () => {
  assert.strictEqual(CORE.wallBuyOffer([2, -1], 0, 'AR', 0, 150).action, 'buy');
  assert.strictEqual(CORE.wallBuyOffer([0, -1], 0, 'AR', 20, 150).action, 'ammo');
  assert.strictEqual(CORE.wallBuyOffer([0, -1], 0, 'AR', 150, 150).action, 'full');
  assert.strictEqual(CORE.wallBuyOffer([-1, 0], 0, 'AR', 20, 150).action, 'ammo',
    'the weapon counts as held in either slot');
});


test('refilling is always cheaper than re-buying', () => {
  for (const t of ['SMG', 'AR', 'BR', 'SR']) {
    assert.ok(CORE.ammoRefillPrice(t) < CORE.wallBuyPrice(t),
      t + ': a player who owns the wall weapon should top it up, not re-buy it');
    assert.ok(CORE.ammoRefillPrice(t) > 0);
  }
});


test('wall buy prices track weapon class', () => {
  assert.ok(CORE.wallBuyPrice('SR') > CORE.wallBuyPrice('BR'));
  assert.ok(CORE.wallBuyPrice('BR') > CORE.wallBuyPrice('AR'));
  assert.ok(CORE.wallBuyPrice('AR') > CORE.wallBuyPrice('SMG'));
});


test('an unknown weapon class still has a price', () => {
  // A station with an undefined price would be an unbuyable dead object in the
  // arena, which is worse than a wrong number.
  assert.ok(CORE.wallBuyPrice('railgun') > 0);
  assert.ok(CORE.wallBuyPrice(undefined) > 0);
});


// ---- Armory (SYS-02) ----
test('the armory is locked until its wave', () => {
  assert.strictEqual(CORE.armoryAvailable(CORE.ARMORY_WAVE - 1), false);
  assert.strictEqual(CORE.armoryAvailable(CORE.ARMORY_WAVE), true);
  assert.strictEqual(CORE.armoryAvailable(30), true);
});


test('an armory upgrade raises damage, magazine and reserve', () => {
  const base = { dmg: 26, mag: 30, reserveMax: 150, name: 'M4 Carbine', type: 'AR' };
  const up = CORE.armoryUpgrade(base);
  assert.ok(up.dmg > base.dmg);
  assert.ok(up.mag > base.mag);
  assert.ok(up.reserveMax > base.reserveMax);
  assert.ok(/M4 Carbine/.test(up.name) && up.name !== base.name, 'the player must see it changed');
  assert.strictEqual(up.upgraded, true);
});


test('the armory never mutates the shared weapon config', () => {
  // CFG.weapons is shared across runs; upgrading in place would leak into the next.
  const base = { dmg: 26, mag: 30, reserveMax: 150, name: 'M4 Carbine' };
  const snapshot = JSON.stringify(base);
  CORE.armoryUpgrade(base);
  assert.strictEqual(JSON.stringify(base), snapshot);
});


test('integer stats stay integers after an upgrade', () => {
  // The SV-98's 5-round magazine and 35-round reserve are the cases that expose a
  // missing round(): 5 x 1.5 = 7.5 and 35 x 1.5 = 52.5.
  for (const base of [{ dmg: 120, mag: 5, reserveMax: 35, name: 'SV-98' },
                      { dmg: 18, mag: 32, reserveMax: 160, name: 'MK18' },
                      { dmg: 42, mag: 20, reserveMax: 100, name: 'SCAR-H' }]) {
    const up = CORE.armoryUpgrade(base);
    assert.strictEqual(up.mag, Math.round(up.mag),
      base.name + ': a magazine of 7.5 rounds is not a thing');
    assert.strictEqual(up.reserveMax, Math.round(up.reserveMax), base.name + ' reserve');
  }
});


// ---- Perks (SYS-05) ----
test('a blocked perk purchase always says why', () => {
  assert.strictEqual(CORE.perkBuyBlocker([], 'jugg', 99999), '', 'affordable and free slot');
  assert.match(CORE.perkBuyBlocker([], 'jugg', 0), /NEED/);
  assert.match(CORE.perkBuyBlocker(['jugg'], 'jugg', 99999), /ALREADY/);
  assert.match(CORE.perkBuyBlocker(['a', 'b', 'c'], 'jugg', 99999), /SLOTS FULL/);
  assert.match(CORE.perkBuyBlocker([], 'nonsense', 99999), /UNKNOWN/);
});


test('the slot limit is enforced at exactly the declared count', () => {
  const owned = [];
  for (let i = 0; i < CORE.PERK_SLOTS; i++) owned.push(CORE.PERKS[i].key);
  assert.match(CORE.perkBuyBlocker(owned, CORE.PERKS[CORE.PERK_SLOTS].key, 99999), /SLOTS FULL/);
  owned.pop();
  assert.strictEqual(CORE.perkBuyBlocker(owned, CORE.PERKS[CORE.PERK_SLOTS].key, 99999), '');
});


test('every perk has a price, a name and a blurb', () => {
  for (const p of CORE.PERKS) {
    assert.ok(p.price > 0, p.key + ' needs a price');
    assert.ok(p.name && p.name.length, p.key + ' needs a name');
    assert.ok(p.blurb && p.blurb.length, p.key + ' needs a blurb the player can read');
    // The HUD chip used to slice the name to four characters, which produced
    // "JUGG SPEE STEA". A short code is authored, not derived.
    assert.ok(p.short && p.short.length <= 3, p.key + ' needs a short HUD code');
    assert.strictEqual(CORE.perkByKey(p.key), p);
  }
  assert.strictEqual(CORE.perkByKey('nope'), null);
});


test('perks do nothing until owned, and something once owned', () => {
  assert.strictEqual(CORE.perkMaxHealth(100, []), 100);
  assert.ok(CORE.perkMaxHealth(100, ['jugg']) > 100);
  assert.strictEqual(CORE.perkReloadMul([]), 1);
  assert.ok(CORE.perkReloadMul(['reload']) < 1, 'SPEED RELOAD must shorten a reload');
  assert.strictEqual(CORE.perkBloomMul([]), 1);
  assert.ok(CORE.perkBloomMul(['steady']) < 1, 'STEADY AIM must tighten bloom');
  assert.ok(CORE.perkAdsMul(['steady']) > 1, 'and speed up the ADS lerp');
  assert.strictEqual(CORE.perkPickupMul([]), 1);
  assert.ok(CORE.perkPickupMul(['scav']) > 1);
});


test('perk lookups tolerate a missing list', () => {
  assert.strictEqual(CORE.hasPerk(null, 'jugg'), false);
  assert.strictEqual(CORE.hasPerk(undefined, 'jugg'), false);
});


// ---- Plates (SYS-05) ----
test('plating refills the buffer and spends exactly one plate', () => {
  const r = CORE.plateApply(0, 50, 3);
  assert.strictEqual(r.armor, 50);
  assert.strictEqual(r.plates, 2);
});


test('plating refuses when it would do nothing', () => {
  assert.strictEqual(CORE.plateApply(50, 50, 3), null, 'already full');
  assert.strictEqual(CORE.plateApply(0, 50, 0), null, 'no plates carried');
});


test('plate purchases stop at the carry limit', () => {
  assert.strictEqual(CORE.platesAffordable(99999, CORE.PLATE_MAX), 0);
  assert.strictEqual(CORE.platesAffordable(0, 0), 0);
  assert.strictEqual(CORE.platesAffordable(CORE.PLATE_PRICE * 99, 0), CORE.PLATE_MAX);
  assert.strictEqual(CORE.platesAffordable(CORE.PLATE_PRICE, 0), 1);
  assert.strictEqual(CORE.platesAffordable(CORE.PLATE_PRICE * 99, CORE.PLATE_MAX - 1), 1,
    'one slot of room buys exactly one plate');
  // A carry count ABOVE the limit is the case that matters: the room calculation
  // goes negative there, and "you can afford -2 plates" is not a sentence.
  assert.strictEqual(CORE.platesAffordable(99999, CORE.PLATE_MAX + 5), 0);
});


// ---- Last stand (SYS-07) ----
test('a lethal hit downs the player instead of ending the run', () => {
  assert.strictEqual(CORE.lethalOutcome([], false).outcome, 'down');
});


test('Second Wind converts the first down into a revive and is spent doing it', () => {
  const r = CORE.lethalOutcome(['wind'], false);
  assert.strictEqual(r.outcome, 'revive');
  assert.strictEqual(r.consume, 'wind', 'it must be consumed, or it answers every mistake');
});


test('a lethal hit while already down is death', () => {
  assert.strictEqual(CORE.lethalOutcome([], true).outcome, 'dead');
  assert.strictEqual(CORE.lethalOutcome(['wind'], true).outcome, 'dead',
    'Second Wind cannot save a player who is already bleeding out');
});


test('the bleed-out clock runs down and stops at zero', () => {
  assert.strictEqual(CORE.bleedOutRemaining(0), CORE.DOWN_TIME);
  assert.ok(CORE.bleedOutRemaining(CORE.DOWN_TIME / 2) > 0);
  assert.strictEqual(CORE.bleedOutRemaining(CORE.DOWN_TIME), 0);
  assert.strictEqual(CORE.bleedOutRemaining(CORE.DOWN_TIME + 99), 0, 'never negative');
});


test('being downed is a real penalty', () => {
  assert.ok(CORE.DOWN_SPEED_MUL < 0.5, 'a downed player must not simply walk away');
  assert.ok(CORE.DOWN_REVIVE_HEALTH > 0 && CORE.DOWN_REVIVE_HEALTH < 100,
    'coming back up is a second chance, not a reset');
});


// ============================================================================
// Phase 11 — equipment and streaks
// ============================================================================

// ---- Equipment table (SYS-03) ----
test('every payload declares the fields the projectile loop branches on', () => {
  for (const d of CORE.LETHALS.concat(CORE.TACTICALS)) {
    assert.ok(d.key && d.name, 'needs a key and a display name');
    assert.ok(['timed', 'burn', 'proximity', 'tactical'].indexOf(d.mode) >= 0,
      d.key + ': mode must be one the loop knows: ' + d.mode);
    assert.ok(d.price >= 0, d.key + ' needs a price');
    assert.strictEqual(CORE.equipmentByKey(d.key), d);
  }
  assert.strictEqual(CORE.equipmentByKey('rocket'), null);
});


test('the default lethal is free and everything else is not', () => {
  assert.strictEqual(CORE.LETHALS[0].key, 'frag');
  assert.strictEqual(CORE.LETHALS[0].price, 0, 'the starting frag must never cost credits');
  for (let i = 1; i < CORE.LETHALS.length; i++) {
    assert.ok(CORE.LETHALS[i].price > 0, CORE.LETHALS[i].key + ' must be bought');
  }
});


test('sticky payloads do not bounce, and bouncing ones do', () => {
  for (const d of CORE.LETHALS) {
    if (d.sticky) assert.strictEqual(d.bounce, 0, d.key + ' sticks, so it cannot bounce');
  }
  assert.ok(CORE.equipmentByKey('frag').bounce > 0);
  assert.strictEqual(CORE.equipmentByKey('semtex').bounce, 0);
});


test('a claymore is armed and directional, not a slow frag', () => {
  const c = CORE.equipmentByKey('claymore');
  assert.strictEqual(c.mode, 'proximity');
  assert.ok(c.arm > 0, 'it must not trigger the instant it lands');
  assert.ok(c.trigger > 0);
  assert.ok(c.arc > 0 && c.arc < 1, 'a cone, not a sphere — placement has to matter');
});


test('thermite trades burst damage for area denial', () => {
  const t = CORE.equipmentByKey('thermite');
  assert.strictEqual(t.mode, 'burn');
  assert.ok(t.burnTime > 1 && t.burnRadius > 0 && t.burnDps > 0);
  assert.ok(t.fuse < CORE.equipmentByKey('frag').fuse, 'it detonates on contact, not on a cook');
});


// ---- Flashbang falloff ----
test('a flashbang is strongest looking straight at it and weakest far away', () => {
  const r = 14;
  const near = CORE.flashStrength(1, r, 1);
  const far = CORE.flashStrength(13, r, 1);
  assert.ok(near > far, 'distance must matter');
  assert.strictEqual(CORE.flashStrength(r, r, 1), 0, 'nothing at the edge');
  assert.strictEqual(CORE.flashStrength(99, r, 1), 0, 'nothing beyond it');
});


test('looking away reduces a flash but does not cancel it', () => {
  const r = 14;
  const facing = CORE.flashStrength(3, r, 1);
  const side = CORE.flashStrength(3, r, 0);
  const away = CORE.flashStrength(3, r, -1);
  assert.ok(facing > side && side > away, 'angle must grade it, not gate it');
  assert.ok(side > 0, 'it still went off next to them');
  assert.strictEqual(away, 0, 'directly away from it is the one case that is free');
});


test('flash duration scales with strength and never exceeds the declared maximum', () => {
  const d = CORE.equipmentByKey('flash');
  assert.strictEqual(CORE.flashDuration(0, d.dur), 0);
  assert.ok(CORE.flashDuration(1, d.dur) <= d.dur + 1e-9);
  assert.ok(CORE.flashDuration(0.5, d.dur) < CORE.flashDuration(1, d.dur));
});


// ---- Scorestreaks (SYS-04) ----
test('a streak is earned at exactly its threshold, not on every kill past it', () => {
  assert.deepStrictEqual(CORE.streaksEarnedAt(8).map((s) => s.key), ['uav']);
  assert.strictEqual(CORE.streaksEarnedAt(9).length, 0,
    'banking it again on kill 9 would hand out an unlimited supply');
  assert.strictEqual(CORE.streaksEarnedAt(0).length, 0);
});


test('every streak threshold grants something exactly once', () => {
  const counts = {};
  for (let n = 0; n <= 100; n++) {
    for (const s of CORE.streaksEarnedAt(n)) counts[s.key] = (counts[s.key] || 0) + 1;
  }
  for (const s of CORE.STREAKS) {
    assert.strictEqual(counts[s.key], 1, s.key + ' must be granted exactly once across a run');
  }
});


test('streak thresholds ascend, so the HUD goal always moves forward', () => {
  for (let i = 1; i < CORE.STREAKS.length; i++) {
    assert.ok(CORE.STREAKS[i].kills > CORE.STREAKS[i - 1].kills);
  }
  assert.strictEqual(CORE.nextStreak(0).key, CORE.STREAKS[0].key);
  assert.strictEqual(CORE.nextStreak(CORE.STREAKS[0].kills).key, CORE.STREAKS[1].key);
  assert.strictEqual(CORE.nextStreak(9999), null, 'no goal once everything is earned');
});


test('every streak has a name and a HUD code', () => {
  for (const s of CORE.STREAKS) {
    assert.ok(s.name && s.name.length);
    assert.ok(s.short && s.short.length <= 3, s.key + ' needs a short HUD code');
    assert.strictEqual(CORE.streakByKey(s.key), s);
  }
  assert.strictEqual(CORE.streakByKey('nuke_from_orbit'), null);
});


// ---- Field upgrade ----
test('the field upgrade charges on damage and caps at its requirement', () => {
  const need = CORE.FIELD_UPGRADE.charge;
  assert.strictEqual(CORE.fieldReady(0), false);
  let c = 0;
  for (let i = 0; i < 5; i++) c = CORE.fieldChargeAfter(c, need / 4);
  assert.strictEqual(c, need, 'it must not bank overflow toward the next one');
  assert.strictEqual(CORE.fieldReady(c), true);
});


test('a single huge hit cannot overcharge the field upgrade', () => {
  assert.strictEqual(CORE.fieldChargeAfter(0, 1e9), CORE.FIELD_UPGRADE.charge);
});


test('the claymore cone is 60 degrees, whatever length the facing arrives at', () => {
  const c = CORE.equipmentByKey('claymore');
  const at = (deg, len) => {
    const a = deg * Math.PI / 180;
    return CORE.coneHit(0, 0, Math.sin(a) * 2, Math.cos(a) * 2, 0, len, c.trigger, c.arc);
  };
  for (const len of [1, 6.7, 0.01]) {
    assert.strictEqual(at(0, len), true, 'dead ahead, |face| = ' + len);
    assert.strictEqual(at(55, len), true, 'inside the cone, |face| = ' + len);
    assert.strictEqual(at(75, len), false,
      '75 degrees is outside a 60-degree cone — this is the case an unnormalised ' +
      'facing let through, |face| = ' + len);
    assert.strictEqual(at(180, len), false, 'behind it, |face| = ' + len);
  }
});


test('the cone respects its trigger range and degenerate inputs', () => {
  const c = CORE.equipmentByKey('claymore');
  assert.strictEqual(CORE.coneHit(0, 0, 0, c.trigger + 1, 0, 1, c.trigger, c.arc), false);
  assert.strictEqual(CORE.coneHit(0, 0, 0, 0, 0, 1, c.trigger, c.arc), false, 'on top of it');
  assert.strictEqual(CORE.coneHit(0, 0, 0, 2, 0, 0, c.trigger, c.arc), false, 'no facing at all');
});


test('isHealthLow reports true at or below threshold and false above', () => {
  assert.strictEqual(CORE.HEALTH_LOW_THRESHOLD, 0.30);
  assert.strictEqual(CORE.isHealthLow(30, 100), true);
  assert.strictEqual(CORE.isHealthLow(29, 100), true);
  assert.strictEqual(CORE.isHealthLow(0, 100), true);
  assert.strictEqual(CORE.isHealthLow(31, 100), false);
  assert.strictEqual(CORE.isHealthLow(100, 100), false);
  // Scales with Juggernaut max HP (150)
  assert.strictEqual(CORE.isHealthLow(45, 150), true);
  assert.strictEqual(CORE.isHealthLow(46, 150), false);
  // Default max HP fallback when omitted
  assert.strictEqual(CORE.isHealthLow(30), true);
  assert.strictEqual(CORE.isHealthLow(31), false);
  // Rejects invalid/non-numeric/NaN/Infinity inputs safely
  assert.strictEqual(CORE.isHealthLow(NaN, 100), false);
  assert.strictEqual(CORE.isHealthLow(Infinity, 100), false);
  assert.strictEqual(CORE.isHealthLow('30', 100), false);
  assert.strictEqual(CORE.isHealthLow(undefined, 100), false);
});


test('isAmmoLow and isAmmoEmpty detect low and exhausted ammunition states', () => {
  assert.strictEqual(CORE.AMMO_LOW_RATIO, 0.25);
  // 30 round mag: low at <= 7.5 (i.e. <= 7 rounds)
  assert.strictEqual(CORE.isAmmoLow(7, 30), true);
  assert.strictEqual(CORE.isAmmoLow(8, 30), false);
  assert.strictEqual(CORE.isAmmoLow(0, 30), true);
  assert.strictEqual(CORE.isAmmoLow(30, 30), false);
  // 20 round mag (e.g. SCAR-H): low at <= 5 rounds
  assert.strictEqual(CORE.isAmmoLow(5, 20), true);
  assert.strictEqual(CORE.isAmmoLow(6, 20), false);
  // isAmmoEmpty
  assert.strictEqual(CORE.isAmmoEmpty(0), true);
  assert.strictEqual(CORE.isAmmoEmpty(-1), true);
  assert.strictEqual(CORE.isAmmoEmpty(1), false);
  // Tolerates invalid/NaN/omitted inputs safely
  assert.strictEqual(CORE.isAmmoLow(NaN, 30), false);
  assert.strictEqual(CORE.isAmmoLow(5, NaN), false);
  assert.strictEqual(CORE.isAmmoLow(5, 0), false);
  assert.strictEqual(CORE.isAmmoLow(5, -10), false);
  assert.strictEqual(CORE.isAmmoLow('5', 30), false);
  assert.strictEqual(CORE.isAmmoLow(undefined, 30), false);
  assert.strictEqual(CORE.isAmmoEmpty(NaN), false);
  assert.strictEqual(CORE.isAmmoEmpty('0'), false);
  assert.strictEqual(CORE.isAmmoEmpty(undefined), false);
});


test('reloadPrompt generates contextual prompts for desktop, mobile touch, and dry states', () => {
  // Active reloading takes precedence over ammo counts
  assert.strictEqual(CORE.reloadPrompt(true, 0, 60, false), 'RELOADING');
  assert.strictEqual(CORE.reloadPrompt(true, 15, 60, false), 'RELOADING');
  assert.strictEqual(CORE.reloadPrompt(true, 0, 0, false), 'RELOADING');
  assert.strictEqual(CORE.reloadPrompt(true, 0, 60, true), 'RELOADING');

  // Sufficient ammo in magazine requires no prompt
  assert.strictEqual(CORE.reloadPrompt(false, 30, 60, false), '');
  assert.strictEqual(CORE.reloadPrompt(false, 1, 60, false), '');
  assert.strictEqual(CORE.reloadPrompt(false, 5, 0, false), '');

  // Magazine empty with reserve available: desktop gets key hint, touch gets tap prompt
  assert.strictEqual(CORE.reloadPrompt(false, 0, 60, false), 'RELOAD [R]');
  assert.strictEqual(CORE.reloadPrompt(false, 0, 60, true), 'RELOAD');

  // Both magazine and reserve exhausted: pickup prompt
  assert.strictEqual(CORE.reloadPrompt(false, 0, 0, false), 'OUT OF AMMO — FIND PICKUPS');
  assert.strictEqual(CORE.reloadPrompt(false, 0, 0, true), 'OUT OF AMMO — FIND PICKUPS');
  assert.strictEqual(CORE.reloadPrompt(false, 0, -5, false), 'OUT OF AMMO — FIND PICKUPS');

  // Handles invalid/missing inputs gracefully
  assert.strictEqual(CORE.reloadPrompt(false, NaN, 60, false), '');
  assert.strictEqual(CORE.reloadPrompt(false, undefined, 60, false), '');
  assert.strictEqual(CORE.reloadPrompt(false, '0', 60, false), '');
});


test('isArmorLow and isArmorEmpty detect low and depleted armor states', () => {
  // Constants check
  assert.strictEqual(CORE.ARMOR_LOW_RATIO, 0.25);

  // Healthy armor (50 max)
  assert.strictEqual(CORE.isArmorLow(50, 50), false);
  assert.strictEqual(CORE.isArmorLow(25, 50), false);
  assert.strictEqual(CORE.isArmorEmpty(50), false);

  // Exactly at the 25% threshold (12.5 / 50)
  assert.strictEqual(CORE.isArmorLow(12.5, 50), true);
  assert.strictEqual(CORE.isArmorEmpty(12.5), false);

  // Below the threshold
  assert.strictEqual(CORE.isArmorLow(10, 50), true);
  assert.strictEqual(CORE.isArmorLow(5, 50), true);
  assert.strictEqual(CORE.isArmorLow(1, 50), true);

  // Just above the threshold
  assert.strictEqual(CORE.isArmorLow(12.6, 50), false);

  // Depleted / zero armor
  assert.strictEqual(CORE.isArmorLow(0, 50), false, 'zero armor is empty, not low');
  assert.strictEqual(CORE.isArmorEmpty(0), true);
  assert.strictEqual(CORE.isArmorEmpty(-5), true);

  // Default max armor (50)
  assert.strictEqual(CORE.isArmorLow(10), true);
  assert.strictEqual(CORE.isArmorLow(30), false);

  // Non-numeric / invalid inputs
  assert.strictEqual(CORE.isArmorLow(NaN, 50), false);
  assert.strictEqual(CORE.isArmorLow(undefined, 50), false);
  assert.strictEqual(CORE.isArmorLow('20', 50), false);
  assert.strictEqual(CORE.isArmorEmpty(NaN), true);
  assert.strictEqual(CORE.isArmorEmpty(undefined), true);
});


// ---------------------------------------------------------------- TOUCH UTILITY & EQUIPMENT RULES
test('touchPlateState resolves inserting, empty, urgent, and ready feedback states', () => {
  // Inserting active animation / lockout takes precedence
  assert.strictEqual(CORE.touchPlateState(3, 50, 50, true), 'inserting');
  assert.strictEqual(CORE.touchPlateState(0, 0, 50, true), 'inserting');

  // No plates held
  assert.strictEqual(CORE.touchPlateState(0, 50, 50, false), 'empty');
  assert.strictEqual(CORE.touchPlateState(-1, 50, 50, false), 'empty');
  assert.strictEqual(CORE.touchPlateState(null, 50, 50, false), 'empty');
  assert.strictEqual(CORE.touchPlateState(undefined, 50, 50, false), 'empty');
  assert.strictEqual(CORE.touchPlateState(NaN, 50, 50, false), 'empty');

  // Plates held and armor depleted or critically low (<= 25% max) -> urgent
  assert.strictEqual(CORE.touchPlateState(2, 0, 50, false), 'urgent', 'depleted armor triggers urgent plating prompt');
  assert.strictEqual(CORE.touchPlateState(1, 10, 50, false), 'urgent', 'critically low armor triggers urgent plating prompt');
  assert.strictEqual(CORE.touchPlateState(3, 12.5, 50, false), 'urgent', 'exact 25% threshold triggers urgent plating prompt');

  // Plates held and armor damaged (> 25% and < max) -> ready
  assert.strictEqual(CORE.touchPlateState(2, 13, 50, false), 'ready', 'damaged armor allows plating');
  assert.strictEqual(CORE.touchPlateState(1, 45, 50, false), 'ready', 'slightly damaged armor allows plating');

  // Plates held and armor at 100% capacity -> '' (full)
  assert.strictEqual(CORE.touchPlateState(3, 50, 50, false), '', 'full armor requires no plating');
  assert.strictEqual(CORE.touchPlateState(1, 55, 50, false), '', 'over-capped armor requires no plating');
});


test('touchEquipmentState resolves charging, empty, and ready equipment feedback', () => {
  // Charging state while holding throw
  assert.strictEqual(CORE.touchEquipmentState(2, true), 'charging');
  assert.strictEqual(CORE.touchEquipmentState(0, true), 'charging');

  // Empty equipment inventory
  assert.strictEqual(CORE.touchEquipmentState(0, false), 'empty');
  assert.strictEqual(CORE.touchEquipmentState(-1, false), 'empty');
  assert.strictEqual(CORE.touchEquipmentState(null, false), 'empty');
  assert.strictEqual(CORE.touchEquipmentState(undefined, false), 'empty');

  // Ready equipment available
  assert.strictEqual(CORE.touchEquipmentState(1, false), 'ready');
  assert.strictEqual(CORE.touchEquipmentState(2, false), 'ready');
});


test('touchStreakState resolves scorestreak, field upgrade, and empty feedback states', () => {
  // Banked scorestreak takes precedence
  assert.strictEqual(CORE.touchStreakState(true, false), 'streak');
  assert.strictEqual(CORE.touchStreakState(true, true), 'streak');

  // Field upgrade ready when no scorestreak is banked
  assert.strictEqual(CORE.touchStreakState(false, true), 'field');

  // Neither ready
  assert.strictEqual(CORE.touchStreakState(false, false), 'empty');
});


test('touchSwapState and touchSwapLabel resolve weapon switch feedback and reserve archetype indicator', () => {
  const mockWeapons = [
    { name: 'M4 Carbine', type: 'AR' },
    { name: 'MK18 Mod1', type: 'SMG' },
    { name: 'SCAR-H', type: 'BR' },
    { name: 'SV-98 Marksman', type: 'SR' }
  ];

  // Single weapon owned (secondary slot empty)
  assert.strictEqual(CORE.touchSwapState(0, [0, -1]), 'empty');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, -1], mockWeapons), 'SWAP');

  // Both weapons owned, holding slot 0 (swapping would give weapon in slot 1)
  assert.strictEqual(CORE.touchSwapState(0, [0, 3]), 'ready');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 3], mockWeapons), 'SR');

  // Both weapons owned, holding slot 1 (swapping would give weapon in slot 0)
  assert.strictEqual(CORE.touchSwapState(1, [0, 3]), 'ready');
  assert.strictEqual(CORE.touchSwapLabel(1, [0, 3], mockWeapons), 'AR');

  // Swap to SMG
  assert.strictEqual(CORE.touchSwapState(0, [2, 1]), 'ready');
  assert.strictEqual(CORE.touchSwapLabel(0, [2, 1], mockWeapons), 'SMG');

  // Defensive handling of null/undefined/malformed structures
  assert.strictEqual(CORE.touchSwapState(0, null), 'empty');
  assert.strictEqual(CORE.touchSwapState(0, []), 'empty');
  assert.strictEqual(CORE.touchSwapState(0, [0]), 'empty');
  assert.strictEqual(CORE.touchSwapState(1, [-1, 2]), 'empty');
  assert.strictEqual(CORE.touchSwapLabel(0, null, mockWeapons), 'SWAP');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 99], mockWeapons), 'SWAP');

  // Weapon drawing / switching feedback
  assert.strictEqual(CORE.touchSwapState(0, [0, 3], true), 'switching', 'switching with reserve owned returns switching state');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 3], mockWeapons, true), 'DRAW', 'switching with reserve owned returns DRAW label');
  assert.strictEqual(CORE.touchSwapState(0, [0, -1], true), 'empty', 'switching with empty reserve remains empty state');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, -1], mockWeapons, true), 'SWAP', 'switching with empty reserve remains SWAP label');
  assert.strictEqual(CORE.touchSwapState(1, [0, 3], false), 'ready', 'explicit false isSwitching returns ready');
  assert.strictEqual(CORE.touchSwapLabel(1, [0, 3], mockWeapons, false), 'AR', 'explicit false isSwitching returns weapon type');
});


test('buyPromptPrefix and touchUseState provide platform-accurate station prompts and interaction states', () => {
  // buyPromptPrefix generates mobile touch vs desktop keyboard action text
  assert.strictEqual(CORE.buyPromptPrefix(true, true), 'HOLD USE — ');
  assert.strictEqual(CORE.buyPromptPrefix(false, true), 'HOLD F — ');
  assert.strictEqual(CORE.buyPromptPrefix(true, false), '');
  assert.strictEqual(CORE.buyPromptPrefix(false, false), '');

  // touchUseState resolves feedback states
  // Out of range: empty
  assert.strictEqual(CORE.touchUseState(false, true, false), 'empty');
  assert.strictEqual(CORE.touchUseState(false, false, false), 'empty');

  // In range and affordable: ready
  assert.strictEqual(CORE.touchUseState(true, true, false), 'ready');

  // In range and holding interaction: holding
  assert.strictEqual(CORE.touchUseState(true, true, true), 'holding');

  // In range but unaffordable / blocked: blocked
  assert.strictEqual(CORE.touchUseState(true, false, false), 'blocked');
});


test('touchSlideState and touchSlideLabel reflect stance, kinetic slide, and sprint momentum', () => {
  // Active slide takes top precedence
  assert.strictEqual(CORE.touchSlideState(true, false, false), 'sliding');
  assert.strictEqual(CORE.touchSlideState(true, true, true), 'sliding');
  assert.strictEqual(CORE.touchSlideLabel(true, false), 'SLIDE');

  // Crouch stance
  assert.strictEqual(CORE.touchSlideState(false, true, false), 'crouch');
  assert.strictEqual(CORE.touchSlideLabel(false, true), 'STAND');

  // Sprint momentum ready to slide
  assert.strictEqual(CORE.touchSlideState(false, false, true), 'sprint');
  assert.strictEqual(CORE.touchSlideLabel(false, false), 'SLIDE');

  // Idle / normal walk
  assert.strictEqual(CORE.touchSlideState(false, false, false), '');
  assert.strictEqual(CORE.touchSlideLabel(false, false), 'SLIDE');
});


test('isHealthCritical, criticalHealthIntensity, and healthDangerState govern near-death danger alert thresholds', () => {
  const maxHp = 100;

  // Full health
  assert.strictEqual(CORE.isHealthCritical(100, maxHp), false);
  assert.strictEqual(CORE.criticalHealthIntensity(100, maxHp), 0);
  assert.strictEqual(CORE.healthDangerState(100, maxHp), 'nominal');

  // Low health (28 HP) is low (<= 30%) but not critical (> 25%)
  assert.strictEqual(CORE.isHealthLow(28, maxHp), true);
  assert.strictEqual(CORE.isHealthCritical(28, maxHp), false);
  assert.strictEqual(CORE.criticalHealthIntensity(28, maxHp), 0);
  assert.strictEqual(CORE.healthDangerState(28, maxHp), 'low');

  // Critical boundary (25 HP)
  assert.strictEqual(CORE.isHealthCritical(25, maxHp), true);
  assert.strictEqual(CORE.criticalHealthIntensity(25, maxHp), 0);
  assert.strictEqual(CORE.healthDangerState(25, maxHp), 'critical');

  // Mid-critical health (12.5 HP) -> 50% danger intensity
  assert.strictEqual(CORE.isHealthCritical(12.5, maxHp), true);
  assert.ok(Math.abs(CORE.criticalHealthIntensity(12.5, maxHp) - 0.5) < 1e-4);
  assert.strictEqual(CORE.healthDangerState(12.5, maxHp), 'critical');

  // Near death (2.5 HP) -> 90% danger intensity
  assert.strictEqual(CORE.isHealthCritical(2.5, maxHp), true);
  assert.ok(Math.abs(CORE.criticalHealthIntensity(2.5, maxHp) - 0.9) < 1e-4);
  assert.strictEqual(CORE.healthDangerState(2.5, maxHp), 'critical');

  // Custom maxHealth (e.g. Juggernaut 150 HP, threshold 37.5 HP)
  assert.strictEqual(CORE.isHealthCritical(35, 150), true);
  assert.strictEqual(CORE.isHealthCritical(40, 150), false);

  // Dead, downed, or invalid inputs
  assert.strictEqual(CORE.isHealthCritical(0, maxHp), false);
  assert.strictEqual(CORE.isHealthCritical(-10, maxHp), false);
  assert.strictEqual(CORE.isHealthCritical(null, maxHp), false);
  assert.strictEqual(CORE.isHealthCritical(undefined, maxHp), false);
  assert.strictEqual(CORE.criticalHealthIntensity(0, maxHp), 0);
  assert.strictEqual(CORE.criticalHealthIntensity(-5, maxHp), 0);
  assert.strictEqual(CORE.healthDangerState(0, maxHp), 'dead');
  assert.strictEqual(CORE.healthDangerState(-10, maxHp), 'dead');
});


test('criticalVignetteStyle and criticalPulseAlpha compute near-death feedback dynamics and reduced-motion fallbacks', () => {
  // Zero intensity returns inert transparent box-shadow
  assert.strictEqual(CORE.criticalVignetteStyle(0, false), 'inset 0 0 90px 30px rgba(180,15,15,0)');
  assert.strictEqual(CORE.criticalVignetteStyle(-0.5, false), 'inset 0 0 90px 30px rgba(180,15,15,0)');

  // Full intensity standard motion styling
  const fullStyle = CORE.criticalVignetteStyle(1.0, false);
  assert.strictEqual(fullStyle, 'inset 0 0 140px 55px rgba(180,15,15,0.800)');

  // Mid intensity standard motion styling
  const midStyle = CORE.criticalVignetteStyle(0.5, false);
  assert.strictEqual(midStyle, 'inset 0 0 115px 43px rgba(180,15,15,0.625)');

  // Reduced motion styling provides steady moderate opacity
  const reducedStyle = CORE.criticalVignetteStyle(1.0, true);
  assert.strictEqual(reducedStyle, 'inset 0 0 140px 55px rgba(180,15,15,0.600)');

  // Pulse alpha dynamics
  assert.strictEqual(CORE.criticalPulseAlpha(0, 0, false), 0);
  assert.strictEqual(CORE.criticalPulseAlpha(1.0, 0, true), 0.5); // reduced motion steady

  // Sine modulation peaks and troughs at heartbeat frequency
  const peakAlpha = CORE.criticalPulseAlpha(1.0, 1 / (4 * 1.35), false); // sin(pi/2) = 1
  assert.ok(Math.abs(peakAlpha - 0.85) < 1e-4);
  const troughAlpha = CORE.criticalPulseAlpha(1.0, 3 / (4 * 1.35), false); // sin(3pi/2) = -1
  assert.ok(Math.abs(troughAlpha - 0.35) < 1e-4);
});


test('touchPlateLabel, touchTacticalLabel, touchLethalLabel, touchStreakLabel, touchMeleeState, and touchMeleeLabel govern mobile tactical feedback', () => {
  // touchPlateLabel
  assert.strictEqual(CORE.touchPlateLabel(2, true), 'ARMOR');
  assert.strictEqual(CORE.touchPlateLabel(0, true), 'ARMOR');
  assert.strictEqual(CORE.touchPlateLabel(3, false), 'PLT 3');
  assert.strictEqual(CORE.touchPlateLabel(1, false), 'PLT 1');
  assert.strictEqual(CORE.touchPlateLabel(0, false), 'EMPTY');
  assert.strictEqual(CORE.touchPlateLabel(-1, false), 'EMPTY');
  assert.strictEqual(CORE.touchPlateLabel(null, false), 'EMPTY');
  assert.strictEqual(CORE.touchPlateLabel(undefined, false), 'EMPTY');

  // touchTacticalLabel
  assert.strictEqual(CORE.touchTacticalLabel('flash', 2), 'FLASH');
  assert.strictEqual(CORE.touchTacticalLabel('stun', 1), 'STUN');
  assert.strictEqual(CORE.touchTacticalLabel('smoke', 2), 'SMOKE');
  assert.strictEqual(CORE.touchTacticalLabel('other', 1), 'TAC');
  assert.strictEqual(CORE.touchTacticalLabel(null, 1), 'TAC');
  assert.strictEqual(CORE.touchTacticalLabel('flash', 0), 'EMPTY');
  assert.strictEqual(CORE.touchTacticalLabel('stun', -1), 'EMPTY');
  assert.strictEqual(CORE.touchTacticalLabel('smoke', null), 'EMPTY');

  // touchLethalLabel
  assert.strictEqual(CORE.touchLethalLabel('frag', 2, true), 'HOLD');
  assert.strictEqual(CORE.touchLethalLabel('frag', 2, false), 'FRAG');
  assert.strictEqual(CORE.touchLethalLabel('semtex', 1, false), 'SMTX');
  assert.strictEqual(CORE.touchLethalLabel('claymore', 1, false), 'CLAY');
  assert.strictEqual(CORE.touchLethalLabel('unknown', 1, false), 'NADE');
  assert.strictEqual(CORE.touchLethalLabel(null, 1, false), 'NADE');
  assert.strictEqual(CORE.touchLethalLabel('frag', 0, false), 'EMPTY');
  assert.strictEqual(CORE.touchLethalLabel('semtex', -1, false), 'EMPTY');
  assert.strictEqual(CORE.touchLethalLabel('claymore', null, false), 'EMPTY');

  // touchStreakLabel
  assert.strictEqual(CORE.touchStreakLabel('uav', false), 'UAV');
  assert.strictEqual(CORE.touchStreakLabel('airstrike', false), 'AIR');
  assert.strictEqual(CORE.touchStreakLabel('sentry', false), 'TUR');
  assert.strictEqual(CORE.touchStreakLabel(null, true), 'BOX');
  assert.strictEqual(CORE.touchStreakLabel(undefined, true), 'BOX');
  assert.strictEqual(CORE.touchStreakLabel(null, false), 'STRK');
  assert.strictEqual(CORE.touchStreakLabel(undefined, false), 'STRK');
  // fieldChargePct progress label: shown when >= 5% and field not ready
  assert.strictEqual(CORE.touchStreakLabel(null, false, 73.9), '73%');
  assert.strictEqual(CORE.touchStreakLabel(null, false, 5), '5%');
  assert.strictEqual(CORE.touchStreakLabel(null, false, 99.9), '99%');   // floor + cap at 99
  assert.strictEqual(CORE.touchStreakLabel(null, false, 100), '99%');   // floor(100)=100 → capped at 99
  assert.strictEqual(CORE.touchStreakLabel(null, false, 4.9), 'STRK');  // below threshold: silent
  assert.strictEqual(CORE.touchStreakLabel(null, false, 0), 'STRK');
  assert.strictEqual(CORE.touchStreakLabel(null, false, -1), 'STRK');
  // banked streak always wins over charge progress
  assert.strictEqual(CORE.touchStreakLabel('uav', false, 73), 'UAV');
  // field ready always wins over charge progress
  assert.strictEqual(CORE.touchStreakLabel(null, true, 73), 'BOX');


  // touchMeleeState
  assert.strictEqual(CORE.touchMeleeState(true, 0), 'ready');
  assert.strictEqual(CORE.touchMeleeState(false, 0), '');
  assert.strictEqual(CORE.touchMeleeState(true, 0.4), 'cooldown');
  assert.strictEqual(CORE.touchMeleeState(false, 0.4), 'cooldown');

  // touchMeleeLabel
  assert.strictEqual(CORE.touchMeleeLabel(true, 0), 'STRIKE');
  assert.strictEqual(CORE.touchMeleeLabel(false, 0), 'KNIFE');
  assert.strictEqual(CORE.touchMeleeLabel(true, 0.4), 'WAIT');
  assert.strictEqual(CORE.touchMeleeLabel(false, 0.4), 'WAIT');
});


test('touchAdsState and touchJumpState resolve mobile ADS scoped feedback and jump airborne indicator', () => {
  // touchAdsState: '' at hip-fire regardless of weapon type
  assert.strictEqual(CORE.touchAdsState(0, 'SR', 0.82), '');
  assert.strictEqual(CORE.touchAdsState(0, 'AR', 0.82), '');
  assert.strictEqual(CORE.touchAdsState(-1, 'SR', 0.82), '');   // invalid clamped to 0

  // touchAdsState: 'active' for any weapon type during partial ADS below scope threshold
  assert.strictEqual(CORE.touchAdsState(0.5, 'AR', 0.82), 'active');
  assert.strictEqual(CORE.touchAdsState(0.5, 'SMG', 0.82), 'active');
  assert.strictEqual(CORE.touchAdsState(0.5, 'SG', 0.82), 'active');
  assert.strictEqual(CORE.touchAdsState(0.5, 'BR', 0.82), 'active');  // below threshold
  assert.strictEqual(CORE.touchAdsState(0.5, 'SR', 0.82), 'active');  // below threshold

  // touchAdsState: 'scoped' only for SR or BR at or above scope locked threshold
  assert.strictEqual(CORE.touchAdsState(0.82, 'SR', 0.82), 'scoped');
  assert.strictEqual(CORE.touchAdsState(1.0, 'SR', 0.82), 'scoped');
  assert.strictEqual(CORE.touchAdsState(0.82, 'BR', 0.82), 'scoped');
  assert.strictEqual(CORE.touchAdsState(1.0, 'BR', 0.82), 'scoped');

  // touchAdsState: 'active' (not 'scoped') for non-optic weapons even at full ADS
  assert.strictEqual(CORE.touchAdsState(1.0, 'AR', 0.82), 'active');
  assert.strictEqual(CORE.touchAdsState(1.0, 'SMG', 0.82), 'active');
  assert.strictEqual(CORE.touchAdsState(1.0, 'SG', 0.82), 'active');

  // touchAdsState: default threshold 0.82 when scopeLockedThreshold is not a number
  assert.strictEqual(CORE.touchAdsState(0.9, 'SR', undefined), 'scoped');
  assert.strictEqual(CORE.touchAdsState(0.9, 'SR', NaN), 'scoped');

  // touchJumpState: '' when grounded
  assert.strictEqual(CORE.touchJumpState(true), '');

  // touchJumpState: 'airborne' when off the ground
  assert.strictEqual(CORE.touchJumpState(false), 'airborne');
});


test('touchFireState, touchFireLabel, and touchReloadLabel govern mobile combat action button feedback', () => {
  // touchFireState:
  // ready when ammo in mag
  assert.strictEqual(CORE.touchFireState(30, 90, false), 'ready');
  assert.strictEqual(CORE.touchFireState(1, 0, false), 'ready');
  // dry when mag is empty but reserve is available
  assert.strictEqual(CORE.touchFireState(0, 90, false), 'dry');
  assert.strictEqual(CORE.touchFireState(-1, 30, false), 'dry');
  // reloading when reloading regardless of ammo
  assert.strictEqual(CORE.touchFireState(0, 90, true), 'reloading');
  assert.strictEqual(CORE.touchFireState(30, 90, true), 'reloading');
  // empty when both mag and reserve are exhausted
  assert.strictEqual(CORE.touchFireState(0, 0, false), 'empty');
  assert.strictEqual(CORE.touchFireState(-1, 0, false), 'empty');
  assert.strictEqual(CORE.touchFireState(0, -5, false), 'empty');
  assert.strictEqual(CORE.touchFireState(NaN, 0, false), 'empty');

  // touchFireLabel:
  // standard ready
  assert.strictEqual(CORE.touchFireLabel(30, 90, false, false), 'FIRE');
  assert.strictEqual(CORE.touchFireLabel(1, 0, false, false), 'FIRE');
  // ADS+FIRE mode ready
  assert.strictEqual(CORE.touchFireLabel(30, 90, false, true), 'ADS+FIRE');
  // dry (needs reload)
  assert.strictEqual(CORE.touchFireLabel(0, 90, false, false), 'RELOAD');
  assert.strictEqual(CORE.touchFireLabel(0, 90, false, true), 'RELOAD');
  // reloading
  assert.strictEqual(CORE.touchFireLabel(0, 90, true, false), 'RELOAD');
  assert.strictEqual(CORE.touchFireLabel(15, 90, true, true), 'RELOAD');
  // empty
  assert.strictEqual(CORE.touchFireLabel(0, 0, false, false), 'EMPTY');
  assert.strictEqual(CORE.touchFireLabel(0, 0, false, true), 'EMPTY');

  // touchReloadLabel:
  // standard ready with ammo in mag
  assert.strictEqual(CORE.touchReloadLabel(30, 90, false), 'RLD');
  assert.strictEqual(CORE.touchReloadLabel(1, 90, false), 'RLD');
  // urgent reload when mag empty and reserve available
  assert.strictEqual(CORE.touchReloadLabel(0, 90, false), 'RELOAD');
  assert.strictEqual(CORE.touchReloadLabel(-1, 30, false), 'RELOAD');
  // reloading in progress
  assert.strictEqual(CORE.touchReloadLabel(0, 90, true), 'WAIT');
  assert.strictEqual(CORE.touchReloadLabel(15, 90, true), 'WAIT');
  // empty reserve and empty mag
  assert.strictEqual(CORE.touchReloadLabel(0, 0, false), 'EMPTY');
  assert.strictEqual(CORE.touchReloadLabel(0, -5, false), 'EMPTY');
  assert.strictEqual(CORE.touchReloadLabel(NaN, 0, false), 'EMPTY');
});


test('touchUseLabel, touchUseChanged, and syncTouchUseState govern contextual mobile station interaction feedback and change-detection', () => {
  // touchUseLabel:
  // Out of range: 'USE'
  assert.strictEqual(CORE.touchUseLabel(false, true, false, 'armory', 'upgrade'), 'USE');
  assert.strictEqual(CORE.touchUseLabel(false, false, false, '', ''), 'USE');

  // Holding interaction takes top priority when in range:
  assert.strictEqual(CORE.touchUseLabel(true, true, true, 'armory', 'upgrade'), 'HOLD');
  assert.strictEqual(CORE.touchUseLabel(true, true, true, 'door', 'door'), 'HOLD');
  assert.strictEqual(CORE.touchUseLabel(true, true, true, 'plate', 'plate'), 'HOLD');
  assert.strictEqual(CORE.touchUseLabel(true, false, true, 'perk', 'perk'), 'HOLD');

  // Blocked / unaffordable when in range: 'LOCK'
  assert.strictEqual(CORE.touchUseLabel(true, false, false, 'armory', 'locked'), 'LOCK');
  assert.strictEqual(CORE.touchUseLabel(true, false, false, 'door', 'door'), 'LOCK');
  assert.strictEqual(CORE.touchUseLabel(true, false, false, 'plate', 'full'), 'LOCK');
  assert.strictEqual(CORE.touchUseLabel(true, false, false, 'perk', 'blocked'), 'LOCK');

  // Station-specific contextual labels when available:
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'armory', 'upgrade'), 'UPGRADE');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'door', 'door'), 'OPEN');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'plate', 'plate'), 'PLATE');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'perk', 'perk'), 'PERK');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'wall', 'ammo'), 'AMMO');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'wall', 'buy'), 'BUY');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'lethal', 'cycle'), 'CYCLE');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'tactical', 'cycle'), 'CYCLE');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'lethal', 'buy'), 'BUY');

  // touchUseChanged & syncTouchUseState change-detection:
  const cache = { nearStation: false, canAfford: false, isHolding: false, stationKind: '', action: '' };
  assert.strictEqual(CORE.touchUseChanged(null, false, false, false, '', ''), true);
  assert.strictEqual(CORE.touchUseChanged(cache, false, false, false, '', ''), false);
  assert.strictEqual(CORE.touchUseChanged(cache, true, false, false, 'armory', 'upgrade'), true);

  // Sync updates cache in-place without reallocation:
  const synced = CORE.syncTouchUseState(cache, true, true, false, 'armory', 'upgrade');
  assert.strictEqual(synced, cache);
  assert.strictEqual(cache.nearStation, true);
  assert.strictEqual(cache.canAfford, true);
  assert.strictEqual(cache.isHolding, false);
  assert.strictEqual(cache.stationKind, 'armory');
  assert.strictEqual(cache.action, 'upgrade');

  // Same state reports no change:
  assert.strictEqual(CORE.touchUseChanged(cache, true, true, false, 'armory', 'upgrade'), false);

  // Transition to holding:
  assert.strictEqual(CORE.touchUseChanged(cache, true, true, true, 'armory', 'upgrade'), true);
  CORE.syncTouchUseState(cache, true, true, true, 'armory', 'upgrade');
  assert.strictEqual(cache.isHolding, true);
  assert.strictEqual(CORE.touchUseChanged(cache, true, true, true, 'armory', 'upgrade'), false);
});


test('touchJumpState, touchJumpLabel, touchAdsState, touchAdsLabel, touch change detection, and mobile steady aim govern mobile UI polish', () => {
  // 1) touchJumpState
  assert.strictEqual(CORE.touchJumpState(true), '');
  assert.strictEqual(CORE.touchJumpState(false), 'airborne');
  assert.strictEqual(CORE.touchJumpState(true, true, false, false, false), 'boost');
  assert.strictEqual(CORE.touchJumpState(false, true, false, false, false), 'boost');
  assert.strictEqual(CORE.touchJumpState(false, false, true, false, false), 'mantle');
  assert.strictEqual(CORE.touchJumpState(true, false, false, true, false), 'locked');
  assert.strictEqual(CORE.touchJumpState(true, false, false, false, true), 'locked');
  assert.strictEqual(CORE.touchJumpState(true, false, false, false, false), '');

  // 2) touchJumpLabel
  assert.strictEqual(CORE.touchJumpLabel('locked', false), 'LOCK');
  assert.strictEqual(CORE.touchJumpLabel('mantle', false), 'CLIMB');
  assert.strictEqual(CORE.touchJumpLabel('boost', false), 'BOOST');
  assert.strictEqual(CORE.touchJumpLabel('airborne', false), 'AIR');
  assert.strictEqual(CORE.touchJumpLabel('', true), 'STAND');
  assert.strictEqual(CORE.touchJumpLabel('', false), 'JUMP');

  // 3) touchJumpChanged & syncTouchJumpState
  const jumpCache = { jumpState: '', jumpLabel: 'JUMP' };
  assert.strictEqual(CORE.touchJumpChanged(null, '', 'JUMP'), true);
  assert.strictEqual(CORE.touchJumpChanged(jumpCache, '', 'JUMP'), false);
  assert.strictEqual(CORE.touchJumpChanged(jumpCache, 'boost', 'BOOST'), true);
  const syncedJump = CORE.syncTouchJumpState(jumpCache, 'boost', 'BOOST');
  assert.strictEqual(syncedJump, jumpCache);
  assert.strictEqual(jumpCache.jumpState, 'boost');
  assert.strictEqual(jumpCache.jumpLabel, 'BOOST');
  assert.strictEqual(CORE.touchJumpChanged(jumpCache, 'boost', 'BOOST'), false);

  // 4) touchAdsState
  assert.strictEqual(CORE.touchAdsState(0, 'SR', 0.82, false), '');
  assert.strictEqual(CORE.touchAdsState(0.5, 'SR', 0.82, false), 'active');
  assert.strictEqual(CORE.touchAdsState(0.85, 'SR', 0.82, false), 'scoped');
  assert.strictEqual(CORE.touchAdsState(0.85, 'SR', 0.82, true), 'steady');
  assert.strictEqual(CORE.touchAdsState(0.85, 'BR', 0.82, false), 'scoped');
  assert.strictEqual(CORE.touchAdsState(0.85, 'AR', 0.82, true), 'active');
  assert.strictEqual(CORE.touchAdsState(0.85, 'SR', undefined, true), 'steady');

  // 5) touchAdsLabel
  assert.strictEqual(CORE.touchAdsLabel('steady', 'SR', 2.0), 'STEADY');
  assert.strictEqual(CORE.touchAdsLabel('scoped', 'SR', 2.0), 'SCOPE');
  assert.strictEqual(CORE.touchAdsLabel('scoped', 'SR', 0), 'WAIT');
  assert.strictEqual(CORE.touchAdsLabel('scoped', 'SR', -0.5), 'WAIT');
  assert.strictEqual(CORE.touchAdsLabel('active', 'AR', 0), 'AIM');
  assert.strictEqual(CORE.touchAdsLabel('', '', 0), 'ADS');

  // 6) touchAdsChanged & syncTouchAdsState
  const adsCache = { adsState: '', adsLabel: 'ADS' };
  assert.strictEqual(CORE.touchAdsChanged(null, '', 'ADS'), true);
  assert.strictEqual(CORE.touchAdsChanged(adsCache, '', 'ADS'), false);
  assert.strictEqual(CORE.touchAdsChanged(adsCache, 'scoped', 'SCOPE'), true);
  const syncedAds = CORE.syncTouchAdsState(adsCache, 'scoped', 'SCOPE');
  assert.strictEqual(syncedAds, adsCache);
  assert.strictEqual(adsCache.adsState, 'scoped');
  assert.strictEqual(adsCache.adsLabel, 'SCOPE');
  assert.strictEqual(CORE.touchAdsChanged(adsCache, 'scoped', 'SCOPE'), false);

  // 7) touchSlideChanged & syncTouchSlideState
  const slideCache = { slideState: '', slideLabel: 'SLIDE' };
  assert.strictEqual(CORE.touchSlideChanged(null, '', 'SLIDE'), true);
  assert.strictEqual(CORE.touchSlideChanged(slideCache, '', 'SLIDE'), false);
  assert.strictEqual(CORE.touchSlideChanged(slideCache, 'sliding', 'SLIDE'), true);
  const syncedSlide = CORE.syncTouchSlideState(slideCache, 'sliding', 'SLIDE');
  assert.strictEqual(syncedSlide, slideCache);
  assert.strictEqual(slideCache.slideState, 'sliding');
  assert.strictEqual(CORE.touchSlideChanged(slideCache, 'sliding', 'SLIDE'), false);

  // 8) touchMeleeChanged & syncTouchMeleeState
  const meleeCache = { meleeState: '', meleeLabel: 'KNIFE' };
  assert.strictEqual(CORE.touchMeleeChanged(null, '', 'KNIFE'), true);
  assert.strictEqual(CORE.touchMeleeChanged(meleeCache, '', 'KNIFE'), false);
  assert.strictEqual(CORE.touchMeleeChanged(meleeCache, 'ready', 'STRIKE'), true);
  const syncedMelee = CORE.syncTouchMeleeState(meleeCache, 'ready', 'STRIKE');
  assert.strictEqual(syncedMelee, meleeCache);
  assert.strictEqual(meleeCache.meleeState, 'ready');
  assert.strictEqual(meleeCache.meleeLabel, 'STRIKE');
  assert.strictEqual(CORE.touchMeleeChanged(meleeCache, 'ready', 'STRIKE'), false);

  // 9) isMobileSteadyAim
  assert.strictEqual(CORE.isMobileSteadyAim(true, 0.85, 'SR', 0, 0), true);
  assert.strictEqual(CORE.isMobileSteadyAim(false, 0.85, 'SR', 0, 0), false);
  assert.strictEqual(CORE.isMobileSteadyAim(true, 0.70, 'SR', 0, 0), false);
  assert.strictEqual(CORE.isMobileSteadyAim(true, 0.85, 'AR', 0, 0), false);
  assert.strictEqual(CORE.isMobileSteadyAim(true, 0.85, 'SR', 0.2, 0), false);
  assert.strictEqual(CORE.isMobileSteadyAim(true, 0.85, 'SR', 0, -0.15), false);
  assert.strictEqual(CORE.isMobileSteadyAim(true, 0.85, 'SR', 0.02, 0.01), true);
});


test('mobile touch action button change-detection, weapon swap cycling, layout clamping, and control labeling rules govern mobile UI polish', () => {
  // 1) Default touch dimensions
  assert.strictEqual(CORE.TOUCH_BUTTON_DEFAULT_SIZE, 56);
  assert.strictEqual(CORE.TOUCH_FIRE_DEFAULT_SIZE, 84);
  assert.strictEqual(CORE.TOUCH_PAUSE_DEFAULT_SIZE, 44);

  // 2) Change-detection for touch fire button
  assert.strictEqual(CORE.touchFireChanged(null, 'ready', 'FIRE'), true);
  assert.strictEqual(CORE.touchFireChanged(undefined, 'ready', 'FIRE'), true);
  const fCache = CORE.syncTouchFireState(null, 'ready', 'FIRE');
  assert.strictEqual(fCache.fireState, 'ready');
  assert.strictEqual(fCache.fireLabel, 'FIRE');
  assert.strictEqual(CORE.touchFireChanged(fCache, 'ready', 'FIRE'), false);
  assert.strictEqual(CORE.touchFireChanged(fCache, 'empty', 'FIRE'), true);
  assert.strictEqual(CORE.touchFireChanged(fCache, 'ready', 'ADS+FIRE'), true);
  const fSync = CORE.syncTouchFireState(fCache, 'dry', 'RELOAD');
  assert.strictEqual(fSync, fCache);
  assert.strictEqual(fCache.fireState, 'dry');
  assert.strictEqual(fCache.fireLabel, 'RELOAD');
  assert.strictEqual(CORE.touchFireChanged(fCache, 'dry', 'RELOAD'), false);

  // 3) Change-detection for touch reload button
  assert.strictEqual(CORE.touchReloadChanged(null, '', 'RLD'), true);
  const rCache = CORE.syncTouchReloadState(null, '', 'RLD');
  assert.strictEqual(rCache.reloadState, '');
  assert.strictEqual(rCache.reloadLabel, 'RLD');
  assert.strictEqual(CORE.touchReloadChanged(rCache, '', 'RLD'), false);
  assert.strictEqual(CORE.touchReloadChanged(rCache, 'urgent', 'RLD'), true);
  assert.strictEqual(CORE.touchReloadChanged(rCache, '', 'RELOAD'), true);
  CORE.syncTouchReloadState(rCache, 'reloading', 'WAIT');
  assert.strictEqual(rCache.reloadState, 'reloading');
  assert.strictEqual(rCache.reloadLabel, 'WAIT');
  assert.strictEqual(CORE.touchReloadChanged(rCache, 'reloading', 'WAIT'), false);

  // 4) Change-detection for touch armor plate button
  assert.strictEqual(CORE.touchPlateChanged(null, 'ready', 'PLATE 2'), true);
  const pCache = CORE.syncTouchPlateState(null, 'ready', 'PLATE 2');
  assert.strictEqual(pCache.plateState, 'ready');
  assert.strictEqual(pCache.plateLabel, 'PLATE 2');
  assert.strictEqual(CORE.touchPlateChanged(pCache, 'ready', 'PLATE 2'), false);
  assert.strictEqual(CORE.touchPlateChanged(pCache, 'urgent', 'PLATE 2'), true);
  assert.strictEqual(CORE.touchPlateChanged(pCache, 'ready', 'PLATE 1'), true);
  CORE.syncTouchPlateState(pCache, 'inserting', 'PLATE 2');
  assert.strictEqual(pCache.plateState, 'inserting');
  assert.strictEqual(CORE.touchPlateChanged(pCache, 'inserting', 'PLATE 2'), false);

  // 5) Change-detection for touch equipment button (lethal / tactical)
  assert.strictEqual(CORE.touchEquipmentChanged(null, 'ready', 'FRAG 2'), true);
  const eCache = CORE.syncTouchEquipmentState(null, 'ready', 'FRAG 2');
  assert.strictEqual(eCache.eqState, 'ready');
  assert.strictEqual(eCache.eqLabel, 'FRAG 2');
  assert.strictEqual(CORE.touchEquipmentChanged(eCache, 'ready', 'FRAG 2'), false);
  assert.strictEqual(CORE.touchEquipmentChanged(eCache, 'charging', 'FRAG 2'), true);
  assert.strictEqual(CORE.touchEquipmentChanged(eCache, 'ready', 'FRAG 1'), true);
  CORE.syncTouchEquipmentState(eCache, 'empty', 'FRAG 0');
  assert.strictEqual(eCache.eqState, 'empty');
  assert.strictEqual(eCache.eqLabel, 'FRAG 0');
  assert.strictEqual(CORE.touchEquipmentChanged(eCache, 'empty', 'FRAG 0'), false);

  // 6) Change-detection for touch streak button
  assert.strictEqual(CORE.touchStreakChanged(null, 'empty', 'STRK'), true);
  const sCache = CORE.syncTouchStreakState(null, 'empty', 'STRK');
  assert.strictEqual(sCache.streakState, 'empty');
  assert.strictEqual(sCache.streakLabel, 'STRK');
  assert.strictEqual(CORE.touchStreakChanged(sCache, 'empty', 'STRK'), false);
  assert.strictEqual(CORE.touchStreakChanged(sCache, 'streak', 'STRK'), true);
  assert.strictEqual(CORE.touchStreakChanged(sCache, 'empty', 'UAV'), true);
  CORE.syncTouchStreakState(sCache, 'field', 'FLD');
  assert.strictEqual(sCache.streakState, 'field');
  assert.strictEqual(sCache.streakLabel, 'FLD');
  assert.strictEqual(CORE.touchStreakChanged(sCache, 'field', 'FLD'), false);

  // 7) Change-detection for touch swap button
  assert.strictEqual(CORE.touchSwapChanged(null, 'empty', 'SWAP'), true);
  const swCache = CORE.syncTouchSwapState(null, 'empty', 'SWAP');
  assert.strictEqual(swCache.swapState, 'empty');
  assert.strictEqual(swCache.swapLabel, 'SWAP');
  assert.strictEqual(CORE.touchSwapChanged(swCache, 'empty', 'SWAP'), false);
  assert.strictEqual(CORE.touchSwapChanged(swCache, 'ready', 'SWAP'), true);
  assert.strictEqual(CORE.touchSwapChanged(swCache, 'empty', 'SMG'), true);
  CORE.syncTouchSwapState(swCache, 'ready', 'SMG');
  assert.strictEqual(swCache.swapState, 'ready');
  assert.strictEqual(swCache.swapLabel, 'SMG');
  assert.strictEqual(CORE.touchSwapChanged(swCache, 'ready', 'SMG'), false);

  // 8) Weapon cycle next slot resolution
  assert.strictEqual(CORE.touchSwapNextSlot(0, null), -1);
  assert.strictEqual(CORE.touchSwapNextSlot(0, []), -1);
  assert.strictEqual(CORE.touchSwapNextSlot(0, [0]), -1);
  assert.strictEqual(CORE.touchSwapNextSlot(0, [0, -1]), -1);
  assert.strictEqual(CORE.touchSwapNextSlot(0, [0, 1]), 1);
  assert.strictEqual(CORE.touchSwapNextSlot(1, [0, 1]), 0);
  // Handles 3-slot loadouts (e.g. primary in slot 0, sniper in slot 2)
  assert.strictEqual(CORE.touchSwapNextSlot(0, [0, -1, 3]), 2);
  assert.strictEqual(CORE.touchSwapNextSlot(2, [0, -1, 3]), 0);
  assert.strictEqual(CORE.touchSwapNextSlot(0, [0, 1, 2]), 1);
  assert.strictEqual(CORE.touchSwapNextSlot(1, [0, 1, 2]), 2);
  assert.strictEqual(CORE.touchSwapNextSlot(2, [0, 1, 2]), 0);

  // 9) Touch control human-readable labels for layout editor
  assert.strictEqual(CORE.touchControlName('tbtn-fire'), 'FIRE');
  assert.strictEqual(CORE.touchControlName('tbtn-ads'), 'ADS');
  assert.strictEqual(CORE.touchControlName('tbtn-jump'), 'JUMP');
  assert.strictEqual(CORE.touchControlName('tbtn-slide'), 'SLIDE');
  assert.strictEqual(CORE.touchControlName('tbtn-reload'), 'RELOAD');
  assert.strictEqual(CORE.touchControlName('tbtn-nade'), 'LETHAL');
  assert.strictEqual(CORE.touchControlName('tbtn-swap'), 'SWAP');
  assert.strictEqual(CORE.touchControlName('tbtn-melee'), 'MELEE');
  assert.strictEqual(CORE.touchControlName('tbtn-use'), 'USE');
  assert.strictEqual(CORE.touchControlName('tbtn-plate'), 'ARMOR');
  assert.strictEqual(CORE.touchControlName('tbtn-tactical'), 'TACTICAL');
  assert.strictEqual(CORE.touchControlName('tbtn-streak'), 'STREAK');
  assert.strictEqual(CORE.touchControlName('tbtn-pause'), 'PAUSE');
  assert.strictEqual(CORE.touchControlName('joy-base'), 'JOYSTICK');
  assert.strictEqual(CORE.touchControlName(null), 'CONTROL');
  assert.strictEqual(CORE.touchControlName(undefined), 'CONTROL');

  // 9b) Touch editor control label formatting with optional pixel size
  assert.strictEqual(CORE.touchEditorControlLabel('tbtn-fire', 84), 'FIRE (84px)');
  assert.strictEqual(CORE.touchEditorControlLabel('tbtn-ads', 56), 'ADS (56px)');
  assert.strictEqual(CORE.touchEditorControlLabel('joy-base', 112), 'JOYSTICK (112px)');
  assert.strictEqual(CORE.touchEditorControlLabel('tbtn-custom', 72), 'CUSTOM (72px)');
  assert.strictEqual(CORE.touchEditorControlLabel('tbtn-fire'), 'FIRE');
  assert.strictEqual(CORE.touchEditorControlLabel('tbtn-fire', 0), 'FIRE');
  assert.strictEqual(CORE.touchEditorControlLabel('tbtn-fire', -10), 'FIRE');
  assert.strictEqual(CORE.touchEditorControlLabel('tbtn-fire', NaN), 'FIRE');
  assert.strictEqual(CORE.touchEditorControlLabel(null), 'Select a button');
  assert.strictEqual(CORE.touchEditorControlLabel(''), 'Select a button');
  assert.strictEqual(CORE.touchEditorControlLabel(undefined), 'Select a button');

  // 10) Layout editor boundary clamping
  // Element size 56px in 1000px viewport: maxPct = 100 - (56/1000 * 100) = 94.4%
  // Centered touch at x=500: targetPct = (500 - 28) / 1000 * 100 = 47.2%
  assert.ok(Math.abs(CORE.touchLayoutClampPercent(500, 56, 1000) - 47.2) < 1e-4);
  // Touch off-screen to left: clamped to 0%
  assert.strictEqual(CORE.touchLayoutClampPercent(-50, 56, 1000), 0);
  assert.strictEqual(CORE.touchLayoutClampPercent(20, 56, 1000), 0);
  // Touch off-screen to right: clamped to maxPct
  assert.ok(Math.abs(CORE.touchLayoutClampPercent(1050, 56, 1000) - 94.4) < 1e-4);
  // Zero / negative viewport dimension fallback
  assert.strictEqual(CORE.touchLayoutClampPercent(50, 56, 0), 0);
  assert.strictEqual(CORE.touchLayoutClampPercent(50, 56, -100), 0);
});


test('mobile touch layout sanitization, look delta clamping, pause/gameplay gating & empty control state rules (v121 mobile UI polish)', () => {
  // 1. Constants
  assert.strictEqual(CORE.TOUCH_MIN_CONTROL_SIZE, 44);
  assert.strictEqual(CORE.TOUCH_MAX_CONTROL_SIZE, 150);
  assert.strictEqual(CORE.TOUCH_DEFAULT_CONTROL_SIZE, 72);
  assert.strictEqual(CORE.TOUCH_MAX_LOOK_DELTA, 180);

  // 2. clampTouchControlSize
  assert.strictEqual(CORE.clampTouchControlSize(72), 72);
  assert.strictEqual(CORE.clampTouchControlSize(20), 44);   // clamped to min
  assert.strictEqual(CORE.clampTouchControlSize(200), 150); // clamped to max
  assert.strictEqual(CORE.clampTouchControlSize('invalid'), 72);
  assert.strictEqual(CORE.clampTouchControlSize(NaN), 72);
  assert.strictEqual(CORE.clampTouchControlSize(84.4), 84); // rounded

  // 3. clampTouchLayoutCoord
  assert.strictEqual(CORE.clampTouchLayoutCoord(50.123), 50.12);
  assert.strictEqual(CORE.clampTouchLayoutCoord(-10), 0);
  assert.strictEqual(CORE.clampTouchLayoutCoord(120), 100);
  assert.strictEqual(CORE.clampTouchLayoutCoord(NaN), 0);
  assert.strictEqual(CORE.clampTouchLayoutCoord(65, 80), 65);
  assert.strictEqual(CORE.clampTouchLayoutCoord(95, 80), 80);

  // 4. sanitizeTouchLayoutPosition
  assert.strictEqual(CORE.sanitizeTouchLayoutPosition(null), null);
  assert.strictEqual(CORE.sanitizeTouchLayoutPosition('not an object'), null);
  assert.strictEqual(CORE.sanitizeTouchLayoutPosition({}), null);
  const posOk = CORE.sanitizeTouchLayoutPosition({ left: 30, top: 40, size: 84 });
  assert.deepStrictEqual(posOk, { left: 30, top: 40, size: 84 });
  const posClamped = CORE.sanitizeTouchLayoutPosition({ left: -5, top: 110, size: 25 });
  assert.deepStrictEqual(posClamped, { left: 0, top: 100, size: 44 });

  // 5. sanitizeTouchLayout
  assert.deepStrictEqual(CORE.sanitizeTouchLayout(null), {});
  assert.deepStrictEqual(CORE.sanitizeTouchLayout({}), {});
  const rawDict = {
    'tbtn-fire': { left: 60, top: 70, size: 90 },
    'joy-base': { left: 10, top: 80, size: 112 },
    'tbtn-custom': { left: 15, top: 25, size: 56 },
    'invalid-element': { left: 50, top: 50, size: 50 }
  };
  const sanitizedDict = CORE.sanitizeTouchLayout(rawDict);
  assert.ok(sanitizedDict['tbtn-fire']);
  assert.ok(sanitizedDict['joy-base']);
  assert.ok(sanitizedDict['tbtn-custom']);
  assert.strictEqual(sanitizedDict['invalid-element'], undefined);
  assert.strictEqual(sanitizedDict['tbtn-fire'].size, 90);

  // 6. isTouchGameplayEnabled
  assert.strictEqual(CORE.isTouchGameplayEnabled(true, false, false, false), true);
  assert.strictEqual(CORE.isTouchGameplayEnabled(false, false, false, false), false); // not started
  assert.strictEqual(CORE.isTouchGameplayEnabled(true, true, false, false), false);  // paused
  assert.strictEqual(CORE.isTouchGameplayEnabled(true, false, true, false), false);  // dead
  assert.strictEqual(CORE.isTouchGameplayEnabled(true, false, false, true), false);  // touch editing

  // 7. canTouchPause
  assert.strictEqual(CORE.canTouchPause(true, false, false, false), true);
  assert.strictEqual(CORE.canTouchPause(false, false, false, false), false); // not started
  assert.strictEqual(CORE.canTouchPause(true, true, false, false), false);   // already paused
  assert.strictEqual(CORE.canTouchPause(true, false, true, false), false);   // dead
  assert.strictEqual(CORE.canTouchPause(true, false, false, true), false);   // touch editing

  // 8. touchLookDelta
  assert.strictEqual(CORE.touchLookDelta(100, 80, 1.0), 20);
  assert.strictEqual(CORE.touchLookDelta(100, 80, 1.5), 30);
  assert.strictEqual(CORE.touchLookDelta(300, 50, 1.0, 180), 180);   // clamped max
  assert.strictEqual(CORE.touchLookDelta(50, 300, 1.0, 180), -180);  // clamped min
  assert.strictEqual(CORE.touchLookDelta(NaN, 50), 0);
  assert.strictEqual(CORE.touchLookDelta(50, null), 0);

  // 9. isTouchControlEmpty
  assert.strictEqual(CORE.isTouchControlEmpty('empty'), true);
  assert.strictEqual(CORE.isTouchControlEmpty('cooldown'), true);
  assert.strictEqual(CORE.isTouchControlEmpty('locked'), true);
  assert.strictEqual(CORE.isTouchControlEmpty('ready'), false);
  assert.strictEqual(CORE.isTouchControlEmpty('streak'), false);
  assert.strictEqual(CORE.isTouchControlEmpty('field'), false);
  assert.strictEqual(CORE.isTouchControlEmpty('urgent'), false);
  assert.strictEqual(CORE.isTouchControlEmpty(''), false);
});


// ============================================================================
// Phase 126 — Mobile UI polish (v126 mobile UI polish)
// ============================================================================
test('v126 mobile UI polish: downed control gating, pause button feedback, editor selection, and streak HUD alignment', () => {
  // 1. Downed stance slide / crouch button gating
  assert.strictEqual(CORE.touchSlideState(false, true, false, true), 'locked');
  assert.strictEqual(CORE.touchSlideState(true, false, false, true), 'locked');
  assert.strictEqual(CORE.touchSlideState(false, false, true, true), 'locked');
  // Backwards compatibility: when isDowned is falsy/omitted, previous behavior preserved
  assert.strictEqual(CORE.touchSlideState(false, true, false), 'crouch');
  assert.strictEqual(CORE.touchSlideState(true, false, false), 'sliding');
  assert.strictEqual(CORE.touchSlideState(false, false, true), 'sprint');

  assert.strictEqual(CORE.touchSlideLabel(false, true, true), 'CRAWL');
  assert.strictEqual(CORE.touchSlideLabel(true, false, true), 'CRAWL');
  // Backwards compatibility
  assert.strictEqual(CORE.touchSlideLabel(false, true), 'STAND');
  assert.strictEqual(CORE.touchSlideLabel(true, false), 'SLIDE');
  assert.strictEqual(CORE.touchSlideLabel(false, false), 'SLIDE');

  // 2. Downed armor plate button gating
  assert.strictEqual(CORE.touchPlateState(3, 0, 50, false, true), 'locked');
  assert.strictEqual(CORE.touchPlateState(2, 20, 50, false, true), 'locked');
  // Backwards compatibility
  assert.strictEqual(CORE.touchPlateState(3, 0, 50, false), 'urgent');
  assert.strictEqual(CORE.touchPlateState(3, 30, 50, false), 'ready');
  assert.strictEqual(CORE.touchPlateState(0, 0, 50, false), 'empty');

  assert.strictEqual(CORE.touchPlateLabel(3, false, true), 'LOCKED');
  // Backwards compatibility
  assert.strictEqual(CORE.touchPlateLabel(3, false), 'PLT 3');
  assert.strictEqual(CORE.touchPlateLabel(3, true), 'ARMOR');
  assert.strictEqual(CORE.touchPlateLabel(0, false), 'EMPTY');

  // 3. Melee attack eligibility and downed melee gating
  assert.strictEqual(CORE.canPlayerMelee(false, false, 0), true);
  assert.strictEqual(CORE.canPlayerMelee(true, false, 0), false);  // dead
  assert.strictEqual(CORE.canPlayerMelee(false, true, 0), false);  // downed
  assert.strictEqual(CORE.canPlayerMelee(false, false, 0.4), false); // cooldown

  assert.strictEqual(CORE.touchMeleeState(true, 0, true), 'locked');
  assert.strictEqual(CORE.touchMeleeState(false, 0, true), 'locked');
  // Backwards compatibility
  assert.strictEqual(CORE.touchMeleeState(true, 0), 'ready');
  assert.strictEqual(CORE.touchMeleeState(false, 0.3), 'cooldown');
  assert.strictEqual(CORE.touchMeleeState(false, 0), '');

  assert.strictEqual(CORE.touchMeleeLabel(true, 0, true), 'LOCKED');
  assert.strictEqual(CORE.touchMeleeLabel(false, 0, true), 'LOCKED');
  // Backwards compatibility
  assert.strictEqual(CORE.touchMeleeLabel(true, 0), 'STRIKE');
  assert.strictEqual(CORE.touchMeleeLabel(false, 0.3), 'WAIT');
  assert.strictEqual(CORE.touchMeleeLabel(false, 0), 'KNIFE');

  // 4. Pause button state, label, and change detection
  assert.strictEqual(CORE.touchPauseState(true, false, false, false), 'ready');
  assert.strictEqual(CORE.touchPauseState(true, true, false, false), 'paused');
  assert.strictEqual(CORE.touchPauseState(true, false, true, false), 'dead');
  assert.strictEqual(CORE.touchPauseState(true, false, false, true), 'editing');
  assert.strictEqual(CORE.touchPauseState(false, false, false, false), 'empty');

  assert.strictEqual(CORE.touchPauseLabel('ready'), 'II');
  assert.strictEqual(CORE.touchPauseLabel('paused'), 'PLAY');
  assert.strictEqual(CORE.touchPauseLabel('editing'), 'EDIT');
  assert.strictEqual(CORE.touchPauseLabel('dead'), '--');
  assert.strictEqual(CORE.touchPauseLabel('empty'), '--');

  assert.strictEqual(CORE.touchPauseChanged(null, 'ready', 'II'), true);
  const pauseCache = { state: 'ready', label: 'II' };
  assert.strictEqual(CORE.touchPauseChanged(pauseCache, 'ready', 'II'), false);
  assert.strictEqual(CORE.touchPauseChanged(pauseCache, 'paused', 'PLAY'), true);
  CORE.syncTouchPauseState(pauseCache, 'paused', 'PLAY');
  assert.strictEqual(pauseCache.state, 'paused');
  assert.strictEqual(pauseCache.label, 'PLAY');

  // 5. Touch editor control selection
  assert.strictEqual(CORE.isTouchControlSelected('tbtn-fire', 'tbtn-fire'), true);
  assert.strictEqual(CORE.isTouchControlSelected('tbtn-fire', 'tbtn-ads'), false);
  assert.strictEqual(CORE.isTouchControlSelected('', 'tbtn-fire'), false);
  assert.strictEqual(CORE.isTouchControlSelected(null, 'tbtn-fire'), false);

  // 6. Streak HUD safe area & layout alignment
  assert.deepStrictEqual(CORE.streakHudPosition(false, false), {
    top: '134px', side: 'right', inset: '30px'
  });
  assert.deepStrictEqual(CORE.streakHudPosition(true, false), {
    top: 'calc(96px + var(--sa-t))', side: 'right', inset: 'calc(16px + var(--sa-r))'
  });
  assert.deepStrictEqual(CORE.streakHudPosition(true, true), {
    top: 'calc(96px + var(--sa-t))', side: 'left', inset: 'calc(16px + var(--sa-l))'
  });

  // 7. Joystick locomotion tiers (both 4-arg and 2-arg distance/downed signatures)
  assert.strictEqual(CORE.joystickMoveSpeedTier(0, 0, false, true), 'crawl');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0, 0.9, true, false), 'sprint');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0.4, 0.3, false, false), 'walk');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0, 0, false, false), 'idle');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0.5, true), 'crawl');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0.8, false), 'sprint');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0.5, false), 'walk');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0.05, false), 'idle');

  assert.strictEqual(CORE.joystickIndicatorClass('crawl'), 'crawl');
  assert.strictEqual(CORE.joystickIndicatorClass('sprint'), 'sprint');
  assert.strictEqual(CORE.joystickIndicatorClass('walk'), 'walk');
  assert.strictEqual(CORE.joystickIndicatorClass('idle'), '');
});


test('v131 mobile UI polish: downed equipment, streaks, and station lockout gating rules', () => {
  // 1. Player capability gating during downed state
  assert.strictEqual(CORE.canPlayerThrowEquipment(false, true, 2, 0), false);
  assert.strictEqual(CORE.canPlayerThrowEquipment(false, false, 2, 0), true);
  assert.strictEqual(CORE.canPlayerThrowEquipment(false, false, 0, 0), false);
  assert.strictEqual(CORE.canPlayerThrowEquipment(false, false, 2, 1.5), false);
  assert.strictEqual(CORE.canPlayerThrowEquipment(true, false, 2, 0), false);

  assert.strictEqual(CORE.canPlayerUseStreak(false, true, 1), false);
  assert.strictEqual(CORE.canPlayerUseStreak(false, false, 1), true);
  assert.strictEqual(CORE.canPlayerUseStreak(false, false, 0), false);
  assert.strictEqual(CORE.canPlayerUseStreak(true, false, 1), false);

  assert.strictEqual(CORE.canPlayerUseFieldUpgrade(false, true, 100, 100), false);
  assert.strictEqual(CORE.canPlayerUseFieldUpgrade(false, false, 100, 100), true);
  assert.strictEqual(CORE.canPlayerUseFieldUpgrade(false, false, 50, 100), false);
  assert.strictEqual(CORE.canPlayerUseFieldUpgrade(true, false, 100, 100), false);

  assert.strictEqual(CORE.canPlayerInteractStation(false, true, true), false);
  assert.strictEqual(CORE.canPlayerInteractStation(false, false, true), true);
  assert.strictEqual(CORE.canPlayerInteractStation(false, false, false), false);
  assert.strictEqual(CORE.canPlayerInteractStation(true, false, true), false);

  // 2. Mobile touch equipment button state & label
  assert.strictEqual(CORE.touchEquipmentState(2, false, true), 'locked');
  assert.strictEqual(CORE.touchEquipmentState(2, true, true), 'locked');
  assert.strictEqual(CORE.touchEquipmentState(2, false, false), 'ready');
  assert.strictEqual(CORE.touchEquipmentState(0, false, false), 'empty');
  assert.strictEqual(CORE.touchEquipmentState(2, true, false), 'charging');

  assert.strictEqual(CORE.touchLethalLabel('frag', 2, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchLethalLabel('frag', 2, false, false), 'FRAG');
  assert.strictEqual(CORE.touchLethalLabel('semtex', 2, false, false), 'SMTX');
  assert.strictEqual(CORE.touchLethalLabel('claymore', 2, false, false), 'CLAY');
  assert.strictEqual(CORE.touchLethalLabel('frag', 0, false, false), 'EMPTY');
  assert.strictEqual(CORE.touchLethalLabel('frag', 2, true, false), 'HOLD');

  assert.strictEqual(CORE.touchTacticalLabel('flash', 2, true), 'LOCKED');
  assert.strictEqual(CORE.touchTacticalLabel('flash', 2, false), 'FLASH');
  assert.strictEqual(CORE.touchTacticalLabel('stun', 2, false), 'STUN');
  assert.strictEqual(CORE.touchTacticalLabel('smoke', 2, false), 'SMOKE');
  assert.strictEqual(CORE.touchTacticalLabel('flash', 0, false), 'EMPTY');

  // 3. Mobile touch streak button state & label
  assert.strictEqual(CORE.touchStreakState(true, false, true), 'locked');
  assert.strictEqual(CORE.touchStreakState(false, true, true), 'locked');
  assert.strictEqual(CORE.touchStreakState(true, false, false), 'streak');
  assert.strictEqual(CORE.touchStreakState(false, true, false), 'field');
  assert.strictEqual(CORE.touchStreakState(false, false, false), 'empty');

  assert.strictEqual(CORE.touchStreakLabel('uav', false, 0, true), 'LOCKED');
  assert.strictEqual(CORE.touchStreakLabel('uav', false, 0, false), 'UAV');
  assert.strictEqual(CORE.touchStreakLabel('airstrike', false, 0, false), 'AIR');
  assert.strictEqual(CORE.touchStreakLabel('sentry', false, 0, false), 'TUR');
  assert.strictEqual(CORE.touchStreakLabel(null, true, 0, false), 'BOX');
  assert.strictEqual(CORE.touchStreakLabel(null, false, 75, false), '75%');
  assert.strictEqual(CORE.touchStreakLabel(null, false, 0, false), 'STRK');

  // 4. Mobile touch station USE button state & label
  assert.strictEqual(CORE.touchUseState(true, true, false, true), 'locked');
  assert.strictEqual(CORE.touchUseState(true, true, false, false), 'ready');
  assert.strictEqual(CORE.touchUseState(true, false, false, false), 'blocked');
  assert.strictEqual(CORE.touchUseState(true, true, true, false), 'holding');
  assert.strictEqual(CORE.touchUseState(false, true, false, false), 'empty');

  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'armory', 'upgrade', true), 'LOCKED');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'armory', 'upgrade', false), 'UPGRADE');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'door', 'door', false), 'OPEN');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'plate', 'plate', false), 'PLATE');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'perk', 'perk', false), 'PERK');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'wall', 'ammo', false), 'AMMO');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'wall', 'buy', false), 'BUY');
  assert.strictEqual(CORE.touchUseLabel(true, false, false, 'wall', 'buy', false), 'LOCK');
  assert.strictEqual(CORE.touchUseLabel(true, true, true, 'wall', 'buy', false), 'HOLD');
  assert.strictEqual(CORE.touchUseLabel(false, true, false, 'wall', 'buy', false), 'USE');

  // 5. Change detection for touch USE button with isDowned
  const useInit = { nearStation: null, canAfford: null, isHolding: null, stationKind: null, action: null, isDowned: null };
  assert.strictEqual(CORE.touchUseChanged(useInit, true, true, false, 'wall', 'buy', true), true);
  CORE.syncTouchUseState(useInit, true, true, false, 'wall', 'buy', true);
  assert.strictEqual(useInit.isDowned, true);
  assert.strictEqual(CORE.touchUseChanged(useInit, true, true, false, 'wall', 'buy', true), false);
  assert.strictEqual(CORE.touchUseChanged(useInit, true, true, false, 'wall', 'buy', false), true);
});


test('v136 mobile UI polish rules: downed weapon swap, ADS lockout gating, and reload state rules', () => {
  // 1. Pure player capability gating
  assert.strictEqual(CORE.canPlayerSwitchWeapon(false, false, false), true);
  assert.strictEqual(CORE.canPlayerSwitchWeapon(true, false, false), false);
  assert.strictEqual(CORE.canPlayerSwitchWeapon(false, true, false), false);
  assert.strictEqual(CORE.canPlayerSwitchWeapon(false, false, true), false);

  assert.strictEqual(CORE.canPlayerAds(false, false, false), true);
  assert.strictEqual(CORE.canPlayerAds(true, false, false), false);
  assert.strictEqual(CORE.canPlayerAds(false, true, false), false);
  assert.strictEqual(CORE.canPlayerAds(false, false, true), false);

  // 2. Mobile touch weapon swap button state & label
  const wList = [{ type: 'AR' }, { type: 'SMG' }];
  assert.strictEqual(CORE.touchSwapState(0, [0, 1], false, true), 'locked');
  assert.strictEqual(CORE.touchSwapState(0, [0, 1], false, false), 'ready');
  assert.strictEqual(CORE.touchSwapState(0, [0, -1], false, false), 'empty');
  assert.strictEqual(CORE.touchSwapState(0, [0, 1], true, false), 'switching');

  assert.strictEqual(CORE.touchSwapLabel(0, [0, 1], wList, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 1], wList, false, false), 'SMG');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 1], wList, true, false), 'DRAW');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, -1], wList, false, false), 'SWAP');

  // 3. Mobile touch ADS button state & label
  assert.strictEqual(CORE.touchAdsState(1.0, 'AR', 0.82, false, true), 'locked');
  assert.strictEqual(CORE.touchAdsState(1.0, 'AR', 0.82, false, false), 'active');
  assert.strictEqual(CORE.touchAdsState(1.0, 'SR', 0.82, false, false), 'scoped');
  assert.strictEqual(CORE.touchAdsState(1.0, 'SR', 0.82, true, false), 'steady');
  assert.strictEqual(CORE.touchAdsState(0, 'AR', 0.82, false, false), '');

  assert.strictEqual(CORE.touchAdsLabel('locked', 'AR', 0, true), 'LOCKED');
  assert.strictEqual(CORE.touchAdsLabel('active', 'AR', 0, false), 'AIM');
  assert.strictEqual(CORE.touchAdsLabel('scoped', 'SR', 2.0, false), 'SCOPE');
  assert.strictEqual(CORE.touchAdsLabel('scoped', 'SR', 0, false), 'WAIT');
  assert.strictEqual(CORE.touchAdsLabel('steady', 'SR', 2.0, false), 'STEADY');
  assert.strictEqual(CORE.touchAdsLabel('', 'AR', 0, false), 'ADS');

  // 4. Mobile touch reload button state rules
  assert.strictEqual(CORE.touchReloadState(0, 0, false), '');
  assert.strictEqual(CORE.touchReloadState(0, 60, false), 'urgent');
  assert.strictEqual(CORE.touchReloadState(15, 60, true), 'reloading');
  assert.strictEqual(CORE.touchReloadState(30, 60, false), '');
});


test('v141 mobile UI polish: dead-state button lockout gating and action capability rules', () => {
  // 1. Pure player firing eligibility
  assert.strictEqual(CORE.canPlayerFire(false, false, false, 30), true);
  assert.strictEqual(CORE.canPlayerFire(true, false, false, 30), false);
  assert.strictEqual(CORE.canPlayerFire(false, true, false, 30), false);
  assert.strictEqual(CORE.canPlayerFire(false, false, true, 30), false);
  assert.strictEqual(CORE.canPlayerFire(false, false, false, 0), false);
  assert.strictEqual(CORE.canPlayerFire(false, false, false, -5), false);
  assert.strictEqual(CORE.canPlayerFire(false, false, false, NaN), false);

  // 2. Pure player reloading eligibility
  assert.strictEqual(CORE.canPlayerReload(false, false, 15, 30, 90), true);
  assert.strictEqual(CORE.canPlayerReload(true, false, 15, 30, 90), false);
  assert.strictEqual(CORE.canPlayerReload(false, true, 15, 30, 90), false);
  assert.strictEqual(CORE.canPlayerReload(false, false, 30, 30, 90), false);
  assert.strictEqual(CORE.canPlayerReload(false, false, 15, 30, 0), false);
  assert.strictEqual(CORE.canPlayerReload(false, false, 15, 0, 90), false);

  // 3. Mobile touch fire & reload dead-state lockout
  assert.strictEqual(CORE.touchFireState(30, 90, false, true), 'locked');
  assert.strictEqual(CORE.touchFireState(30, 90, false, false), 'ready');
  assert.strictEqual(CORE.touchFireState(0, 0, false, false), 'empty');
  assert.strictEqual(CORE.touchFireLabel(30, 90, false, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchFireLabel(30, 90, false, false, false), 'FIRE');
  assert.strictEqual(CORE.touchFireLabel(30, 90, false, true, false), 'ADS+FIRE');

  assert.strictEqual(CORE.touchReloadState(15, 90, false, true), 'locked');
  assert.strictEqual(CORE.touchReloadState(0, 90, false, false), 'urgent');
  assert.strictEqual(CORE.touchReloadState(30, 90, false, false), '');
  assert.strictEqual(CORE.touchReloadLabel(15, 90, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchReloadLabel(30, 90, false, false), 'RLD');
  assert.strictEqual(CORE.touchReloadLabel(0, 90, false, false), 'RELOAD');

  // 4. Movement and melee dead-state lockout
  assert.strictEqual(CORE.touchJumpState(true, false, false, false, 0, true), 'locked');
  assert.strictEqual(CORE.touchJumpLabel('locked', false, true), 'LOCK');
  assert.strictEqual(CORE.touchSlideState(false, false, false, false, true), 'locked');
  assert.strictEqual(CORE.touchSlideLabel(false, false, false, true), 'LOCK');
  assert.strictEqual(CORE.touchMeleeState(true, 0, false, true), 'locked');
  assert.strictEqual(CORE.touchMeleeLabel(true, 0, false, true), 'LOCKED');
});


test('v146 mobile UI polish: universal dead-state tactical, equipment, streak, and station button lockout gating', () => {
  // 1. Armor plate dead-state lockout
  assert.strictEqual(CORE.touchPlateState(3, 0, 50, false, false, true), 'locked');
  assert.strictEqual(CORE.touchPlateState(3, 0, 50, false, false, false), 'urgent');
  assert.strictEqual(CORE.touchPlateState(3, 40, 50, false, false, true), 'locked');
  assert.strictEqual(CORE.touchPlateState(3, 40, 50, false, false, false), 'ready');
  assert.strictEqual(CORE.touchPlateLabel(3, false, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchPlateLabel(3, false, false, false), 'PLT 3');

  // 2. Lethal & tactical equipment dead-state lockout
  assert.strictEqual(CORE.touchEquipmentState(2, false, false, true), 'locked');
  assert.strictEqual(CORE.touchEquipmentState(2, false, false, false), 'ready');
  assert.strictEqual(CORE.touchEquipmentState(0, false, false, true), 'locked');
  assert.strictEqual(CORE.touchEquipmentState(0, false, false, false), 'empty');
  assert.strictEqual(CORE.touchLethalLabel('frag', 2, false, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchLethalLabel('frag', 2, false, false, false), 'FRAG');
  assert.strictEqual(CORE.touchLethalLabel('semtex', 2, false, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchLethalLabel('semtex', 2, false, false, false), 'SMTX');
  assert.strictEqual(CORE.touchTacticalLabel('flash', 2, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchTacticalLabel('flash', 2, false, false), 'FLASH');
  assert.strictEqual(CORE.touchTacticalLabel('smoke', 2, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchTacticalLabel('smoke', 2, false, false), 'SMOKE');

  // 3. Scorestreak & field upgrade dead-state lockout
  assert.strictEqual(CORE.touchStreakState(true, false, false, true), 'locked');
  assert.strictEqual(CORE.touchStreakState(false, true, false, true), 'locked');
  assert.strictEqual(CORE.touchStreakState(true, false, false, false), 'streak');
  assert.strictEqual(CORE.touchStreakState(false, true, false, false), 'field');
  assert.strictEqual(CORE.touchStreakLabel('uav', false, 0, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchStreakLabel('uav', false, 0, false, false), 'UAV');
  assert.strictEqual(CORE.touchStreakLabel(null, true, 0, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchStreakLabel(null, true, 0, false, false), 'BOX');

  // 4. Weapon swap & ADS dead-state lockout
  const wList = [{ type: 'AR' }, { type: 'SMG' }];
  assert.strictEqual(CORE.touchSwapState(0, [0, 1], false, false, true), 'locked');
  assert.strictEqual(CORE.touchSwapState(0, [0, 1], false, false, false), 'ready');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 1], wList, false, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchSwapLabel(0, [0, 1], wList, false, false, false), 'SMG');

  assert.strictEqual(CORE.touchAdsState(1.0, 'AR', 0.82, false, false, true), 'locked');
  assert.strictEqual(CORE.touchAdsState(1.0, 'AR', 0.82, false, false, false), 'active');
  assert.strictEqual(CORE.touchAdsState(1.0, 'SR', 0.82, false, false, true), 'locked');
  assert.strictEqual(CORE.touchAdsState(1.0, 'SR', 0.82, false, false, false), 'scoped');
  assert.strictEqual(CORE.touchAdsLabel('active', 'AR', 0, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchAdsLabel('active', 'AR', 0, false, false), 'AIM');
  assert.strictEqual(CORE.touchAdsLabel('scoped', 'SR', 2.0, false, true), 'LOCKED');
  assert.strictEqual(CORE.touchAdsLabel('scoped', 'SR', 2.0, false, false), 'SCOPE');

  // 5. Station USE dead-state lockout and change detection
  assert.strictEqual(CORE.touchUseState(true, true, false, false, true), 'locked');
  assert.strictEqual(CORE.touchUseState(true, true, false, false, false), 'ready');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'armory', 'upgrade', false, true), 'LOCKED');
  assert.strictEqual(CORE.touchUseLabel(true, true, false, 'armory', 'upgrade', false, false), 'UPGRADE');

  const useInit = { nearStation: null, canAfford: null, isHolding: null, stationKind: null, action: null, isDowned: null, isDead: null };
  assert.strictEqual(CORE.touchUseChanged(useInit, true, true, false, 'wall', 'buy', false, true), true);
  CORE.syncTouchUseState(useInit, true, true, false, 'wall', 'buy', false, true);
  assert.strictEqual(useInit.isDead, true);
  assert.strictEqual(CORE.touchUseChanged(useInit, true, true, false, 'wall', 'buy', false, true), false);
  assert.strictEqual(CORE.touchUseChanged(useInit, true, true, false, 'wall', 'buy', false, false), true);
});


test('v151 mobile UI polish: virtual joystick dead-state lockout, change-detection, and universal control lockout gating', () => {
  // 1. Virtual joystick movement speed tier & class
  assert.strictEqual(CORE.joystickMoveSpeedTier(0.8, 0, true, false, true), 'locked');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0.8, 0, true, false, false), 'sprint');
  assert.strictEqual(CORE.joystickMoveSpeedTier(0, false, true), 'locked');
  assert.strictEqual(CORE.joystickIndicatorClass('locked'), 'locked');
  assert.strictEqual(CORE.joystickIndicatorClass('idle'), '');

  // 2. Virtual joystick change detection
  const state = { sprint: null, tier: null };
  assert.strictEqual(CORE.touchJoystickChanged(state, true, 'sprint'), true);
  CORE.syncTouchJoystickState(state, true, 'sprint');
  assert.strictEqual(state.sprint, true);
  assert.strictEqual(state.tier, 'sprint');
  assert.strictEqual(CORE.touchJoystickChanged(state, true, 'sprint'), false);
  assert.strictEqual(CORE.touchJoystickChanged(state, false, 'locked'), true);

  // 3. Universal touch control lockout gating
  assert.strictEqual(CORE.touchControlLocked('tbtn-fire', true, false), true);
  assert.strictEqual(CORE.touchControlLocked('tbtn-fire', false, true), false);
  assert.strictEqual(CORE.touchControlLocked('tbtn-jump', false, true), true);
  assert.strictEqual(CORE.touchControlLocked('joy-base', true, false), true);
  assert.strictEqual(CORE.touchControlLocked('joy-base', false, true), true);
  assert.strictEqual(CORE.touchControlLocked('joy-base', false, false), false);
});
