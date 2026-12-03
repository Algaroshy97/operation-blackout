'use strict';
// Core rules: Wave scaling, special/objective waves, districts, game modes, maps, difficulty.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/waves_modes.test.js
const { test, assert, CORE, kindsAt, M4 } = require('./_shared');

test('rifleman movement keeps elite, special-wave, and status multipliers in ranged orbit', () => {
  const cfg = { speed: 3.2, chaseSpeed: 4.9, rangedSpeed: 2.8 };
  const speed = CORE.enemyMoveSpeed(1, 'strafe', 12, 44, 2.0, cfg);
  assert.strictEqual(speed, 5.6, 'ranged speed must retain the full multiplier stack');
  assert.strictEqual(CORE.enemyMoveSpeed(0, 'chase', 12, 44, 1.25, cfg), 6.125);
});


// ---------------------------------------------------------------- wave scaling
test('S5-03: runner HP eases into the early waves without dropping later', () => {
  const runnerHp = wave => CORE.enemyMaxHealth(0, 100, wave, 15, 1, 1, false);
  for (const wave of [1, 2, 3]) assert.ok(runnerHp(wave) <= 104, `wave ${wave}: ${runnerHp(wave)} HP`);
  for (let wave = 2; wave <= 30; wave++) assert.ok(runnerHp(wave) >= runnerHp(wave - 1), `wave ${wave}`);
});

test('wave scaling matches the shipped curve', () => {
  assert.strictEqual(CORE.waveEnemyCount(1, 5, 2.5), 5);
  assert.strictEqual(CORE.waveEnemyCount(15, 5, 2.5), 40);
  assert.ok(Math.abs(CORE.waveHpMultiplier(1) - 1) < 1e-9);
  assert.ok(Math.abs(CORE.waveHpMultiplier(15) - 1.71) < 1e-9);
  assert.ok(Math.abs(CORE.waveHpMultiplier(6) - CORE.waveHpMultiplier(5) - 0.06) < 1e-9);
  assert.strictEqual(CORE.waveHpMultiplier(3, 0.125), 1.25);
  assert.strictEqual(CORE.waveHpMultiplier(15, undefined, 1.5), 1.5);
  assert.strictEqual(CORE.waveHpMultiplier(100), 2.2);             // capped
  assert.ok(Math.abs(CORE.waveRangedAccuracy(1, 0.5, 0.035, 0.75) - 0.535) < 1e-9);
  assert.strictEqual(CORE.waveRangedAccuracy(50, 0.5, 0.035, 0.75), 0.75);
});


// ---------------------------------------------------------------- GAP-03 / GAP-04
test('behaviour unlocks escalate past the wave-8 accuracy cap', () => {
  // The old curve capped rifleman accuracy at wave 8, so waves 9-15 were the same
  // fight with more bodies. Difficulty past that point must come from behaviour.
  assert.deepStrictEqual(CORE.behavioursAtWave(1), {});
  assert.ok(CORE.behavioursAtWave(8).flanking, 'flanking by wave 8');
  assert.ok(CORE.behavioursAtWave(10).burstFire, 'bursts by wave 10');
  assert.ok(CORE.behavioursAtWave(12).enemyNades, 'grenades by wave 12');
  // strictly additive — a later wave never loses a behaviour
  let prev = 0;
  for (let w = 1; w <= 20; w++) {
    const n = Object.keys(CORE.behavioursAtWave(w)).length;
    assert.ok(n >= prev, `wave ${w} lost a behaviour`);
    prev = n;
  }
});


test('each behaviour is announced exactly once', () => {
  const seen = {};
  for (let w = 1; w <= 30; w++) {
    CORE.newBehavioursAtWave(w).forEach(b => {
      assert.ok(!seen[b.key], `${b.key} announced twice (wave ${w})`);
      seen[b.key] = true;
    });
  }
  assert.strictEqual(Object.keys(seen).length, CORE.BEHAVIOUR_UNLOCKS.length);
});


test('enemy composition introduces kinds at the right waves and never earlier', () => {
  assert.deepStrictEqual([...kindsAt(1)].sort(), [0], 'wave 1 is runners only');
  assert.ok(kindsAt(2).has(1), 'riflemen from wave 2');
  assert.ok(!kindsAt(2).has(4), 'no scouts before wave 3');
  assert.ok(kindsAt(3).has(4), 'scouts from wave 3');
  assert.ok(!kindsAt(3).has(2), 'no tanks before wave 4');
  assert.ok(kindsAt(4).has(2), 'tanks from wave 4');
  assert.ok(!kindsAt(5).has(5), 'no grenadiers before wave 6');
  assert.ok(kindsAt(6).has(5), 'grenadiers from wave 6');
  assert.ok(!kindsAt(8).has(3), 'no shielded before wave 9');
  assert.ok(kindsAt(9).has(3), 'shielded from wave 9');
});


