'use strict';
// Core rules: Career stats, XP/rank/unlocks, challenges, pickups, armor, credits, checkpoint saves.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/progression.test.js
const { test, assert, CORE, M4 } = require('./_shared');

test('career stats record personal bests and report what was beaten', () => {
  let s = CORE.defaultStats();
  let r = CORE.mergeRunIntoStats(s, { score: 5000, wave: 7, accuracy: 41, kills: 60 });
  // `beat.rank` joined the contract when XP landed; the three records are what this
  // test is about, so assert on them by name rather than on the object's shape.
  assert.strictEqual(r.beat.score, true);
  assert.strictEqual(r.beat.wave, true);
  assert.strictEqual(r.beat.accuracy, true);
  assert.strictEqual(r.stats.bestScore, 5000);
  assert.strictEqual(r.stats.runs, 1);
  // a worse run must not regress any record, but still counts as a run
  r = CORE.mergeRunIntoStats(r.stats, { score: 100, wave: 2, accuracy: 12, kills: 5 });
  assert.strictEqual(r.beat.score, false);
  assert.strictEqual(r.beat.wave, false);
  assert.strictEqual(r.beat.accuracy, false);
  assert.strictEqual(r.stats.bestScore, 5000);
  assert.strictEqual(r.stats.bestWave, 7);
  assert.strictEqual(r.stats.runs, 2);
  assert.strictEqual(r.stats.totalKills, 65);
  // one record can fall without the others
  r = CORE.mergeRunIntoStats(r.stats, { score: 200, wave: 9, accuracy: 10, kills: 1 });
  assert.strictEqual(r.beat.score, false);
  assert.strictEqual(r.beat.wave, true);
  assert.strictEqual(r.beat.accuracy, false);
});


test('corrupt stored stats never produce a negative or NaN record', () => {
  const s = CORE.sanitizeStats({ bestScore: -50, bestWave: 'abc', bestAccuracy: NaN, runs: Infinity });
  assert.strictEqual(s.bestScore, 0);
  assert.strictEqual(s.bestWave, 0);
  assert.strictEqual(s.bestAccuracy, 0);
  assert.ok(isFinite(s.runs));
});


test('victory checkpoint resume remains a settled victory until endless is chosen', () => {
  assert.deepStrictEqual(CORE.resumeCheckpointState('victory'), {
    phase: 'victory', gameEnded: true, showVictory: true
  });
  assert.deepStrictEqual(CORE.resumeCheckpointState('endless'), {
    phase: 'endless', gameEnded: false, showVictory: false
  });
});


test('endless settlement separates incremental rewards from absolute records', () => {
  const snapshot = { score: 1000, kills: 10, headshots: 2, streaks: 1 };
  const settled = CORE.settlementAccounting(snapshot, {
    score: 3400, wave: 19, accuracy: 73, kills: 15, headshots: 3, streaks: 2
  });
  assert.deepStrictEqual(settled.rewards, {
    score: 2400, wave: 0, accuracy: 0, kills: 5, headshots: 1, streaks: 1
  });
  assert.deepStrictEqual(settled.records, { score: 3400, wave: 19, accuracy: 73 });

  const first = CORE.mergeRunIntoStats(CORE.defaultStats(), {
    score: 1000, wave: 15, accuracy: 50, kills: 10, headshots: 2, victory: true
  });
  const second = CORE.mergeRunIntoStats(first.stats, Object.assign({}, settled.rewards, {
    recordScore: settled.records.score, recordWave: settled.records.wave,
    recordAccuracy: settled.records.accuracy,
    countRun: false, victory: false
  }));
  assert.strictEqual(second.stats.runs, 1);
  assert.strictEqual(second.stats.totalKills, 15);
  assert.ok(second.stats.bestWave >= 19, 'endless progress updates best wave');
  assert.ok(second.stats.bestAccuracy >= 73, 'endless progress updates best accuracy');
  assert.ok(second.stats.xp > first.stats.xp, 'new endless kills/rewards can earn XP');
});


test('re-settling an unchanged endless checkpoint is idempotent', () => {
  const accounting = CORE.settlementAccounting(
    { score: 1000, kills: 10, headshots: 2, streaks: 1 },
    { score: 1000, wave: 15, accuracy: 50, kills: 10, headshots: 2, streaks: 1 }
  );
  assert.deepStrictEqual(accounting.rewards, {
    score: 0, wave: 0, accuracy: 0, kills: 0, headshots: 0, streaks: 0
  });
});


// ---------------------------------------------------------------- GAP-02 (save)
test('checkpoint persists settlement phase, baseline, and streak progress', () => {
  const cp = CORE.makeCheckpoint({
    wave: 15, score: 12000, kills: 90, headshots: 20, shotsFired: 400, shotsHit: 180,
    health: 64, armor: 30, grenades: 2, difficulty: 'veteran', endless: true,
    runPhase: 'endless', settlementSnapshot: { kills: 90, headshots: 20, streaks: 4 },
    streakKills: 7, runStreaksEarned: 4,
    weapons: [{ gi: 0, ammo: 12, reserve: 90 }]
  });
  const back = CORE.validateCheckpoint(JSON.parse(JSON.stringify(cp)), 4);
  assert.strictEqual(back.runPhase, 'endless');
  assert.deepStrictEqual(back.settlementSnapshot, { kills: 90, headshots: 20, streaks: 4 });
  assert.strictEqual(back.streakKills, 7);
  assert.strictEqual(back.runStreaksEarned, 4);
});


test('a checkpoint round-trips through JSON', () => {
  const cp = CORE.makeCheckpoint({
    wave: 7, score: 12000, kills: 90, headshots: 20, shotsFired: 400, shotsHit: 180,
    health: 64, armor: 30, grenades: 2, difficulty: 'veteran', endless: false,
    weapons: [{ gi: 0, ammo: 12, reserve: 90, up: { dmg: 46.8, mag: 35, reserveMax: 240, name: 'M4 UPGRADED', upgraded: true } }, { gi: 1, ammo: 32, reserve: 160 }],
    openDistricts: ['ne'], equipment: { lethal: 'semtex', tactical: 'flash', tacticalCount: 2, fieldCharge: 50, streakBank: ['uav'] }, savedAt: 123
  });
  const back = CORE.validateCheckpoint(JSON.parse(JSON.stringify(cp)), 4);
  assert.strictEqual(back.wave, 7);
  assert.strictEqual(back.difficulty, 'veteran');
  assert.strictEqual(back.weapons[1].reserve, 160);
  assert.strictEqual(back.weapons[0].up.dmg, 46.8);
  assert.deepStrictEqual(back.openDistricts, ['ne']);
  assert.strictEqual(back.equipment.tacticalCount, 2);
  assert.deepStrictEqual(back.equipment.streakBank, ['uav']);
  assert.strictEqual(back.health, 64);
});


test('restored purchased weapons rebuild every authoritative runtime field from config', () => {
  const weaponConfig = [
    { name: 'M4 Carbine', type: 'AR', dmg: 26, rpm: 750, mag: 30, reserveMax: 150,
      reload: 2.1, spread: 0.014, adsSpread: 0.004, recoilV: 0.014, recoilH: 0.006,
      range: 120, auto: true },
    { name: 'MK18 Mod1', type: 'SMG', dmg: 18, rpm: 900, mag: 32, reserveMax: 160,
      reload: 1.9, spread: 0.020, adsSpread: 0.008, recoilV: 0.009, recoilH: 0.005,
      range: 80, auto: true }
  ];
  const raw = {
    v: CORE.SAVE_VERSION, wave: 4,
    weapons: [{ gi: 1, ammo: 7, reserve: 41,
      up: { dmg: 32.4, mag: 48, reserveMax: 240, name: 'MK18 MODDED', upgraded: true } }]
  };
  const back = CORE.validateCheckpoint(JSON.parse(JSON.stringify(raw)), weaponConfig);
  const restored = back.weapons[0].up;
  assert.strictEqual(restored.type, 'SMG');
  assert.strictEqual(restored.rpm, 900);
  assert.strictEqual(restored.reload, 1.9);
  assert.strictEqual(restored.spread, 0.020);
  assert.strictEqual(restored.auto, true);
  assert.strictEqual(restored.dmg, 32.4);
  assert.strictEqual(restored.mag, 48);
  assert.strictEqual(restored.reserveMax, 240);
});


test('a corrupt, hostile or stale checkpoint is rejected rather than loaded', () => {
  assert.strictEqual(CORE.validateCheckpoint(null, 4), null);
  assert.strictEqual(CORE.validateCheckpoint('nope', 4), null);
  assert.strictEqual(CORE.validateCheckpoint({}, 4), null, 'no version');
  assert.strictEqual(CORE.validateCheckpoint({ v: 1, wave: 3, weapons: [{ gi: 0 }] }, 4), null, 'old version dropped');
  assert.strictEqual(CORE.validateCheckpoint({ v: CORE.SAVE_VERSION, wave: 3 }, 4), null, 'no weapons');
  assert.strictEqual(CORE.validateCheckpoint({ v: CORE.SAVE_VERSION, wave: 3, weapons: [] }, 4), null, 'empty weapons');
  assert.strictEqual(CORE.validateCheckpoint({ v: CORE.SAVE_VERSION, wave: 3, weapons: [null] }, 4), null, 'no primary');
});


test('checkpoint preserves health above base max when Juggernaut is persisted', () => {
  const cp = CORE.makeCheckpoint({
    wave: 4, health: 150, perks: ['jugg'], weapons: [{ gi: 0, ammo: 12, reserve: 90 }]
  });
  const back = CORE.validateCheckpoint(JSON.parse(JSON.stringify(cp)), 4, 100);
  assert.strictEqual(back.health, CORE.perkMaxHealth(100, ['jugg']));
});


test('checkpoint values are clamped, so an edited save cannot break a run', () => {
  const cp = CORE.validateCheckpoint({
    v: CORE.SAVE_VERSION, wave: 9e9, score: -5, health: 9999, armor: -3, grenades: 999,
    difficulty: 'godmode', weapons: [{ gi: 99, ammo: -10, reserve: 1e9 }]
  }, 4);
  assert.ok(cp, 'a clampable save still loads');
  assert.ok(cp.wave <= 999 && cp.wave >= 1);
  assert.strictEqual(cp.score, 0);
  assert.strictEqual(cp.health, 100);
  assert.strictEqual(cp.armor, 0);
  assert.ok(cp.grenades <= 9);
  assert.strictEqual(cp.difficulty, 'regular', 'unknown difficulty falls back');
  assert.ok(cp.weapons[0].gi <= 3, 'weapon index clamped to the roster');
  assert.strictEqual(cp.weapons[0].ammo, 0);
});