test('every unlocked enemy kind actually gets rolled, none is starved', () => {
  // Weights rather than nested thresholds specifically so adding a kind cannot
  // silently squeeze an existing one out of the distribution.
  for (const wave of [1, 3, 4, 6, 9, 15, 30]) {
    const expected = CORE.enemyKindsAtWave(wave).map(e => e.kind).sort();
    const got = [...kindsAt(wave)].sort();
    assert.deepStrictEqual(got, expected,
      `wave ${wave} should roll exactly ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
  }
});


test('enemy kind distribution is sane: runners stay common, specials stay rare', () => {
  const counts = {};
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const k = CORE.pickEnemyKind(12, i / N);
    counts[k] = (counts[k] || 0) + 1;
  }
  const frac = (k) => (counts[k] || 0) / N;
  assert.ok(frac(0) > 0.2, 'runners remain the backbone');
  assert.ok(frac(3) < 0.25, 'shielded units stay a minority');
  assert.ok(frac(2) < 0.2, 'tanks stay rare');
  for (const e of CORE.enemyKindsAtWave(12)) {
    assert.ok(frac(e.kind) > 0.03, `${e.name} is too rare to ever be seen (${frac(e.kind)})`);
  }
});


test('each enemy kind is announced exactly once, and never at wave 1', () => {
  const seen = {};
  for (let w = 1; w <= 30; w++) {
    CORE.newEnemyKindsAtWave(w).forEach(e => {
      assert.ok(!seen[e.kind], `${e.name} announced twice`);
      assert.ok(w > 1, 'wave 1 introduces nothing — it is the baseline');
      seen[e.kind] = true;
    });
  }
  assert.strictEqual(Object.keys(seen).length, CORE.ENEMY_KIND_UNLOCK.length - 1);
});


test('pickEnemyKind tolerates out-of-range rolls', () => {
  for (const r of [-1, 0, 0.999999, 1, 2, NaN]) {
    const k = CORE.pickEnemyKind(12, r);
    assert.ok(CORE.enemyKindsAtWave(12).some(e => e.kind === k), `roll ${r} gave kind ${k}`);
  }
});


test('difficulty presets are ordered and never zero out a multiplier', () => {
  const r = CORE.difficulty('recruit'), n = CORE.difficulty('regular'), v = CORE.difficulty('veteran');
  assert.ok(r.dmg < n.dmg && n.dmg < v.dmg, 'damage rises with difficulty');
  assert.ok(r.hp < n.hp && n.hp < v.hp, 'enemy health rises with difficulty');
  assert.ok(r.regen > n.regen && n.regen > v.regen, 'regen falls as difficulty rises');
  for (const d of [r, n, v]) {
    for (const k of ['hp', 'dmg', 'count', 'regen']) assert.ok(d[k] > 0, `${k} must stay positive`);
  }
  assert.strictEqual(CORE.difficulty('nonsense').label, 'MEDIUM', 'unknown key falls back');
});


test('Gun Game bot damage and target reaction follow the selected difficulty', () => {
  let priorDamage = 0, priorReaction = Infinity;
  for (const key of ['very-easy', 'recruit', 'regular', 'veteran']) {
    const preset = CORE.difficulty(key);
    const dmg = CORE.gunGameBotDamageScale(key), delay = CORE.gunGameBotReactionDelay(key);
    assert.ok(dmg > priorDamage && dmg < preset.dmg, `${key}: positive, ordered and below old damage`);
    assert.ok(delay > 0 && delay < priorReaction, `${key}: positive delay, faster on harder settings`);
    assert.equal(dmg / preset.dmg, CORE.gunGameBotDamageScale('regular'));
    assert.equal(delay / preset.reaction, CORE.gunGameBotReactionDelay('regular'));
    priorDamage = dmg;
    priorReaction = delay;
  }
  assert.equal(CORE.gunGameBotDamageScale('unknown'), CORE.gunGameBotDamageScale('regular'));
  assert.equal(CORE.gunGameBotReactionDelay('unknown'), CORE.gunGameBotReactionDelay('regular'));
});

test('Gun Game caps fast bot weapons without speeding up slow ones', () => {
  assert.equal(CORE.gunGameBotShotInterval(900, 'regular'), 0.3);
  assert.equal(CORE.gunGameBotShotInterval(60, 'regular'), 1);
  for (const key of ['very-easy', 'recruit', 'veteran']) {
    assert.equal(CORE.gunGameBotShotInterval(900, key), 0.3 * CORE.difficulty(key).reaction);
  }
});

// ---------------------------------------------------------------- GAP-05
test('endless mode keeps scaling past the victory wave instead of stopping', () => {
  const V = 15;
  assert.strictEqual(CORE.endlessHpMultiplier(10, V), CORE.waveHpMultiplier(10), 'unchanged below the cap');
  const at15 = CORE.endlessHpMultiplier(15, V);
  const at20 = CORE.endlessHpMultiplier(20, V);
  const at30 = CORE.endlessHpMultiplier(30, V);
  assert.ok(at20 > at15 && at30 > at20, 'keeps rising past the victory wave');
});


test('endless enemy count is capped so a wave cannot become unplayable', () => {
  const c = CORE.endlessEnemyCount(200, 5, 2.5, 15, 60);
  assert.strictEqual(c, 60);
  assert.ok(CORE.endlessEnemyCount(5, 5, 2.5, 15, 60) < 60);
});


test('BUG-02 regression: every enemy kind has a stop distance, none can reach the player', () => {
  // A grenadier archetype added in phase 4 was left out of the hand-maintained
  // stop-and-hold list and walked straight into the player (1146 frames inside
  // the body in a 150 s run). The rule is now table-driven and covers every kind.
  for (const e of CORE.ENEMY_KIND_UNLOCK) {
    const d = CORE.enemyStopDistance(e.kind);
    assert.ok(d >= 1.5, `${e.name} stop distance ${d} is too small to keep it out of the player`);
  }
  assert.ok(CORE.enemyStopDistance(2) > CORE.enemyStopDistance(0), 'tanks hold further out than runners');
  assert.ok(CORE.enemyStopDistance(999) >= 1.5, 'an unknown kind still gets a safe default');
});


test('grenadiers prefer range and everyone else closes', () => {
  assert.ok(CORE.enemyPreferredRange(5) > 10, 'grenadiers hold a throwing distance');
  for (const e of CORE.ENEMY_KIND_UNLOCK) {
    if (e.kind === 5) continue;
    assert.strictEqual(CORE.enemyPreferredRange(e.kind), 0, `${e.name} should close, not hold range`);
  }
});


test('flank bias tapers to zero on approach so flankers commit instead of orbiting', () => {
  // A hard cutoff left a ring at the cutoff radius where a scout circled forever
  // (observed: one of six stalled at 9.6 m for 40 s).
  assert.strictEqual(CORE.flankBias(30), 1, 'full bias at long range');
  assert.strictEqual(CORE.flankBias(4), 0, 'no bias once close');
  assert.strictEqual(CORE.flankBias(6), 0, 'zero exactly at the inner edge');
  const mid = CORE.flankBias(12);
  assert.ok(mid > 0 && mid < 1, 'partial bias in between');
  // monotonic, so there is no radius where turning away is favoured
  let prev = -1;
  for (let d = 0; d <= 30; d += 0.5) {
    const b = CORE.flankBias(d);
    assert.ok(b >= prev - 1e-12, `bias dipped at ${d} m`);
    prev = b;
  }
});


test('flanking is time-boxed so a fast agent cannot orbit forever', () => {
  // Scouts always flank, and with a permanent bias only 75% of them ever reached
  // the player. The window forces a commit.
  assert.ok(CORE.flankWindow(0) >= CORE.FLANK_WINDOW[0]);
  assert.ok(CORE.flankWindow(1) <= CORE.FLANK_WINDOW[1]);
  assert.ok(CORE.FLANK_WINDOW[0] > 0 && CORE.FLANK_WINDOW[1] > CORE.FLANK_WINDOW[0]);
  // while the window is open, bias follows distance
  assert.strictEqual(CORE.flankBiasNow(3, 30), 1);
  assert.strictEqual(CORE.flankBiasNow(3, 4), 0, 'still zero when close');
  // once it expires, no bias at any distance
  for (const d of [4, 10, 30, 100]) {
    assert.strictEqual(CORE.flankBiasNow(0, d), 0, `expired window still biased at ${d} m`);
    assert.strictEqual(CORE.flankBiasNow(-2, d), 0);
  }
});


// ============================================================================
// Phase 12 — wave and map design
// ============================================================================

// ---- Special waves (SYS-06) ----
test('a special wave lands on every fifth wave and nowhere else', () => {
  for (let n = 1; n <= 60; n++) {
    const sp = CORE.specialWaveAt(n);
    if (n >= CORE.SPECIAL_EVERY && n % CORE.SPECIAL_EVERY === 0) {
      assert.ok(sp, 'wave ' + n + ' must be special');
    } else {
      assert.strictEqual(sp, null, 'wave ' + n + ' must not be');
    }
  }
});


test('the special cycle is deterministic, so it can be learned', () => {
  // A player should be able to know wave 15 is Ironclad and bring a flank plan.
  const first = [5, 10, 15, 20].map((n) => CORE.specialWaveAt(n).key);
  const second = [25, 30, 35, 40].map((n) => CORE.specialWaveAt(n).key);
  assert.deepStrictEqual(second, first, 'the cycle must repeat, not randomise');
  assert.strictEqual(new Set(first).size, CORE.SPECIAL_WAVES.length,
    'every modifier must appear before any repeats');
});


test('every special wave declares a name and a blurb the player can act on', () => {
  for (const sp of CORE.SPECIAL_WAVES) {
    assert.ok(sp.key && sp.name, sp.key + ' needs a name');
    assert.ok(sp.blurb && sp.blurb.length > 8, sp.key + ' needs a blurb, not a label');
    if (sp.countMul !== undefined) assert.ok(sp.countMul > 0);
    if (sp.hpMul !== undefined) assert.ok(sp.hpMul > 0);
  }
});


test('a special wave only draws kinds the wave has actually unlocked', () => {
  // Ironclad is tanks and shielded advancers; the shielded advancer unlocks at
  // wave 9. An Ironclad wave before then must not conjure one.
  const ironclad = CORE.SPECIAL_WAVES.filter((s) => s.key === 'ironclad')[0];
  const early = [];
  for (let i = 0; i < 200; i++) early.push(CORE.specialKind(ironclad, 4, i / 200));
  assert.ok(early.indexOf(3) < 0, 'no shielded advancer before wave 9');
  assert.ok(early.indexOf(2) >= 0, 'tanks are available at wave 4, so it uses those');
  const late = [];
  for (let i = 0; i < 200; i++) late.push(CORE.specialKind(ironclad, 15, i / 200));
  assert.ok(late.indexOf(3) >= 0 && late.indexOf(2) >= 0, 'both by wave 15');
});


test('a special wave with no unlocked kinds falls back rather than spawning nothing', () => {
  const impossible = { key: 'x', name: 'X', blurb: 'nothing here', kinds: [99] };
  assert.strictEqual(CORE.specialKind(impossible, 15, 0.5), null,
    'null tells the caller to use the normal table');
  assert.strictEqual(CORE.specialKind(null, 15, 0.5), null);
  assert.strictEqual(CORE.specialKind({ key: 'y' }, 15, 0.5), null, 'no kind list at all');
});


// ---- Wave queue size ----
test('the queue cap is applied after every multiplier, not before', () => {
  // The bug this encodes: endlessEnemyCount capped the raw curve at 60, and a
  // Blitz wave then doubled the capped number. Wave 25 queued 120 bodies against
  // a ceiling meant to be 60.
  const blitz = CORE.specialWaveAt(25);
  assert.ok(blitz.countMul > 1, 'this test is pointless unless Blitz multiplies');
  for (const d of [0.8, 1.0, 1.2]) {
    for (const n of [5, 15, 25, 30, 45, 99]) {
      const q = CORE.waveQueueSize(n, 5, 2.5, 15, d, CORE.specialWaveAt(n));
      assert.ok(q <= CORE.WAVE_QUEUE_CAP,
        'wave ' + n + ' at difficulty ' + d + ' queued ' + q);
    }
  }
});


test('a wave always queues at least one hostile', () => {
  // A wave that queues nothing can never be cleared, which is a softlock. The
  // floor has to hold for values the shipped difficulties never produce, because
  // the guard is there for the ones a future tuning pass might.
  for (const d of [0.001, 0.05, 0.1, 0.8, 1]) {
    for (let n = 1; n <= 30; n++) {
      const q = CORE.waveQueueSize(n, 5, 2.5, 15, d, CORE.specialWaveAt(n));
      assert.ok(q >= 1, 'wave ' + n + ' at count multiplier ' + d + ' queued ' + q);
    }
  }
  assert.strictEqual(CORE.waveQueueSize(1, 1, 1, 15, 0, null), 1,
    'even a zero multiplier must still field one hostile');
});


test('special multipliers still change the queue below the cap', () => {
  const plain = CORE.waveQueueSize(14, 5, 2.5, 15, 1, null);
  const ironclad = CORE.waveQueueSize(15, 5, 2.5, 15, 1, CORE.specialWaveAt(15));
  assert.ok(ironclad < plain, 'Ironclad fields fewer, heavier bodies');
});


// ---- Gated districts (SYS-01, SYS-06) ----
test('a district contains its own bounds and nothing else', () => {
  for (const d of CORE.DISTRICTS) {
    assert.ok(d.price > 0, d.key + ' needs a price');
    assert.ok(d.name && d.name.length, d.key + ' needs a name');
    assert.ok(d.maxX > d.minX && d.maxZ > d.minZ, d.key + ' has inverted bounds');
    assert.strictEqual(CORE.districtByKey(d.key), d);
    assert.strictEqual(CORE.insideDistrict(d, (d.minX + d.maxX) / 2, (d.minZ + d.maxZ) / 2), true);
    assert.strictEqual(CORE.insideDistrict(d, 0, 0), false, 'the arena centre is never gated');
    // Pin BOTH axes. A bounds test that only checks X seals a whole stripe of the
    // arena, and the centre check above would not notice.
    const midX = (d.minX + d.maxX) / 2, midZ = (d.minZ + d.maxZ) / 2;
    assert.strictEqual(CORE.insideDistrict(d, midX, d.maxZ + 20), false,
      d.key + ': right X, far Z must be outside');
    assert.strictEqual(CORE.insideDistrict(d, midX, d.minZ - 20), false,
      d.key + ': right X, far -Z must be outside');
    assert.strictEqual(CORE.insideDistrict(d, d.maxX + 20, midZ), false,
      d.key + ': right Z, far X must be outside');
  }
  assert.strictEqual(CORE.districtByKey('atlantis'), null);
});


test('the two districts do not overlap each other', () => {
  const [a, b] = CORE.DISTRICTS;
  const overlap = a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
  assert.strictEqual(overlap, false, 'one door must never half-open the other district');
});


test('a sealed district is excluded from the spawn ring and an open one is not', () => {
  const d = CORE.DISTRICTS[0];
  const cx = (d.minX + d.maxX) / 2, cz = (d.minZ + d.maxZ) / 2;
  assert.strictEqual(CORE.spawnPointSealed(cx, cz, []), true);
  assert.strictEqual(CORE.spawnPointSealed(cx, cz, [d.key]), false);
  assert.strictEqual(CORE.spawnPointSealed(0, 0, []), false, 'the centre is always open');
});


test('the spawn ring always keeps usable points, sealed or not', () => {
  // A wave that cannot spawn can never be cleared, which is a softlock — the same
  // class of failure as the ammo drought Phase 5 found.
  const ring = [];
  for (let a = 0; a < 12; a++) {
    const g = a / 12 * Math.PI * 2;
    ring.push([Math.cos(g) * 33, Math.sin(g) * 33]);
  }
  const sealed = CORE.usableSpawnPoints(ring, []);
  const open = CORE.usableSpawnPoints(ring, CORE.DISTRICTS.map((d) => d.key));
  assert.ok(sealed.length > 0, 'the ring must survive both districts being sealed');
  assert.strictEqual(open.length, ring.length, 'opening everything restores the whole ring');
  assert.ok(sealed.length < ring.length, 'and sealing must actually remove some');
  for (const p of sealed) {
    assert.strictEqual(CORE.spawnPointSealed(p[0], p[1], []), false);
  }
});


test('an empty ring does not crash the filter', () => {
  assert.deepStrictEqual(CORE.usableSpawnPoints([], []), []);
});


// ---- Objective waves ----
test('objective waves land on their cadence plus wave 14 and never on a special', () => {
  for (let n = 1; n <= 60; n++) {
    const obj = CORE.objectiveWaveAt(n);
    if (CORE.specialWaveAt(n)) {
      assert.strictEqual(obj, false,
        'wave ' + n + ' is already a special — two announced modifiers reads as noise');
    } else if (n === 14 || (n >= CORE.OBJECTIVE_EVERY && n % CORE.OBJECTIVE_EVERY === 0)) {
      assert.strictEqual(obj, true, 'wave ' + n);
    } else {
      assert.strictEqual(obj, false, 'wave ' + n);
    }
  }
});


test('early waves carry no objective', () => {
  for (let n = 1; n < CORE.OBJECTIVE_EVERY; n++) {
    assert.strictEqual(CORE.objectiveWaveAt(n), false);
  }
});


test('holding builds progress and leaving drains it', () => {
  // "Stand here once" is not a hold. Leaving has to cost something.
  let t = 0;
  for (let i = 0; i < 60 * 5; i++) t = CORE.objectiveProgress(t, 1 / 60, true);
  assert.ok(Math.abs(t - 5) < 0.05, 'five seconds inside is five seconds of progress');
  const peak = t;
  for (let i = 0; i < 60 * 4; i++) t = CORE.objectiveProgress(t, 1 / 60, false);
  assert.ok(t < peak, 'leaving must drain');
  assert.ok(t > 0, 'but not instantly wipe it');
});


test('progress never goes negative or past the requirement', () => {
  let t = 0;
  for (let i = 0; i < 60 * 30; i++) t = CORE.objectiveProgress(t, 1 / 60, false);
  assert.strictEqual(t, 0, 'draining bottoms out at zero');
  for (let i = 0; i < 60 * 120; i++) t = CORE.objectiveProgress(t, 1 / 60, true);
  assert.strictEqual(t, CORE.OBJECTIVE_HOLD, 'and banking stops at the requirement');
  assert.strictEqual(CORE.objectiveComplete(t), true);
});


test('an objective completes only at the full hold', () => {
  assert.strictEqual(CORE.objectiveComplete(CORE.OBJECTIVE_HOLD - 0.01), false);
  assert.strictEqual(CORE.objectiveComplete(CORE.OBJECTIVE_HOLD), true);
  assert.strictEqual(CORE.objectiveComplete(0), false);
});


test('the zone is placed away from the player', () => {
  const ring = [];
  for (let a = 0; a < 12; a++) {
    const g = a / 12 * Math.PI * 2;
    ring.push([Math.cos(g) * 33, Math.sin(g) * 33]);
  }
  const i = CORE.pickObjectiveSpot(ring, 0, 24, 18);
  assert.ok(i >= 0);
  const d = Math.hypot(ring[i][0] - 0, ring[i][1] - 24);
  assert.ok(d >= 18, 'the objective must be a move, not a stand-still: ' + d.toFixed(1));
});


test('a zone is still placed when nothing is far enough away', () => {
  // Refusing to place one would silently drop the objective for that wave.
  const cramped = [[0, 0], [1, 0], [0, 1]];
  const i = CORE.pickObjectiveSpot(cramped, 0, 0, 50);
  assert.ok(i >= 0 && i < cramped.length, 'it must fall back to the furthest option');
});


test('the minimum distance is a hard floor, not just a preference', () => {
  // The scoring prefers roughly min+8, which USUALLY excludes near points on its
  // own. This is the arrangement where it does not: a point just inside the floor
  // scores better than the only qualifying one, so only the explicit guard keeps
  // the objective from spawning on top of the player.
  const candidates = [[0, 17], [0, 60]];
  const i = CORE.pickObjectiveSpot(candidates, 0, 0, 18);
  assert.strictEqual(i, 1,
    'the 17 m option is inside the floor and must be rejected even though it scores better');
});


test('waveClearScore and waveResupplyAmmo govern wave progression score bonus and ammo resupply balance', () => {
  // WAVE_SCORE_PER_WAVE is the per-wave ramp constant (50 pts/wave)
  assert.strictEqual(CORE.WAVE_SCORE_PER_WAVE, 50);

  // waveClearScore: flat base plus progressive ramp
  // wave 1 clear: 250 + 1 * 50 = 300
  assert.strictEqual(CORE.waveClearScore(250, 1, 50), 300);
  // wave 5 clear: 250 + 5 * 50 = 500
  assert.strictEqual(CORE.waveClearScore(250, 5, 50), 500);
  // wave 15 (victory): 250 + 15 * 50 = 1000
  assert.strictEqual(CORE.waveClearScore(250, 15, 50), 1000);
  // uses WAVE_SCORE_PER_WAVE as default when perWave omitted or non-numeric
  assert.strictEqual(CORE.waveClearScore(250, 1, undefined), 300);
  assert.strictEqual(CORE.waveClearScore(250, 1, NaN), 300);
  // negative or non-numeric inputs clamp to zero-safe defaults
  assert.strictEqual(CORE.waveClearScore(-10, 5, 50), 250);   // base clamped to 0
  assert.strictEqual(CORE.waveClearScore(250, -2, 50), 250);  // wave clamped to 0
  assert.strictEqual(CORE.waveClearScore(undefined, 3, 50), 150);  // base defaults to 0
  // fractional wave numbers are floored (cannot clear half a wave)
  assert.strictEqual(CORE.waveClearScore(250, 3.9, 50), 400);  // floor(3.9) = 3

  // RESUPPLY_MAG_RATIO: 2.5 mags refilled per wave clear
  assert.strictEqual(CORE.RESUPPLY_MAG_RATIO, 2.5);

  // waveResupplyAmmo: tops up reserve by ratio mags, capped at reserveMax
  // M4 Carbine: mag=30, reserveMax=150. At 0 reserve: 0 + round(30 * 2.5) = 75
  assert.strictEqual(CORE.waveResupplyAmmo(0, 150, 30, 2.5), 75);
  // At 100 reserve: 100 + 75 = 175, capped at 150
  assert.strictEqual(CORE.waveResupplyAmmo(100, 150, 30, 2.5), 150);
  // At 80 reserve: 80 + 75 = 155, capped at 150
  assert.strictEqual(CORE.waveResupplyAmmo(80, 150, 30, 2.5), 150);
  // uses RESUPPLY_MAG_RATIO as default when ratio omitted
  assert.strictEqual(CORE.waveResupplyAmmo(0, 150, 30, undefined), 75);
  assert.strictEqual(CORE.waveResupplyAmmo(0, 150, 30, NaN), 75);
  // SV-98: mag=5, reserveMax=35. At 0: 0 + round(5 * 2.5) = 13
  assert.strictEqual(CORE.waveResupplyAmmo(0, 35, 5, 2.5), 13);
  // negative reserve is treated as 0
  assert.strictEqual(CORE.waveResupplyAmmo(-5, 35, 5, 2.5), 13);
  // zero magSize yields no refill (gun with no mag size is invalid)
  assert.strictEqual(CORE.waveResupplyAmmo(0, 35, 0, 2.5), 0);
  // already at max: no change
  assert.strictEqual(CORE.waveResupplyAmmo(35, 35, 5, 2.5), 35);
});


test('wave spawn pacing, enemy combat execution, and mobility balance rules govern gameplay dynamics', () => {
  // 1) Wave spawn pacing and ammo relief dynamics
  assert.strictEqual(CORE.WAVE_SPAWN_PRESSURE_QUEUE, 18);
  assert.strictEqual(CORE.WAVE_SPAWN_SWEET_SPOT, 26);
  assert.strictEqual(CORE.WAVE_SPAWN_JITTER, 6);
  assert.strictEqual(CORE.AMMO_RELIEF_DRY_THRESHOLD, 5);
  assert.strictEqual(CORE.AMMO_RELIEF_COOLDOWN, 18);

  assert.strictEqual(CORE.waveSpawnPressure(0, 18), 0);
  assert.strictEqual(CORE.waveSpawnPressure(9, 18), 0.5);
  assert.strictEqual(CORE.waveSpawnPressure(36, 18), 1);

  assert.strictEqual(CORE.waveSpawnBurstCount(10, 5, 0, 0), 3);
  assert.strictEqual(CORE.waveSpawnBurstCount(10, 5, 1, 0.9), 5);
  assert.strictEqual(CORE.waveSpawnBurstCount(1, 5, 1, 0.9), 1);

  assert.strictEqual(CORE.waveSpawnDelay(0, 0), 2.5);
  assert.ok(Math.abs(CORE.waveSpawnDelay(1, 0) - 1.1) < 1e-4);

  assert.strictEqual(CORE.spawnCandidateScore(26, 26, 0), 0);
  assert.strictEqual(CORE.spawnCandidateScore(30, 26, 0.5), -7);

  assert.strictEqual(CORE.stepAmmoReliefTimer(2, 0.5, false), 2.5);
  assert.strictEqual(CORE.stepAmmoReliefTimer(2.5, 0.5, true), 0);

  assert.strictEqual(CORE.isAmmoReliefNeeded(false, false, 6, 20, 10), false);
  assert.strictEqual(CORE.isAmmoReliefNeeded(true, true, 6, 20, 10), false);
  assert.strictEqual(CORE.isAmmoReliefNeeded(true, false, 4, 20, 10), false);
  assert.strictEqual(CORE.isAmmoReliefNeeded(true, false, 6, 20, 25), false);
  assert.strictEqual(CORE.isAmmoReliefNeeded(true, false, 6, 20, 10), true);

  // 2) Enemy combat execution & status balance
  assert.strictEqual(CORE.ENEMY_BULLET_DELAY_FACTOR, 2.2);
  assert.strictEqual(CORE.ENEMY_BULLET_MAX_DELAY_MS, 300);
  assert.strictEqual(CORE.ENEMY_MELEE_WINDUP_BASE, 0.25);
  assert.strictEqual(CORE.ENEMY_MELEE_WINDUP_RANGE, 0.45);
  assert.strictEqual(CORE.ENEMY_MELEE_FOLLOW_REACH_PADDING, 0.35);
  assert.strictEqual(CORE.ENEMY_STUN_SPEED_MUL, 0.35);
  assert.strictEqual(CORE.ENEMY_BLIND_YAW_RATE, 1.6);
  assert.strictEqual(CORE.ENEMY_FALL_SPEED, 6);

  assert.strictEqual(CORE.enemyBulletTravelDelay(10), 22);
  assert.strictEqual(CORE.enemyBulletTravelDelay(200), 300);

  assert.strictEqual(CORE.enemyRangedNextShot(10, 1.0, 0), 10.75);
  assert.ok(Math.abs(CORE.enemyRangedNextShot(10, 1.0, 1.0) - 11.25) < 1e-4);

  assert.strictEqual(CORE.enemyMeleeWindup(0), 0.25);
  assert.ok(Math.abs(CORE.enemyMeleeWindup(1.0) - 0.70) < 1e-4);

  assert.strictEqual(CORE.enemyAttackReadyTime(5, 1.0, 0), 6.0);
  assert.strictEqual(CORE.enemyAttackReadyTime(5, 1.0, 1.0), 6.5);

  const impOut = { force: 0, y: 0 };
  const imp = CORE.enemyKillImpulse(100, false, 0, impOut);
  assert.strictEqual(imp, impOut);
  assert.ok(Math.abs(imp.force - 0.047) < 1e-4);
  assert.ok(Math.abs(imp.y - 0.016) < 1e-4);

  const impHead = CORE.enemyKillImpulse(100, true, 0.5);
  assert.ok(Math.abs(impHead.y - 0.034) < 1e-4);

  assert.strictEqual(CORE.enemyStunSpeedMultiplier(1.2, true), 1.2 * 0.35);
  assert.strictEqual(CORE.enemyStunSpeedMultiplier(1.2, false), 1.2);

  assert.strictEqual(CORE.stepEnemyBlindYaw(1.0, 0.5, 1.6), 1.8);
  assert.ok(Math.abs(CORE.stepEnemyFallY(5.0, 2.0, 0.1, 6) - 4.4) < 1e-4);
  assert.ok(Math.abs(CORE.stepEnemyFallY(2.0, 2.2, 0.1, 6, 0.6) - 2.2) < 1e-4);

  // 3) Mobility, weapon fire interval & station hold
  assert.strictEqual(CORE.SLIDE_CANCEL_MIN_T, 0.12);
  assert.strictEqual(CORE.SLIDE_TIMEOUT_T, 0.9);
  assert.strictEqual(CORE.SLIDE_STOP_MIN_T, 0.25);
  assert.strictEqual(CORE.STATION_HOLD_DECAY_RATE, 3);

  assert.strictEqual(CORE.canSlideCancel(0.10), false);
  assert.strictEqual(CORE.canSlideCancel(0.15), true);

  assert.strictEqual(CORE.isSlideExpired(0.95, true, true), true);
  assert.strictEqual(CORE.isSlideExpired(0.5, false, true), true);
  assert.strictEqual(CORE.isSlideExpired(0.3, true, false), true);
  assert.strictEqual(CORE.isSlideExpired(0.15, true, false), false);
  assert.strictEqual(CORE.isSlideExpired(0.5, true, true), false);

  assert.ok(Math.abs(CORE.stepStationHold(0, true, 0.2) - 0.2) < 1e-4);
  assert.strictEqual(CORE.stepStationHold(0.5, true, 0.2, 3, 0.6), 0.6);
  assert.ok(Math.abs(CORE.stepStationHold(0.5, false, 0.1, 3, 0.6) - 0.2) < 1e-4);
  assert.strictEqual(CORE.stepStationHold(0.1, false, 0.1, 3, 0.6), 0);

  assert.ok(Math.abs(CORE.weaponFireInterval(600) - 0.1) < 1e-4);
  assert.ok(Math.abs(CORE.weaponFireInterval(750) - (60 / 750)) < 1e-4);
});


test('friendly bots and respawn lifecycle: spawn scoring, respawn timers, protection, and team IFF rules', () => {
  // 1. Constants
  assert.strictEqual(CORE.RESPAWN_DELAY, 3.0, '3s respawn delay');
  assert.strictEqual(CORE.SPAWN_PROTECTION_DURATION, 2.0, '2s spawn protection');

  // 2. Respawn timer stepping
  assert.strictEqual(CORE.stepRespawnTimer(3.0, 1.0), 2.0);
  assert.strictEqual(CORE.stepRespawnTimer(0.5, 1.0), 0);
  assert.strictEqual(CORE.canRespawn(0), true);
  assert.strictEqual(CORE.canRespawn(-0.1), true);
  assert.strictEqual(CORE.canRespawn(0.5), false);

  // 3. Spawn protection stepping
  assert.strictEqual(CORE.stepSpawnProtection(2.0, 0.5), 1.5);
  assert.strictEqual(CORE.stepSpawnProtection(0.2, 0.5), 0);
  assert.strictEqual(CORE.isSpawnProtected(1.5), true);
  assert.strictEqual(CORE.isSpawnProtected(0), false);
  assert.strictEqual(CORE.isSpawnProtected(-0.1), false);

  // 4. Team friendly fire and colors
  const playerActor = { team: 'friendly', dead: false, isPlayer: true };
  const friendlyBot = { team: 'friendly', dead: false };
  const enemyBot = { team: 'enemy', dead: false };
  const deadFriendlyBot = { team: 'friendly', dead: true };
  const deadEnemyBot = { team: 'enemy', dead: true };

  assert.strictEqual(CORE.isFriendlyFire(playerActor, friendlyBot), true, 'allies trigger friendly fire flag');
  assert.strictEqual(CORE.isFriendlyFire(playerActor, enemyBot), false, 'opposing teams are not friendly fire');
  assert.strictEqual(CORE.isFriendlyFire(friendlyBot, friendlyBot), false, 'self is not friendly fire');
  assert.strictEqual(CORE.isFriendlyFire(null, friendlyBot), false);
  assert.strictEqual(CORE.isFriendlyFire(deadFriendlyBot, friendlyBot), true, 'dead ally projectile triggers friendly fire');
  assert.strictEqual(CORE.isFriendlyFire(deadEnemyBot, playerActor), false, 'dead enemy projectile is never friendly fire');

  assert.strictEqual(CORE.minimapActorColor(friendlyBot), '#4da6ff', 'friendly blip color');
  assert.strictEqual(CORE.minimapActorColor(enemyBot), '#ff4030', 'enemy blip color fallback');

  // 5. Spawn point scoring away from hostile sight lines
  assert.strictEqual(typeof CORE.scoreSpawnPoint, 'function');
  assert.strictEqual(typeof CORE.pickBestSpawnPoint, 'function');

  // Enemy at (0, 0) looking along +z (yaw = 0)
  const enemy = { pos: { x: 0, z: 0 }, yaw: 0, dead: false };
  // Spawn in front of enemy at (0, 15) vs spawn behind enemy at (0, -15)
  const inFrontPoint = [0, 15];
  const behindPoint = [0, -15];

  const scoreFront = CORE.scoreSpawnPoint(inFrontPoint, [enemy]);
  const scoreBehind = CORE.scoreSpawnPoint(behindPoint, [enemy]);
  assert.ok(scoreBehind > scoreFront, 'spawn point behind hostile sight lines scores higher than point in direct line of sight');

  // Spawn point dangerously close to enemy (e.g. 3m) vs safe distance (25m)
  const dangerPoint = [0, 3];
  const safePoint = [25, 0];
  const scoreDanger = CORE.scoreSpawnPoint(dangerPoint, [enemy]);
  const scoreSafe = CORE.scoreSpawnPoint(safePoint, [enemy]);
  assert.ok(scoreSafe > scoreDanger, 'safe distance scores higher than dangerous close proximity');

  // Pick best spawn point among candidates
  const best = CORE.pickBestSpawnPoint([dangerPoint, inFrontPoint, behindPoint], [enemy]);
  assert.deepStrictEqual(best, behindPoint, 'pickBestSpawnPoint selects the point safely away from hostile sight lines');
});


test('scoreSpawnPoint evaluates cover occlusion with nonempty colliders without TypeError', () => {
  const hostile = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, dead: false };
  // Facing along +z (yaw = 0)
  const spawnOccluded = [-5, 20]; // behind the wall at x=-5
  const spawnExposed = [5, 20];   // exposed on the right at x=5 (no wall)

  // Real collider data matching arena colliders: solid wall covering x: -10 to 0, z: 8 to 12
  const colliders = [
    {
      min: { x: -10, y: 0, z: 8 },
      max: { x: 0, y: 4, z: 12 },
      mat: 'concrete'
    }
  ];

  // 1. Calling scoreSpawnPoint with facing hostile and nonempty colliders MUST NOT throw TypeError
  const scoreOccluded = CORE.scoreSpawnPoint(spawnOccluded, [hostile], colliders);
  assert.strictEqual(typeof scoreOccluded, 'number');
  assert.ok(isFinite(scoreOccluded));

  // 2. Unobstructed spawn point gets sightLinePenalty, occluded spawn point does not get sightLinePenalty
  const scoreUnblocked = CORE.scoreSpawnPoint(spawnOccluded, [hostile], []);
  assert.ok(scoreOccluded > scoreUnblocked, 'occluded spawn behind cover must score higher than unoccluded spawn');

  // 3. pickBestSpawnPoint selects the covered spawn point over exposed point when both are in front of hostile
  const bestPoint = CORE.pickBestSpawnPoint([spawnExposed, spawnOccluded], [hostile], colliders);
  assert.deepStrictEqual(bestPoint, spawnOccluded, 'must pick occluded spawn point protected by cover');
});


test('regression: CORE.districtByKey looks up active map districts and all defined districts', () => {
  const hangar = CORE.districtByKey('hangar');
  assert.ok(hangar, 'CORE.districtByKey("hangar") must return district definition');
  assert.strictEqual(hangar.key, 'hangar');
  assert.strictEqual(hangar.name, 'VEHICLE HANGAR');

  const depot = CORE.districtByKey('depot');
  assert.ok(depot, 'CORE.districtByKey("depot") must return district definition');
  assert.strictEqual(depot.key, 'depot');

  const ne = CORE.districtByKey('ne');
  assert.ok(ne, 'CORE.districtByKey("ne") must return district definition');
  assert.strictEqual(ne.key, 'ne');

  // Per-map filter
  assert.ok(CORE.districtByKey('hangar', 'snowy'), 'hangar exists on snowy');
  assert.strictEqual(CORE.districtByKey('hangar', 'urban'), null, 'hangar does not exist on urban');
  assert.ok(CORE.districtByKey('ne', 'urban'), 'ne exists on urban');
  assert.strictEqual(CORE.districtByKey('ne', 'snowy'), null, 'ne does not exist on snowy');
  assert.strictEqual(CORE.districtByKey('unknown_district'), null, 'unknown district returns null');
});


test('all objective types occur before finite survival victory without consecutive or special waves', () => {
  const scheduled = Array.from({ length: 15 }, (_, i) => ({ wave: i + 1, type: CORE.objectiveTypeAtWave(i + 1) })).filter(x => x.type);
  assert.deepStrictEqual(new Set(scheduled.map(x => x.type)), new Set(CORE.OBJECTIVE_TYPES));
  assert.ok(scheduled.every((x, i) => !CORE.specialWaveAt(x.wave) && (i === 0 || x.wave - scheduled[i - 1].wave > 1)));
});


test('milestone 4: objective types (defend, retrieve, demolition, hold), schedule, parameters, and checkpoint state', () => {
  // 1. Types and schedule
  assert.deepStrictEqual(CORE.OBJECTIVE_TYPES, ['hold', 'defend', 'retrieve', 'demolition']);
  assert.strictEqual(CORE.OBJECTIVE_HOLD, 60, 'hold requirement must be 60 seconds per roadmap');
  assert.strictEqual(CORE.objectiveTypeAtWave(4), 'defend');
  assert.strictEqual(CORE.objectiveTypeAtWave(8), 'retrieve');
  assert.strictEqual(CORE.objectiveTypeAtWave(12), 'demolition');
  assert.strictEqual(CORE.objectiveTypeAtWave(16), 'hold');
  assert.strictEqual(CORE.objectiveTypeAtWave(1), null, 'early waves have no objective');
  assert.strictEqual(CORE.objectiveTypeAtWave(5), null, 'special waves have no objective');

  // 2. Rewards
  assert.strictEqual(CORE.OBJECTIVE_CREDITS, 900);
  const rewardStreak = CORE.pickObjectiveRewardStreak(4, 0);
  assert.ok(['uav', 'airstrike', 'sentry'].includes(rewardStreak));

  // 3. Demolition progress
  assert.strictEqual(CORE.demolitionProgress(0, 1.5, true, 3.0), 1.5);
  assert.strictEqual(CORE.demolitionProgress(1.5, 1.0, false, 3.0), 1.0, 'drains outside radius');
  assert.strictEqual(CORE.demolitionComplete(3.0, 3.0), true);
  assert.strictEqual(CORE.demolitionComplete(2.9, 3.0), false);

  // 4. Defend HP and status
  assert.strictEqual(CORE.defendHpPct(250, 500), 50);
  assert.strictEqual(CORE.isDefendTargetDestroyed(0), true);
  assert.strictEqual(CORE.isDefendTargetDestroyed(1), false);

  // 5. Labels
  assert.strictEqual(CORE.objectiveLabel(true, 50, 'hold'), 'HOLDING — 50%');
  assert.strictEqual(CORE.objectiveLabel(false, 50, 'hold'), 'RETURN TO THE ZONE — 50%');
  assert.strictEqual(CORE.objectiveLabel(true, 80, 'defend'), 'DEFEND GENERATOR — 80%');
  assert.strictEqual(CORE.objectiveLabel(false, 0, 'retrieve'), 'RECOVER INTEL');
  assert.strictEqual(CORE.objectiveLabel(true, 100, 'retrieve'), 'DELIVER INTEL TO BASE');
  assert.strictEqual(CORE.objectiveLabel(true, 1, 'demolition'), 'DEMOLITION: 1/2 SITES');

  // 6. Checkpoint state serialization and validation
  const cpState = {
    wave: 4, score: 1000, difficulty: 'regular', weapons: [{ gi: 0, ammo: 30, reserve: 90 }],
    objectivesCompleted: 1,
    objectiveState: { type: 'defend', done: false, failed: false, hp: 450, x: 12.5, z: -8.0, maxHealth: 500 }
  };
  const cp = CORE.makeCheckpoint(cpState);
  assert.strictEqual(cp.objectivesCompleted, 1);
  assert.strictEqual(cp.objectiveState.type, 'defend');
  assert.strictEqual(cp.objectiveState.x, 12.5);
  assert.strictEqual(cp.objectiveState.z, -8.0);
  assert.strictEqual(cp.objectiveState.hp, 450);

  const validated = CORE.validateCheckpoint(cp, 4, 100);
  assert.strictEqual(validated.objectivesCompleted, 1);
  assert.strictEqual(validated.objectiveState.type, 'defend');
  assert.strictEqual(validated.objectiveState.x, 12.5);
  assert.strictEqual(validated.objectiveState.z, -8.0);
  assert.strictEqual(validated.objectiveState.hp, 450);

  // 7. Full round-trip for retrieve, demolition, and hold checkpoint state
  const retrieveCp = CORE.makeCheckpoint({
    wave: 8, score: 2000, weapons: [{ gi: 0, ammo: 30, reserve: 90 }],
    objectiveState: { type: 'retrieve', done: false, failed: false, x: 14, z: -20, intel: { x: 14, z: -20, pickedUp: true }, dropoff: { x: 0, z: 0 } }
  });
  assert.strictEqual(retrieveCp.objectiveState.intel.pickedUp, true);
  const validatedRetrieve = CORE.validateCheckpoint(retrieveCp, 4, 100);
  assert.strictEqual(validatedRetrieve.objectiveState.intel.pickedUp, true);
  assert.strictEqual(validatedRetrieve.objectiveState.intel.x, 14);

  const demoCp = CORE.makeCheckpoint({
    wave: 12, score: 3000, weapons: [{ gi: 0, ammo: 30, reserve: 90 }],
    objectiveState: {
      type: 'demolition', done: false, failed: false,
      sites: [{ x: 5, z: 10, planted: true, t: 3.0 }, { x: -5, z: 15, planted: false, t: 1.2 }]
    }
  });
  assert.strictEqual(demoCp.objectiveState.sites[0].planted, true);
  assert.strictEqual(demoCp.objectiveState.sites[1].planted, false);
  const validatedDemo = CORE.validateCheckpoint(demoCp, 4, 100);
  assert.strictEqual(validatedDemo.objectiveState.sites[0].planted, true);
  assert.strictEqual(validatedDemo.objectiveState.sites[1].planted, false);
  assert.strictEqual(validatedDemo.objectiveState.sites[1].t, 1.2);

  const holdCp = CORE.makeCheckpoint({
    wave: 16, score: 4000, weapons: [{ gi: 0, ammo: 30, reserve: 90 }],
    objectiveState: { type: 'hold', done: false, failed: false, x: 22, z: -18, t: 25.5 }
  });
  assert.strictEqual(holdCp.objectiveState.t, 25.5);
  const validatedHold = CORE.validateCheckpoint(holdCp, 4, 100);
  assert.strictEqual(validatedHold.objectiveState.t, 25.5);
  assert.strictEqual(validatedHold.objectiveState.x, 22);
});


test('milestone 4: Wave 15 Extraction rules, scheduling, surge timer, LZ detection, and cinematic step', () => {
  // 1. Constants
  assert.strictEqual(CORE.EXTRACTION_WAVE, 15, 'extraction wave must be wave 15');
  assert.strictEqual(CORE.EXTRACTION_SURGE_TIME, 90, 'surge must last 90 seconds per roadmap');
  assert.strictEqual(CORE.EXTRACTION_LZ_RADIUS, 5.0, 'LZ radius must be 5.0m');
  assert.strictEqual(CORE.EXTRACTION_CINEMATIC_DURATION, 3.0, 'cinematic must last 3.0s');
  assert.strictEqual(CORE.EXTRACTION_ROTOR_WASH_RADIUS, 16.0, 'rotor wash radius must be 16m');

  // 2. Scheduling
  assert.strictEqual(CORE.isExtractionWave(15, false), true, 'wave 15 in standard survival must be extraction wave');
  assert.strictEqual(CORE.isExtractionWave(14, false), false, 'wave 14 must not be extraction wave');
  assert.strictEqual(CORE.isExtractionWave(16, false), false, 'wave 16 must not be extraction wave');
  assert.strictEqual(CORE.isExtractionWave(15, true), false, 'endless mode at wave 15 must not repeat extraction wave');

  // 3. Surge progress and archetypes
  assert.strictEqual(CORE.extractionSurgeProgress(90, 90), 0.0);
  assert.strictEqual(CORE.extractionSurgeProgress(45, 90), 0.5);
  assert.strictEqual(CORE.extractionSurgeProgress(0, 90), 1.0);
  assert.strictEqual(CORE.extractionSurgeProgress(-5, 90), 1.0);

  const roster = CORE.ENEMY_KIND_UNLOCK;
  const kinds = roster.map((_, i) => CORE.pickExtractionSurgeKind((i + 0.5) / roster.length));
  assert.deepStrictEqual(new Set(kinds), new Set(roster.map(e => e.kind)), 'extraction surge must include every production archetype');

  // 4. LZ detection
  assert.strictEqual(CORE.isPlayerInsideLz(0, 0, 0, 0, 5.0), true);
  assert.strictEqual(CORE.isPlayerInsideLz(3.0, 3.0, 0, 0, 5.0), true);
  assert.strictEqual(CORE.isPlayerInsideLz(4.0, 4.0, 0, 0, 5.0), false, 'hypot(4, 4) > 5.0');

  // 5. Rotor wash impulse
  const pushNear = CORE.rotorWashImpulse(2, 0, 0, 0, 16.0, 10.0);
  assert.ok(pushNear.vx > 0, 'rotor wash must push outward along x');
  assert.strictEqual(pushNear.vz, 0);
  const pushFar = CORE.rotorWashImpulse(20, 0, 0, 0, 16.0, 10.0);
  assert.strictEqual(pushFar.vx, 0, 'outside rotor wash radius must have 0 force');
  assert.strictEqual(pushFar.vz, 0);

  // 6. Cinematic step
  const step1 = CORE.extractionCinematicStep(0, 1.0, 3.0);
  assert.strictEqual(step1.nextTimer, 1.0);
  assert.strictEqual(step1.complete, false);
  const step2 = CORE.extractionCinematicStep(2.5, 0.6, 3.0);
  assert.strictEqual(step2.nextTimer, 3.1);
  assert.strictEqual(step2.complete, true);
});