// ---------------------------------------------------------------- ammo economy
test('ammo drops are guaranteed once the player is effectively dry', () => {
  // A flat 30% roll soft-locked runs: empty both weapons, and you can no longer
  // get the kills that produce drops, nor reach the wave clear that resupplies.
  assert.strictEqual(CORE.ammoDropChance(0, 30), 1, 'completely dry must always drop');
  assert.strictEqual(CORE.ammoDropChance(15, 30), 1, 'half a magazine is dry enough');
  assert.ok(CORE.ammoDropChance(90, 30) <= 0.31, 'three magazines is comfortable: base odds');
  assert.ok(CORE.ammoDropChance(400, 30) <= 0.31, 'plenty of ammo does not inflate drops');
});


test('ammo drop chance rises monotonically as the player runs dry', () => {
  let prev = 0;
  for (let rounds = 180; rounds >= 0; rounds -= 5) {
    const c = CORE.ammoDropChance(rounds, 30);
    assert.ok(c >= prev - 1e-12, `chance dipped at ${rounds} rounds (${c} < ${prev})`);
    assert.ok(c >= 0 && c <= 1, `chance ${c} out of range`);
    prev = c;
  }
});


test('ammo drop chance handles odd magazine sizes and junk input', () => {
  assert.strictEqual(CORE.ammoDropChance(0, 5), 1, 'sniper: 0 rounds still guarantees');
  assert.ok(CORE.ammoDropChance(35, 5) <= 0.31, 'seven sniper magazines is comfortable');
  for (const mag of [0, -1, undefined, NaN]) {
    const c = CORE.ammoDropChance(10, mag);
    assert.ok(isFinite(c) && c >= 0 && c <= 1, `bad mag size ${mag} gave ${c}`);
  }
});


// ============================================================================
// Phase 10 — economy
// ============================================================================

test('credits reward precision over volume', () => {
  assert.ok(CORE.creditsForDamage(true, true) > CORE.creditsForDamage(true, false),
    'a headshot kill pays more than a body kill');
  assert.ok(CORE.creditsForDamage(true, false) > CORE.creditsForDamage(false, false),
    'a kill pays more than a hit');
  assert.ok(CORE.creditsForDamage(false, true) === CORE.creditsForDamage(false, false),
    'a non-lethal headshot is still just a hit');
});


test('wave credits scale with the wave', () => {
  assert.ok(CORE.creditsForWave(10) > CORE.creditsForWave(1));
  assert.strictEqual(CORE.creditsForWave(0), CORE.creditsForWave(1), 'never zero or negative');
  assert.strictEqual(CORE.creditsForWave(-5), CORE.creditsForWave(1));
});


test('a checkpoint carries credits across a resume', () => {
  const cp = CORE.makeCheckpoint({
    wave: 6, score: 4200, kills: 40, headshots: 9, shotsFired: 300, shotsHit: 150,
    health: 80, armor: 20, grenades: 2, credits: 3175,
    difficulty: 'veteran', endless: false, weapons: [{ gi: 0, ammo: 12, reserve: 90 }, null]
  });
  assert.strictEqual(CORE.validateCheckpoint(cp).credits, 3175,
    'resuming must neither refund nor confiscate what the player banked');
});


test('a corrupt credit field is clamped, not trusted', () => {
  const good = CORE.makeCheckpoint({
    wave: 3, score: 100, kills: 5, headshots: 1, shotsFired: 30, shotsHit: 12,
    health: 90, armor: 10, grenades: 1, credits: 500,
    difficulty: 'regular', endless: false, weapons: [{ gi: 0, ammo: 30, reserve: 60 }, null]
  });
  for (const bad of ['lots', -500, NaN, Infinity, null, undefined, {}]) {
    const raw = Object.assign({}, good, { credits: bad });
    const out = CORE.validateCheckpoint(raw);
    assert.ok(out, 'a bad credit value must not reject an otherwise valid save');
    assert.strictEqual(out.credits, 0, 'it is clamped to zero instead of trusted: ' + String(bad));
  }
});


// ---- Checkpoint round-trip ----
test('a checkpoint carries perks and plates', () => {
  const cp = CORE.makeCheckpoint({
    wave: 9, score: 9000, kills: 80, headshots: 20, shotsFired: 500, shotsHit: 300,
    health: 120, armor: 50, grenades: 2, credits: 4000,
    perks: ['jugg', 'reload'], plates: 2,
    difficulty: 'veteran', endless: false, weapons: [{ gi: 0, ammo: 30, reserve: 150 }, null]
  });
  const v = CORE.validateCheckpoint(cp);
  assert.deepStrictEqual(v.perks, ['jugg', 'reload']);
  assert.strictEqual(v.plates, 2);
});


test('a perk key that no longer exists does not resurrect on load', () => {
  const cp = CORE.makeCheckpoint({
    wave: 9, score: 1, kills: 1, headshots: 0, shotsFired: 1, shotsHit: 1,
    health: 50, armor: 0, grenades: 0, credits: 0,
    perks: ['jugg', 'removed_in_a_later_version', 'reload'], plates: 0,
    difficulty: 'regular', endless: false, weapons: [{ gi: 0, ammo: 1, reserve: 1 }, null]
  });
  assert.deepStrictEqual(CORE.validateCheckpoint(cp).perks, ['jugg', 'reload']);
});


test('a corrupt perk or plate field is clamped, not trusted', () => {
  const good = CORE.makeCheckpoint({
    wave: 3, score: 1, kills: 1, headshots: 0, shotsFired: 1, shotsHit: 1,
    health: 50, armor: 0, grenades: 0, credits: 0, perks: [], plates: 0,
    difficulty: 'regular', endless: false, weapons: [{ gi: 0, ammo: 1, reserve: 1 }, null]
  });
  for (const bad of ['jugg', 7, null, { jugg: true }]) {
    const v = CORE.validateCheckpoint(Object.assign({}, good, { perks: bad }));
    assert.ok(v, 'a bad perk list must not reject an otherwise valid save');
    assert.deepStrictEqual(v.perks, [], 'perks: ' + JSON.stringify(bad));
  }
  for (const bad of [-3, 99, 'three', NaN]) {
    const v = CORE.validateCheckpoint(Object.assign({}, good, { plates: bad }));
    assert.ok(v.plates >= 0 && v.plates <= CORE.PLATE_MAX, 'plates: ' + String(bad));
  }
});


test('a save can never carry more perks than there are slots', () => {
  const good = CORE.makeCheckpoint({
    wave: 3, score: 1, kills: 1, headshots: 0, shotsFired: 1, shotsHit: 1,
    health: 50, armor: 0, grenades: 0, credits: 0,
    perks: CORE.PERKS.map((p) => p.key), plates: 0,
    difficulty: 'regular', endless: false, weapons: [{ gi: 0, ammo: 1, reserve: 1 }, null]
  });
  assert.ok(CORE.validateCheckpoint(good).perks.length <= CORE.PERK_SLOTS);
});


// ============================================================================
// Phase 13 — meta progression
// ============================================================================

test('rank thresholds ascend and rank 1 is free', () => {
  assert.strictEqual(CORE.xpForRank(1), 0, 'a new player starts at rank 1');
  assert.strictEqual(CORE.xpForRank(0), 0, 'and no rank below it costs anything');
  for (let r = 2; r <= CORE.MAX_RANK; r++) {
    assert.ok(CORE.xpForRank(r) > CORE.xpForRank(r - 1), 'rank ' + r + ' must cost more');
  }
});


test('later ranks cost more than earlier ones', () => {
  // A flat curve makes rank 19 feel the same as rank 2. "Never decreases" is not
  // enough to catch that — a straight line satisfies it — so require the last step
  // to be meaningfully larger than the first.
  let prevStep = 0;
  const steps = [];
  for (let r = 2; r <= CORE.MAX_RANK; r++) {
    const step = CORE.xpForRank(r) - CORE.xpForRank(r - 1);
    assert.ok(step >= prevStep, 'the curve flattened at rank ' + r);
    steps.push(step);
    prevStep = step;
  }
  assert.ok(steps[steps.length - 1] > steps[0] * 2,
    'the last rank must cost far more than the first: ' +
    steps[0] + ' -> ' + steps[steps.length - 1]);
});


test('rank is derived from XP, so a corrupt rank cannot exist', () => {
  assert.strictEqual(CORE.rankForXp(0), 1);
  assert.strictEqual(CORE.rankForXp(-9999), 1, 'negative XP is still rank 1');
  assert.strictEqual(CORE.rankForXp(CORE.xpForRank(5)), 5, 'exactly on a threshold ranks up');
  assert.strictEqual(CORE.rankForXp(CORE.xpForRank(5) - 1), 4, 'one short does not');
  assert.strictEqual(CORE.rankForXp(1e12), CORE.MAX_RANK, 'and it caps');
});


test('the rank bar is full at max rank, not empty', () => {
  const mid = CORE.rankProgress(CORE.xpForRank(3));
  assert.strictEqual(mid.rank, 3);
  assert.strictEqual(mid.max, false);
  assert.ok(mid.pct >= 0 && mid.pct < 1);
  const max = CORE.rankProgress(1e12);
  assert.strictEqual(max.max, true);
  assert.strictEqual(max.pct, 1, 'a maxed bar reading empty looks like a bug');
});


test('rank progress never divides by zero or reports nonsense', () => {
  for (const xp of [0, 1, 500, 5000, 50000, 1e9]) {
    const p = CORE.rankProgress(xp);
    assert.ok(isFinite(p.pct) && p.pct >= 0 && p.pct <= 1, 'xp ' + xp + ' gave pct ' + p.pct);
    assert.ok(p.rank >= 1 && p.rank <= CORE.MAX_RANK);
  }
});


test('XP rewards difficulty rather than duration', () => {
  const base = { kills: 100, headshots: 0, wave: 5, accuracy: 20 };
  const moreHeads = Object.assign({}, base, { headshots: 40 });
  const deeper = Object.assign({}, base, { wave: 10 });
  const sharper = Object.assign({}, base, { accuracy: 70 });
  assert.ok(CORE.runXp(moreHeads) > CORE.runXp(base), 'headshots are worth more');
  assert.ok(CORE.runXp(deeper) > CORE.runXp(base), 'getting further is worth more');
  assert.ok(CORE.runXp(sharper) > CORE.runXp(base), 'accuracy is worth more');
});


test('wave value accelerates, so progress beats repetition', () => {
  // Comparing one deep run against fourteen shallow ones proves nothing — fourteen
  // runs bank fourteen runs' worth of kills. The property that actually matters is
  // that each wave is worth MORE than the one before, so pushing deeper pays better
  // per run than restarting.
  assert.ok(CORE.runXp({ wave: 10 }) > CORE.runXp({ wave: 5 }) * 2,
    'wave value must accelerate, not stay linear');
  let prevStep = 0;
  for (let w = 2; w <= 20; w++) {
    const step = CORE.runXp({ wave: w }) - CORE.runXp({ wave: w - 1 });
    assert.ok(step >= prevStep, 'wave ' + w + ' is worth less than the step before it');
    prevStep = step;
  }
  // And with kills held equal, the deeper run wins outright.
  const deep = CORE.runXp({ kills: 50, headshots: 0, wave: 14, accuracy: 30 });
  const shallow = CORE.runXp({ kills: 50, headshots: 0, wave: 1, accuracy: 30 });
  assert.ok(deep > shallow * 3, 'same kills, far deeper: ' + deep + ' vs ' + shallow);
});


test('a victory is worth more than dying on the last wave', () => {
  const run = { kills: 300, headshots: 60, wave: 15, accuracy: 45 };
  assert.ok(CORE.runXp(Object.assign({}, run, { victory: true })) > CORE.runXp(run));
});


test('XP is never negative and tolerates a missing or junk run', () => {
  assert.strictEqual(CORE.runXp(null), 0);
  assert.strictEqual(CORE.runXp(undefined), 0);
  assert.strictEqual(CORE.runXp({}), 0);
  assert.ok(CORE.runXp({ kills: -50, headshots: -9, wave: -3, accuracy: -100 }) >= 0);
  assert.ok(isFinite(CORE.runXp({ kills: 1e9, wave: 1e9, accuracy: 1e9 })));
});


test('accuracy is clamped, so a bogus 900% does not mint XP', () => {
  const fair = CORE.runXp({ kills: 10, headshots: 0, wave: 1, accuracy: 100 });
  const bogus = CORE.runXp({ kills: 10, headshots: 0, wave: 1, accuracy: 900 });
  assert.strictEqual(bogus, fair);
});


// ---- Weapon unlocks ----
test('all base weapons are available at rank 1', () => {
  for (let i = 0; i < CORE.WEAPON_UNLOCK_RANK.length; i++) {
    assert.strictEqual(CORE.weaponUnlocked(i, 1), true, 'weapon ' + i);
  }
});


test('a weapon unlock never un-unlocks as rank climbs', () => {
  for (let i = 0; i < 4; i++) {
    let seen = false;
    for (let r = 1; r <= CORE.MAX_RANK; r++) {
      const u = CORE.weaponUnlocked(i, r);
      if (seen) assert.strictEqual(u, true, 'weapon ' + i + ' re-locked at rank ' + r);
      if (u) seen = true;
    }
    assert.strictEqual(seen, true, 'weapon ' + i + ' never unlocks at all');
  }
});


test('an unknown weapon index is unlocked rather than unreachable', () => {
  // A weapon added to CFG without a rank entry must be usable, not a dead card.
  assert.strictEqual(CORE.weaponUnlocked(99, 1), true);
  assert.strictEqual(CORE.weaponUnlockRank(99), 1);
});


test('every unlock rank is reachable', () => {
  for (let i = 0; i < CORE.WEAPON_UNLOCK_RANK.length; i++) {
    assert.ok(CORE.weaponUnlockRank(i) <= CORE.MAX_RANK,
      'weapon ' + i + ' needs rank ' + CORE.weaponUnlockRank(i) + ' but max is ' + CORE.MAX_RANK);
  }
});


// ---- Challenges ----
test('every challenge names a stat the store actually has', () => {
  const stats = CORE.defaultStats();
  for (const c of CORE.CHALLENGES) {
    assert.ok(Object.prototype.hasOwnProperty.call(stats, c.stat),
      c.key + ' tracks "' + c.stat + '", which is not a stat');
    assert.ok(c.target > 0, c.key + ' needs a target');
    assert.ok(c.name && c.blurb, c.key + ' needs a name and a blurb');
  }
});


test('challenge keys are unique', () => {
  const keys = CORE.CHALLENGES.map((c) => c.key);
  assert.strictEqual(new Set(keys).size, keys.length);
});


test('nothing is complete on a fresh save and progress is reported honestly', () => {
  const fresh = CORE.defaultStats();
  assert.strictEqual(CORE.challengesDone(fresh), 0);
  for (const c of CORE.CHALLENGES) {
    const p = CORE.challengeProgress(fresh, c);
    assert.strictEqual(p.done, false);
    assert.strictEqual(p.pct, 0);
  }
});


test('a challenge completes exactly at its target and stays complete', () => {
  const def = CORE.CHALLENGES.filter((c) => c.stat === 'totalKills')[0];
  const just = CORE.challengeProgress({ totalKills: def.target }, def);
  assert.strictEqual(just.done, true);
  assert.strictEqual(just.pct, 1);
  const short = CORE.challengeProgress({ totalKills: def.target - 1 }, def);
  assert.strictEqual(short.done, false);
  const over = CORE.challengeProgress({ totalKills: def.target * 10 }, def);
  assert.strictEqual(over.done, true);
  assert.strictEqual(over.pct, 1, 'the bar must not overflow past full');
});


test('challenge progress survives corrupt stats', () => {
  for (const bad of [null, undefined, 'nope', { totalKills: 'lots' }, { totalKills: NaN }]) {
    const p = CORE.challengeProgress(bad, CORE.CHALLENGES[0]);
    assert.ok(isFinite(p.pct) && p.pct >= 0 && p.pct <= 1, JSON.stringify(bad));
    assert.strictEqual(p.done, false);
  }
});


// ---- The run -> stats -> rank round trip ----
test('a run banks XP, headshots and streaks into the career store', () => {
  const run = { score: 9000, wave: 12, accuracy: 50, kills: 150, headshots: 40, streaks: 3 };
  const r = CORE.mergeRunIntoStats(CORE.defaultStats(), run);
  assert.strictEqual(r.stats.totalKills, 150);
  assert.strictEqual(r.stats.totalHeadshots, 40);
  assert.strictEqual(r.stats.totalStreaks, 3);
  assert.strictEqual(r.stats.xp, CORE.runXp(run));
  assert.strictEqual(r.xpGained, CORE.runXp(run));
  assert.strictEqual(r.rank, CORE.rankForXp(r.stats.xp));
});


test('ranking up is reported once, on the run that does it', () => {
  let stats = CORE.defaultStats();
  const tiny = { score: 1, wave: 1, accuracy: 0, kills: 1, headshots: 0, streaks: 0 };
  let sawRankUp = 0, ranks = [1];
  for (let i = 0; i < 12; i++) {
    const r = CORE.mergeRunIntoStats(stats, tiny);
    stats = r.stats;
    if (r.beat.rank) sawRankUp++;
    ranks.push(r.rank);
  }
  const distinct = new Set(ranks).size - 1;
  assert.strictEqual(sawRankUp, distinct,
    'a rank-up must be announced exactly as often as the rank actually changes');
});


test('a run with no XP does not rank anyone up', () => {
  const r = CORE.mergeRunIntoStats(CORE.defaultStats(), {});
  assert.strictEqual(r.xpGained, 0);
  assert.strictEqual(r.beat.rank, false);
  assert.strictEqual(r.rank, 1);
});


test('career XP accumulates across runs rather than replacing', () => {
  const run = { score: 1, wave: 4, accuracy: 20, kills: 30, headshots: 5 };
  const a = CORE.mergeRunIntoStats(CORE.defaultStats(), run);
  const b = CORE.mergeRunIntoStats(a.stats, run);
  assert.strictEqual(b.stats.xp, a.stats.xp * 2);
  assert.strictEqual(b.stats.runs, 2);
});


test('a corrupt XP total is clamped, not trusted', () => {
  for (const bad of [-5000, NaN, Infinity, 'loads', null]) {
    const s = CORE.sanitizeStats({ xp: bad });
    assert.ok(isFinite(s.xp) && s.xp >= 0, 'xp: ' + String(bad));
    assert.ok(CORE.rankForXp(s.xp) >= 1);
  }
});


test('medDropChance scales smoothly with health deficit without binary cliffing', () => {
  assert.strictEqual(CORE.MED_DROP_BASE, 0.15);
  assert.strictEqual(CORE.MED_DROP_CRITICAL, 0.50);
  // Comfortable health (>= 75% max HP) produces base chance
  assert.strictEqual(CORE.medDropChance(100, 100), 0.15);
  assert.strictEqual(CORE.medDropChance(75, 100), 0.15);
  // Critical health (0 HP) yields peak emergency chance
  assert.strictEqual(CORE.medDropChance(0, 100), 0.50);
  // Mid health (50 HP) ramps smoothly (~0.189) rather than jumping to 0.70+
  const mid = CORE.medDropChance(50, 100);
  assert.ok(mid > 0.15 && mid < 0.25, `mid chance ${mid} should be smoothly elevated above base`);
  // Low health (25 HP) ramps higher (~0.305)
  const low = CORE.medDropChance(25, 100);
  assert.ok(low > mid && low < 0.40, `low chance ${low} should exceed mid chance`);
  // Monotonically non-decreasing as health decreases from 100 to 0
  let prev = 0;
  for (let hp = 100; hp >= 0; hp -= 2) {
    const c = CORE.medDropChance(hp, 100);
    assert.ok(c >= prev - 1e-12, `chance dipped at ${hp} HP (${c} < ${prev})`);
    assert.ok(c >= 0 && c <= 1, `chance ${c} out of [0, 1] range`);
    prev = c;
  }
  // Scavenger perk multiplier scales both base and critical chances
  assert.strictEqual(Math.round(CORE.medDropChance(100, 100, 1.6) * 100) / 100, 0.24);
  assert.strictEqual(Math.round(CORE.medDropChance(0, 100, 1.6) * 100) / 100, 0.80);
  // Tolerates invalid/NaN/omitted inputs safely
  assert.strictEqual(CORE.medDropChance(undefined), 0.15);
  assert.strictEqual(CORE.medDropChance(NaN, 100), 0.15);
  assert.strictEqual(CORE.medDropChance('50', 100), 0.15);
});


test('pickupDropKind resolves ammo, medkit, and empty drops deterministically', () => {
  // ammoChance priority: roll < ammoChance gives ammo
  assert.strictEqual(CORE.pickupDropKind(0.10, 0.30, 0.20), 'ammo');
  assert.strictEqual(CORE.pickupDropKind(0.29, 0.30, 0.20), 'ammo');
  // medChance: roll between ammoChance and ammoChance + medChance gives med
  assert.strictEqual(CORE.pickupDropKind(0.30, 0.30, 0.20), 'med');
  assert.strictEqual(CORE.pickupDropKind(0.45, 0.30, 0.20), 'med');
  // roll above total chance drops nothing
  assert.strictEqual(CORE.pickupDropKind(0.50, 0.30, 0.20), null);
  assert.strictEqual(CORE.pickupDropKind(0.95, 0.30, 0.20), null);
  // Complete ammo exhaustion (ammoChance = 1.0) guarantees ammo drop
  assert.strictEqual(CORE.pickupDropKind(0.99, 1.0, 0.50), 'ammo');
  // Degenerate/invalid input handling
  assert.strictEqual(CORE.pickupDropKind(-0.1, 0.30, 0.20), null);
  assert.strictEqual(CORE.pickupDropKind(NaN, 0.30, 0.20), null);
  assert.strictEqual(CORE.pickupDropKind(0.50, NaN, 0.20), null);
  assert.strictEqual(CORE.pickupDropKind(undefined, 0.30, 0.20), null);
});


test('resolveArmorDamage absorbs damage, protects health, and tracks armor depletion', () => {
  assert.strictEqual(CORE.ARMOR_ABSORB_RATIO, 0.65);

  // Normal absorption with comfortable armor (50 armor, 20 incoming damage)
  // 65% of 20 = 13 absorbed by armor, 7 penetrates to health, 37 armor remaining
  const r1 = CORE.resolveArmorDamage(20, 50);
  assert.strictEqual(r1.absorbed, 13);
  assert.strictEqual(r1.healthDamage, 7);
  assert.strictEqual(r1.remainingArmor, 37);

  // Partial armor depletion when damage exceeds available armor
  // 20 damage at 0.65 wanted 13 armor, but only 8 armor is available
  // absorbed = 8, health takes 20 - 8 = 12, armor is reduced to 0
  const r2 = CORE.resolveArmorDamage(20, 8);
  assert.strictEqual(r2.absorbed, 8);
  assert.strictEqual(r2.healthDamage, 12);
  assert.strictEqual(r2.remainingArmor, 0);

  // Zero armor: full damage passes to health
  const r3 = CORE.resolveArmorDamage(25, 0);
  assert.strictEqual(r3.absorbed, 0);
  assert.strictEqual(r3.healthDamage, 25);
  assert.strictEqual(r3.remainingArmor, 0);

  // Custom absorption ratio override
  const r4 = CORE.resolveArmorDamage(30, 50, 0.80);
  assert.strictEqual(r4.absorbed, 24);
  assert.strictEqual(r4.healthDamage, 6);
  assert.strictEqual(r4.remainingArmor, 26);

  // Degenerate, zero, negative, and invalid inputs
  const zeroDmg = CORE.resolveArmorDamage(0, 50);
  assert.strictEqual(zeroDmg.absorbed, 0);
  assert.strictEqual(zeroDmg.healthDamage, 0);
  assert.strictEqual(zeroDmg.remainingArmor, 50);

  const negDmg = CORE.resolveArmorDamage(-10, 50);
  assert.strictEqual(negDmg.absorbed, 0);
  assert.strictEqual(negDmg.healthDamage, 0);
  assert.strictEqual(negDmg.remainingArmor, 50);

  const nanDmg = CORE.resolveArmorDamage(NaN, 50);
  assert.strictEqual(nanDmg.absorbed, 0);
  assert.strictEqual(nanDmg.healthDamage, 0);
  assert.strictEqual(nanDmg.remainingArmor, 50);

  const nanArmor = CORE.resolveArmorDamage(20, NaN);
  assert.strictEqual(nanArmor.absorbed, 0);
  assert.strictEqual(nanArmor.healthDamage, 20);
  assert.strictEqual(nanArmor.remainingArmor, 0);
});


test('regression: CORE.makeCheckpoint and validateCheckpoint preserve mapId and validate map-specific districts', () => {
  const dummyState = {
    wave: 3, score: 500, kills: 10, headshots: 2,
    shotsFired: 50, shotsHit: 30, health: 100, armor: 50, grenades: 2,
    credits: 1500, perks: ['jugg'], plates: 2, difficulty: 'regular',
    endless: false, runPhase: 'active', weapons: [{ gi: 0, ammo: 30, reserve: 90, up: null }],
    openDistricts: ['hangar'], mapId: 'snowy'
  };

  const cp = CORE.makeCheckpoint(dummyState);
  assert.strictEqual(cp.mapId, 'snowy', 'makeCheckpoint must serialize mapId');
  assert.deepStrictEqual(cp.openDistricts, ['hangar'], 'makeCheckpoint must serialize openDistricts');

  const validated = CORE.validateCheckpoint(cp, 4, 100);
  assert.ok(validated, 'checkpoint must validate');
  assert.strictEqual(validated.mapId, 'snowy', 'validateCheckpoint must retain mapId');
  assert.deepStrictEqual(validated.openDistricts, ['hangar'], 'validateCheckpoint must retain valid snowy district');

  // Discards districts invalid for the map
  const cpCrossMap = Object.assign({}, cp, { mapId: 'snowy', openDistricts: ['hangar', 'ne'] });
  const validatedCross = CORE.validateCheckpoint(cpCrossMap, 4, 100);
  assert.deepStrictEqual(validatedCross.openDistricts, ['hangar'], 'must discard urban district ne on snowy map');

  // Urban map validates urban districts and discards snowy districts
  const cpUrban = Object.assign({}, cp, { mapId: 'urban', openDistricts: ['hangar', 'ne', 'sw'] });
  const validatedUrban = CORE.validateCheckpoint(cpUrban, 4, 100);
  assert.strictEqual(validatedUrban.mapId, 'urban');
  assert.deepStrictEqual(validatedUrban.openDistricts, ['ne', 'sw'], 'must discard snowy district on urban map');

  // Legacy checkpoints without mapId default to urban
  const cpLegacy = Object.assign({}, cp);
  delete cpLegacy.mapId;
  const validatedLegacy = CORE.validateCheckpoint(cpLegacy, 4, 100);
  assert.strictEqual(validatedLegacy.mapId, 'urban', 'legacy checkpoint without mapId must default to urban');
  assert.deepStrictEqual(validatedLegacy.openDistricts, [], 'legacy checkpoint with hangar on urban must discard hangar');
});


test('milestone 3: career stats tracks per-map best score and best wave independently', () => {
  const initial = CORE.defaultStats();
  assert.ok(initial.mapStats, 'defaultStats must include mapStats dictionary');
  assert.ok(initial.mapStats.urban && initial.mapStats.snowy, 'mapStats must include urban and snowy entries');
  assert.strictEqual(initial.mapStats.urban.bestScore, 0);
  assert.strictEqual(initial.mapStats.snowy.bestScore, 0);

  // 1. First run on Snowy Compound
  const run1 = { mapId: 'snowy', score: 3200, wave: 7, accuracy: 45, kills: 28 };
  const res1 = CORE.mergeRunIntoStats(initial, run1);
  assert.strictEqual(res1.stats.mapStats.snowy.bestScore, 3200, 'snowy bestScore must be recorded');
  assert.strictEqual(res1.stats.mapStats.snowy.bestWave, 7, 'snowy bestWave must be recorded');
  assert.strictEqual(res1.stats.mapStats.urban.bestScore, 0, 'urban bestScore must remain untouched');
  assert.strictEqual(res1.stats.bestScore, 3200, 'overall bestScore tracks the record');
  assert.strictEqual(res1.beat.score, true);
  assert.strictEqual(res1.beat.mapScore, true);

  // 2. Second run on Urban District with lower score than snowy record
  const run2 = { mapId: 'urban', score: 2100, wave: 5, accuracy: 50, kills: 18 };
  const res2 = CORE.mergeRunIntoStats(res1.stats, run2);
  assert.strictEqual(res2.stats.mapStats.urban.bestScore, 2100, 'urban bestScore must be recorded independently');
  assert.strictEqual(res2.stats.mapStats.urban.bestWave, 5, 'urban bestWave must be recorded independently');
  assert.strictEqual(res2.stats.mapStats.snowy.bestScore, 3200, 'snowy bestScore must be preserved');
  assert.strictEqual(res2.stats.bestScore, 3200, 'overall bestScore remains snowy record');
  assert.strictEqual(res2.beat.score, false, 'overall record was not beaten');
  assert.strictEqual(res2.beat.mapScore, true, 'urban map record was beaten');

  // 3. Third run on Urban beating overall record
  const run3 = { mapId: 'urban', score: 4500, wave: 11, accuracy: 55, kills: 42 };
  const res3 = CORE.mergeRunIntoStats(res2.stats, run3);
  assert.strictEqual(res3.stats.mapStats.urban.bestScore, 4500);
  assert.strictEqual(res3.stats.mapStats.snowy.bestScore, 3200);
  assert.strictEqual(res3.stats.bestScore, 4500, 'overall bestScore updated to urban record');
  assert.strictEqual(res3.beat.score, true);

  // 4. sanitizeStats validates and preserves mapStats
  const sanitized = CORE.sanitizeStats({
    bestScore: 4500,
    mapStats: {
      snowy: { bestScore: '3200', bestWave: '7' },
      urban: { bestScore: 4500, bestWave: 11 }
    }
  });
  assert.strictEqual(sanitized.mapStats.snowy.bestScore, 3200);
  assert.strictEqual(sanitized.mapStats.snowy.bestWave, 7);
  assert.strictEqual(sanitized.mapStats.urban.bestScore, 4500);
  assert.strictEqual(sanitized.mapStats.urban.bestWave, 11);
});
