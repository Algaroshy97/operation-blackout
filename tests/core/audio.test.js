'use strict';
// Core rules: Music, sound variation, ducking, spatial audio.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/audio.test.js
const { test, assert, CORE, settle } = require('./_shared');

test('S5-02: ratio gates low-ammo cues without nagging through the whole magazine', () => {
  const cues = (mag, key) => Array.from({ length: mag }, (_, i) => mag - 1 - i)
    .filter(ammo => CORE.lowAmmoSound(ammo, mag, key) === 'low_ammo');
  assert.deepStrictEqual(cues(6, 'SG'), [2]);
  assert.deepStrictEqual(cues(8, 'PST'), [2, 1]);
  assert.strictEqual(cues(30, 'AR').length, 5);
  assert.deepStrictEqual(cues(100, 'LMG'), [Math.ceil(100 * CORE.AMMO_LOW_RATIO)]);
  assert.deepStrictEqual(cues(8, 'AR'), [2, 1]);
  assert.strictEqual(CORE.lowAmmoSound(0, 6, 'SG'), null);
  assert.strictEqual(CORE.lowAmmoSound(1, 0, 'PST'), null);
});

// Load the real playback functions and recipes without the renderer.
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const audioSource = readFileSync(require.resolve('../../src/50_vfx_audio.js'), 'utf8');

function audioFixture() {
  const nodes = [], timers = [];
  const param = () => ({ value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = (kind) => {
    const n = { kind, into: [], gain: param(), playbackRate: param(), frequency: param(),
      delayTime: param(), Q: param(), pan: param(), start() {}, stop(t) { this.stopsAt = t; },
      connect(to) { this.into.push(to); return to; }, disconnect() { this.into.length = 0; } };
    nodes.push(n);
    return n;
  };
  const ctx = { currentTime: 0, sampleRate: 8000, destination: node('output'),
    createBuffer: (_, length, rate) => ({ duration: length / rate, getChannelData: () => new Float32Array(length) }) };
  for (const kind of ['Gain', 'Delay', 'Convolver', 'BiquadFilter', 'StereoPanner', 'BufferSource', 'Oscillator']) {
    ctx['create' + kind] = () => node(kind);
  }
  const vm = { CORE, ctx, window: {}, player: { pos: { x: 0, y: 1.6, z: 0 }, yaw: 0 }, colliders: [],
    performance: { now: () => 1000 }, setTimeout: (fn, ms) => timers.push({ fn, ms }) };
  const api = runInNewContext(audioSource.slice(audioSource.indexOf('let AC = null;'),
    audioSource.indexOf('// footstep timing')) + `
    AC = ctx;
    ({ SOUND_RECIPES, recipeDuration, playSound, playSound3D, _sndBuffers })`, vm);
  return { ...api, ctx, nodes, timers };
}

test('S5-14: every recipe gets its actual duration at 0.9x plus cleanup slack', () => {
  const { SOUND_RECIPES, recipeDuration } = audioFixture();
  for (const [name, recipe] of Object.entries(SOUND_RECIPES)) {
    const length = Math.max(...recipe.map(layer => layer[layer[0] === 'osc' ? 4 : 1])) + 0.05;
    assert.equal(recipeDuration(recipe), length, name);
    assert.ok(Math.abs(CORE.soundTeardownMs(recipe, 0.9) - (length / 0.9 * 1000 + 100)) < 1e-9, name);
  }
  for (const name of ['explosion', 'explosion_heavy']) assert.ok(recipeDuration(SOUND_RECIPES[name]) >= 1.5, name);
});

test('S5-14: distant layer starts strictly past 30 m while wet mix grows', () => {
  const near = CORE.combatSoundMix(0), edge = CORE.combatSoundMix(30), far = CORE.combatSoundMix(50);
  assert.equal(edge.distant, false);
  assert.equal(CORE.combatSoundMix(30.01).distant, true);
  assert.ok(near.wet < edge.wet && edge.wet < far.wet);
  for (const mix of [near, edge, far]) assert.equal(mix.dry + mix.wet, 1);
});

test('S5-14: positional blasts share the convolver; only far fire adds a crack and thump', () => {
  const { playSound3D, SOUND_RECIPES, _sndBuffers, nodes, timers, ctx } = audioFixture();
  _sndBuffers.explosion = {};
  _sndBuffers.eshot = {};
  playSound3D('explosion', 12, 0, 0, 85);
  const convolver = nodes.find(n => n.kind === 'Convolver');
  assert.ok(convolver);
  assert.equal(nodes.some(n => n.type === 'highpass'), false);
  const first = nodes.find(n => n.kind === 'BufferSource');
  const firstSend = nodes.find(n => n.into.includes(convolver));
  assert.equal(timers[0].ms, CORE.soundTeardownMs(SOUND_RECIPES.explosion, first.playbackRate.value));
  playSound3D('eshot', 40, 0, 0);
  assert.equal(nodes.filter(n => n.kind === 'Convolver').length, 1);
  assert.ok(nodes.some(n => n.type === 'highpass'));
  assert.ok(nodes.some(n => n.kind === 'Oscillator' && n.type === 'sine'));
  timers[0].fn(); // Audio clock has not run yet, as with a suspended context.
  assert.ok(firstSend.into.includes(convolver));
  ctx.currentTime = timers[0].ms / 1000 + 0.01;
  timers[2].fn();
  assert.equal(firstSend.into.length, 0);
  assert.ok(convolver.into.length, 'shared tail must remain connected after a voice is released');
});

test('S5-14: live synthesis loops noise through the long blast tail then stops it', () => {
  const { playSound3D, nodes, timers } = audioFixture();
  playSound3D('explosion_heavy', 8, 0, 0, 85);
  const tail = nodes.find(n => n.kind === 'BufferSource' && n.stopsAt > 1.5);
  assert.ok(tail && tail.loop, 'a finite noise buffer cannot fill the long envelope without looping');
  assert.ok(timers[0].ms > tail.stopsAt * 1000);
});

test('S5-14: long unrelated cues retain their original one-shot noise', () => {
  const { playSound, nodes } = audioFixture();
  playSound('death');
  const noise = nodes.find(n => n.kind === 'BufferSource');
  assert.ok(noise.stopsAt > noise.buffer.duration, 'fixture must exercise noise longer than its buffer');
  assert.equal(Boolean(noise.loop), false);
});

test('S5-14: local class cues feed one slap delay, but UI and spatial shots do not', () => {
  const { playSound, playSound3D, _sndBuffers, nodes } = audioFixture();
  for (const name of ['shot', 'br', 'click']) _sndBuffers[name] = {};
  playSound('shot');
  playSound('br');
  playSound('click');
  playSound3D('shot', 15, 0, 0);
  const delays = nodes.filter(n => n.kind === 'Delay');
  assert.equal(delays.length, 1);
  const throughSlap = nodes.filter(n => n.into.includes(delays[0]));
  assert.equal(throughSlap.length, 2);
  assert.notEqual(throughSlap[0].gain.value, throughSlap[1].gain.value);
});

// ---------------------------------------------------------------- GAP-07
test('combat intensity is silent out of combat and rises with pressure', () => {
  assert.strictEqual(CORE.combatIntensity({ inCombat: false, aliveEnemies: 9 }), 0,
    'between waves the score must settle, not keep pounding');
  assert.strictEqual(CORE.combatIntensity(null), 0);
  const calm = CORE.combatIntensity({ inCombat: true, aliveEnemies: 1, nearestEnemy: 30, health: 100 });
  const busy = CORE.combatIntensity({ inCombat: true, aliveEnemies: 6, nearestEnemy: 30, health: 100 });
  const close = CORE.combatIntensity({ inCombat: true, aliveEnemies: 6, nearestEnemy: 5, health: 100 });
  const dying = CORE.combatIntensity({ inCombat: true, aliveEnemies: 6, nearestEnemy: 5, health: 15 });
  assert.ok(busy > calm, 'more enemies is more intense');
  assert.ok(close > busy, 'closer enemies is more intense');
  assert.ok(dying > close, 'being hurt is more intense');
});


test('combat intensity stays in 0..1 for any input, including nonsense', () => {
  const cases = [
    { inCombat: true, aliveEnemies: 9999, nearestEnemy: -50, health: -100 },
    { inCombat: true, aliveEnemies: 0, nearestEnemy: 1e9, health: 1e9 },
    { inCombat: true },
    { inCombat: true, aliveEnemies: NaN, nearestEnemy: NaN, health: NaN }
  ];
  for (const c of cases) {
    const v = CORE.combatIntensity(c);
    assert.ok(v >= 0 && v <= 1 && isFinite(v), `intensity ${v} out of range for ${JSON.stringify(c)}`);
  }
});


test('soundPlaybackRate applies ±3% jitter around base rate', () => {
  assert.strictEqual(CORE.SOUND_VARIED_RANGE, 0.06);
  assert.strictEqual(CORE.soundPlaybackRate(1, 0.5), 1.0);
  assert.strictEqual(Math.round(CORE.soundPlaybackRate(1, 0) * 100) / 100, 0.97);
  assert.strictEqual(Math.round(CORE.soundPlaybackRate(1, 1) * 100) / 100, 1.03);
  // Custom base rate
  assert.strictEqual(CORE.soundPlaybackRate(1.5, 0.5), 1.5);
  // Default fallbacks for missing/invalid inputs
  assert.strictEqual(CORE.soundPlaybackRate(undefined, 0.5), 1.0);
  assert.strictEqual(CORE.soundPlaybackRate(NaN, 0.5), 1.0);
  assert.strictEqual(CORE.soundPlaybackRate('1', 0.5), 1.0);
  const randSample = CORE.soundPlaybackRate(1);
  assert.ok(randSample >= 0.97 && randSample <= 1.03, 'random sample stays within ±3%');
});


// Warning cues used to slam the whole music bus to 4% with a 3 ms attack on every
// single occurrence. Under enemy fire (whizzes, low-health heartbeat) that pumping
// is what players hear as "the audio lags or stops". A duck must stay audible,
// fade in gently, and be rate limited.
test('musicDuckPlan keeps warning ducks audible, gentle and rate limited', () => {
  // Combat sounds never duck the soundtrack.
  assert.strictEqual(CORE.musicDuckPlan('shot', 10, 0), null);
  assert.strictEqual(CORE.musicDuckPlan('hit', 10, 0), null);
  assert.strictEqual(CORE.musicDuckPlan('enemy_shot', 10, 0), null);
  assert.strictEqual(CORE.musicDuckPlan('', 10, 0), null);
  assert.strictEqual(CORE.musicDuckPlan(null, 10, 0), null);

  const whiz = CORE.musicDuckPlan('bullet_whiz', 10, 0);
  assert.ok(whiz, 'bullet_whiz must still produce a duck plan');
  assert.ok(whiz.level >= 0.5 && whiz.level <= 1,
    `bullet_whiz must stay subtle, got ${whiz.level}`);
  assert.ok(whiz.attack >= 0.03, `attack must avoid clicks, got ${whiz.attack}`);
  assert.ok(whiz.hold >= 0.1, `hold must be long enough to be a duck, got ${whiz.hold}`);

  // Death cue may duck deep, but never to silence.
  const down = CORE.musicDuckPlan('player_down', 10, 0);
  assert.ok(down && down.level > 0 && down.level <= 0.25, 'player_down ducks deep but stays audible');
  // Low-ammo and heartbeat are cues, not mutes.
  const low = CORE.musicDuckPlan('low_ammo', 10, 0);
  const beat = CORE.musicDuckPlan('heartbeat', 10, 0);
  assert.ok(low && low.level >= 0.25, `low_ammo duck too deep: ${low && low.level}`);
  assert.ok(beat && beat.level >= 0.25, `heartbeat duck too deep: ${beat && beat.level}`);

  // Sustained suppression: whizzes 0.1 s apart schedule one duck, not ten.
  assert.ok(CORE.musicDuckPlan('bullet_whiz', 10.0, 9.0), 'first whiz after the gap may duck');
  assert.strictEqual(CORE.musicDuckPlan('bullet_whiz', 10.1, 10.0), null,
    'a whiz inside the minimum gap must not re-schedule the ramp');
  assert.strictEqual(CORE.musicDuckPlan('heartbeat', 10.2, 10.0), null,
    'a different warning cue inside the gap also waits');
  // Once the gap has passed, the next cue ducks again.
  assert.ok(CORE.musicDuckPlan('bullet_whiz', 10.0 + CORE.MUSIC_DUCK_MIN_GAP + 0.01, 10.0));
  // Missing/invalid timestamps never produce a schedule.
  assert.strictEqual(CORE.musicDuckPlan('bullet_whiz', NaN, 0), null);
  assert.strictEqual(CORE.musicDuckPlan('bullet_whiz', 10, NaN) === null, false);
});


test('spatial audio stereo panning reflects angle relative to player orientation', () => {
  assert.strictEqual(CORE.SPATIAL_AUDIO_MAX_DIST, 55);
  assert.strictEqual(CORE.SPATIAL_AUDIO_PAN_BOOST, 1.4);
  assert.strictEqual(CORE.SPATIAL_AUDIO_MIN_VOL, 0.15);

  // Player facing forward (yaw = 0): right is +X, forward is -Z
  // Directly right (dx: 10, dz: 0) -> +1.0 (clamped)
  assert.strictEqual(CORE.spatialAudioPan(10, 0, 0), 1.0);
  // Directly left (dx: -10, dz: 0) -> -1.0 (clamped)
  assert.strictEqual(CORE.spatialAudioPan(-10, 0, 0), -1.0);
  // Directly in front (dx: 0, dz: -10) -> 0.0
  assert.strictEqual(CORE.spatialAudioPan(0, -10, 0), 0);
  // Directly behind (dx: 0, dz: 10) -> 0.0
  assert.strictEqual(CORE.spatialAudioPan(0, 10, 0), 0);

  // Player turned 90 deg right (yaw = -Math.PI / 2): facing +X, right is +Z
  const yawRight = -Math.PI / 2;
  assert.ok(Math.abs(CORE.spatialAudioPan(0, 10, yawRight) - 1.0) < 1e-4);
  assert.ok(Math.abs(CORE.spatialAudioPan(0, -10, yawRight) - (-1.0)) < 1e-4);

  // Degenerate inputs
  assert.strictEqual(CORE.spatialAudioPan(0, 0, 0), 0);
  assert.strictEqual(CORE.spatialAudioPan(10, 0, 'invalid'), 1.0);
});


test('spatial audio distance attenuation scales quadratically to zero at max distance', () => {
  // At zero distance: full volume (1.0)
  assert.strictEqual(CORE.spatialAudioVolume(0, 55, 0.15), 1.0);
  // At max distance: 0 (inaudible)
  assert.strictEqual(CORE.spatialAudioVolume(55, 55, 0.15), 0);
  // Beyond max distance: 0
  assert.strictEqual(CORE.spatialAudioVolume(60, 55, 0.15), 0);
  // Mid distance (27.5 m): 0.15 + 0.85 * 0.25 = 0.3625
  assert.ok(Math.abs(CORE.spatialAudioVolume(27.5, 55, 0.15) - 0.3625) < 1e-4);
  // Default values
  assert.strictEqual(CORE.spatialAudioVolume(0), 1.0);
  assert.strictEqual(CORE.spatialAudioVolume(55), 0);
});


test('spatialAudioParams composes distance, pan, volume and audibility flag', () => {
  // Nearby sound to the right
  const nearRight = CORE.spatialAudioParams(10, 0, 0);
  assert.strictEqual(nearRight.dist, 10);
  assert.strictEqual(nearRight.pan, 1.0);
  assert.strictEqual(nearRight.audible, true);
  assert.ok(nearRight.vol > 0.6 && nearRight.vol < 1.0);

  // Distant sound beyond max distance (60 m > 55 m)
  const distant = CORE.spatialAudioParams(60, 0, 0);
  assert.strictEqual(distant.audible, false);
  assert.strictEqual(distant.vol, 0);
});


test('spatialExplosionParams, tacticalDetonationSound, and grenadeContactSound resolve ordnance audio correctly', () => {
  // Constant verification
  assert.strictEqual(CORE.SPATIAL_EXPLOSION_MAX_DIST, 85);

  // Distant explosion at 70m: within 85m range -> audible
  const distant = CORE.spatialExplosionParams(70, 0, 0);
  assert.strictEqual(distant.audible, true);
  assert.ok(distant.vol > 0);
  assert.strictEqual(distant.pan, 1.0, 'explosion to the right pans full right');

  // Explosion beyond 85m range -> not audible
  const outOfRange = CORE.spatialExplosionParams(90, 0, 0);
  assert.strictEqual(outOfRange.audible, false);
  assert.strictEqual(outOfRange.vol, 0);

  // Centered close explosion at (0, 0) -> full volume, centered pan
  const close = CORE.spatialExplosionParams(0, 0, 0);
  assert.strictEqual(close.audible, true);
  assert.strictEqual(close.pan, 0);
  assert.strictEqual(close.vol, 1.0);

  // Explosion to the left
  const left = CORE.spatialExplosionParams(-30, 0, 0);
  assert.strictEqual(left.audible, true);
  assert.strictEqual(left.pan, -1.0);

  // tacticalDetonationSound mappings
  assert.strictEqual(CORE.tacticalDetonationSound('smoke'), 'explosion');
  assert.strictEqual(CORE.tacticalDetonationSound('blind'), 'headshot');
  assert.strictEqual(CORE.tacticalDetonationSound('stun'), 'pin');
  assert.strictEqual(CORE.tacticalDetonationSound(), 'pin');
  assert.strictEqual(CORE.tacticalDetonationSound('unknown'), 'pin');

  // grenadeContactSound mappings
  assert.strictEqual(CORE.grenadeContactSound(true, 0), 'pin', 'sticky grenade contact clicks pin');
  assert.strictEqual(CORE.grenadeContactSound(true, -5), 'pin', 'sticky grenade ignores velocity');
  assert.strictEqual(CORE.grenadeContactSound(false, -2.5), 'bounce', 'high downward velocity plays bounce');
  assert.strictEqual(CORE.grenadeContactSound(false, 1.5), 'bounce', 'high upward bounce velocity plays bounce');
  assert.strictEqual(CORE.grenadeContactSound(false, 0.5), null, 'low velocity rolling produces no bounce sound');
  assert.strictEqual(CORE.grenadeContactSound(false, 0), null);
  assert.strictEqual(CORE.grenadeContactSound(false, NaN), null);
});


// ---------------------------------------------------------------- WEAPON FIRE & ARMOR AUDIO RULES
test('weaponFireSound resolves distinct acoustic sound identifiers for weapon classes', () => {
  assert.strictEqual(CORE.weaponFireSound('SR'), 'sniper', 'sniper rifle maps to sniper sound');
  assert.strictEqual(CORE.weaponFireSound('SMG'), 'smg', 'submachine gun maps to smg sound');
  assert.strictEqual(CORE.weaponFireSound('BR'), 'br', 'battle rifle maps to br sound');
  assert.strictEqual(CORE.weaponFireSound('AR'), 'shot', 'assault rifle maps to standard shot sound');

  // Fallbacks and safe defaults
  assert.strictEqual(CORE.weaponFireSound(''), 'shot');
  assert.strictEqual(CORE.weaponFireSound(null), 'shot');
  assert.strictEqual(CORE.weaponFireSound(undefined), 'shot');
  assert.strictEqual(CORE.weaponFireSound('UNKNOWN'), 'shot');
});


test('armorDamageSound resolves acoustic block and shatter feedback states', () => {
  // Armor absorbs damage and persists -> block
  assert.strictEqual(CORE.armorDamageSound(50, 30), 'block', 'active armor absorbs damage');
  assert.strictEqual(CORE.armorDamageSound(10, 0.5), 'block', 'partial armor absorbs damage');

  // Armor completely broken down to 0 -> armor_break
  assert.strictEqual(CORE.armorDamageSound(50, 0), 'armor_break', 'depleted armor triggers break sound');
  assert.strictEqual(CORE.armorDamageSound(15, -5), 'armor_break', 'overkilled armor triggers break sound');

  // No initial armor -> null (flesh hit only)
  assert.strictEqual(CORE.armorDamageSound(0, 0), null, 'unarmored player has no armor sound');
  assert.strictEqual(CORE.armorDamageSound(-10, 0), null, 'negative initial armor yields null');
  assert.strictEqual(CORE.armorDamageSound(null, 0), null, 'non-numeric initial armor yields null');
  assert.strictEqual(CORE.armorDamageSound(undefined, undefined), null, 'undefined yields null');
});


test('killConfirmationSound differentiates standard, headshot, and elite kills', () => {
  // Standard body kill on non-elite
  assert.strictEqual(CORE.killConfirmationSound(false, false), 'kill');
  assert.strictEqual(CORE.killConfirmationSound(0, false), 'kill');

  // Precision headshot kill on non-elite
  assert.strictEqual(CORE.killConfirmationSound(true, false), 'kill_headshot');
  assert.strictEqual(CORE.killConfirmationSound(1, false), 'kill_headshot');

  // Elite kill prioritizes authoritative elite audio
  assert.strictEqual(CORE.killConfirmationSound(false, true), 'kill_elite');
  assert.strictEqual(CORE.killConfirmationSound(true, true), 'kill_elite');

  // Fallbacks on missing or invalid inputs
  assert.strictEqual(CORE.killConfirmationSound(), 'kill');
  assert.strictEqual(CORE.killConfirmationSound(null, undefined), 'kill');
});


test('advanceKillStreak, multikillLabel, and multikillSound manage multikill milestones and audio', () => {
  // Window constant
  assert.strictEqual(CORE.MK_WINDOW, 4);
  assert.strictEqual(CORE.MK_MAX_STREAK, 5);

  // Initial kill from cold start
  assert.strictEqual(CORE.advanceKillStreak(0, -99, 10, 4), 1);
  assert.strictEqual(CORE.multikillLabel(1), null);
  assert.strictEqual(CORE.multikillSound(1), null);

  // Chained kills within 4-second window
  assert.strictEqual(CORE.advanceKillStreak(1, 10, 12, 4), 2);
  assert.strictEqual(CORE.multikillLabel(2), 'DOUBLE KILL');
  assert.strictEqual(CORE.multikillSound(2), 'multikill');

  assert.strictEqual(CORE.advanceKillStreak(2, 12, 14.5, 4), 3);
  assert.strictEqual(CORE.multikillLabel(3), 'TRIPLE KILL');
  assert.strictEqual(CORE.multikillSound(3), 'multikill');

  assert.strictEqual(CORE.advanceKillStreak(3, 14.5, 17, 4), 4);
  assert.strictEqual(CORE.multikillLabel(4), 'QUAD KILL');
  assert.strictEqual(CORE.multikillSound(4), 'multikill');

  assert.strictEqual(CORE.advanceKillStreak(4, 17, 20.9, 4), 5);
  assert.strictEqual(CORE.multikillLabel(5), 'RAMPAGE');
  assert.strictEqual(CORE.multikillSound(5), 'multikill');

  // Hitting cap resets streak to 0 so next kill restarts cycle cleanly
  assert.strictEqual(CORE.advanceKillStreak(5, 20.9, 22, 4), 0);
  assert.strictEqual(CORE.multikillLabel(0), null);
  assert.strictEqual(CORE.multikillSound(0), null);

  // Next kill starts fresh streak at 1
  assert.strictEqual(CORE.advanceKillStreak(0, 22, 23, 4), 1);

  // Kill beyond window duration resets to 1
  assert.strictEqual(CORE.advanceKillStreak(3, 10, 15, 4), 1, 'kill after 5s must reset to 1');
  assert.strictEqual(CORE.advanceKillStreak(4, 10, 14.01, 4), 1);

  // Exact boundary edge
  assert.strictEqual(CORE.advanceKillStreak(1, 10, 14.0, 4), 2, 'exact window boundary must count as streak');

  // Input sanitization
  assert.strictEqual(CORE.advanceKillStreak(null, undefined, 5), 1);
  assert.strictEqual(CORE.multikillLabel(6), null);
  assert.strictEqual(CORE.multikillLabel(-1), null);
  assert.strictEqual(CORE.multikillSound(6), null);
});


test('streakActivationSound, fieldUpgradeSound, sentryFireSound, and canMunitionsResupply govern scorestreak audio', () => {
  // Sentry spatial audio distance limit
  assert.strictEqual(CORE.SENTRY_AUDIO_MAX_DIST, 65);

  // Scorestreak activation sound mapping
  assert.strictEqual(CORE.streakActivationSound('uav'), 'streak_uav');
  assert.strictEqual(CORE.streakActivationSound('airstrike'), 'streak_airstrike');
  assert.strictEqual(CORE.streakActivationSound('sentry'), 'streak_sentry');
  assert.strictEqual(CORE.streakActivationSound('unknown'), 'wave');
  assert.strictEqual(CORE.streakActivationSound(null), 'wave');
  assert.strictEqual(CORE.streakActivationSound(undefined), 'wave');

  // Field upgrade deploy and resupply sounds
  assert.strictEqual(CORE.fieldUpgradeSound(true), 'munitions');
  assert.strictEqual(CORE.fieldUpgradeSound(false), 'munitions_resupply');

  // Sentry fire sound
  assert.strictEqual(CORE.sentryFireSound(), 'sentry_shot');

  // Munitions resupply gating
  assert.strictEqual(CORE.canMunitionsResupply(true, false, false), true);
  assert.strictEqual(CORE.canMunitionsResupply(false, true, false), true);
  assert.strictEqual(CORE.canMunitionsResupply(false, false, true), true);
  assert.strictEqual(CORE.canMunitionsResupply(true, true, true), true);
  assert.strictEqual(CORE.canMunitionsResupply(false, false, false), false);
  assert.strictEqual(CORE.canMunitionsResupply(null, undefined, 0), false);
});


test('mantleSound, slideStartSound, footstepCadence, playerFootstepSound, and shouldPlayFootstep govern tactical mobility audio', () => {
  // Sound keys
  assert.strictEqual(CORE.mantleSound(), 'mantle');
  assert.strictEqual(CORE.slideStartSound(), 'slide');

  // Footstep sound resolution
  assert.strictEqual(CORE.playerFootstepSound(false), 'step');
  assert.strictEqual(CORE.playerFootstepSound(true), 'step_crouch');
  assert.strictEqual(CORE.playerFootstepSound(0), 'step');
  assert.strictEqual(CORE.playerFootstepSound(1), 'step_crouch');

  // Cadence constants
  assert.strictEqual(CORE.FOOTSTEP_BASE_CADENCE, 1.0);
  assert.strictEqual(CORE.FOOTSTEP_SPRINT_CADENCE, 1.6);
  assert.strictEqual(CORE.FOOTSTEP_TAC_SPRINT_CADENCE, 2.0);
  assert.strictEqual(CORE.FOOTSTEP_CROUCH_CADENCE, 0.65);

  // Normal walking (no sprint, no tac, no crouch)
  assert.strictEqual(CORE.footstepCadence(false, false, false), 1.0);

  // Standard sprint
  assert.strictEqual(CORE.footstepCadence(true, false, false), 1.6);

  // Tactical sprint (faster cadence)
  assert.strictEqual(CORE.footstepCadence(true, true, false), 2.0);

  // Crouch walking (stealth: slower cadence)
  assert.strictEqual(CORE.footstepCadence(false, false, true), 0.65);

  // Crouch overrides sprint keys
  assert.strictEqual(CORE.footstepCadence(true, false, true), 0.65);
  assert.strictEqual(CORE.footstepCadence(true, true, true), 0.65);

  // shouldPlayFootstep: requires grounded AND horizontal speed > threshold
  assert.strictEqual(CORE.FOOTSTEP_MIN_SPEED, 1.5);
  assert.strictEqual(CORE.shouldPlayFootstep(true, 2.5), true);
  assert.strictEqual(CORE.shouldPlayFootstep(true, 1.5), false);
  assert.strictEqual(CORE.shouldPlayFootstep(true, 1.2), false);
  assert.strictEqual(CORE.shouldPlayFootstep(true, 0), false);
  assert.strictEqual(CORE.shouldPlayFootstep(false, 5.0), false); // airborne
  assert.strictEqual(CORE.shouldPlayFootstep(false, 0), false);

  // Custom minSpeed override
  assert.strictEqual(CORE.shouldPlayFootstep(true, 2.0, 1.0), true);
  assert.strictEqual(CORE.shouldPlayFootstep(true, 2.0, 3.0), false);

  // Edge cases: non-numbers / undefined
  assert.strictEqual(CORE.shouldPlayFootstep(true, NaN), false);
  assert.strictEqual(CORE.shouldPlayFootstep(true, undefined), false);
  assert.strictEqual(CORE.shouldPlayFootstep(false, 10), false);
});


test('adaptive score: intensity smoothing, bus gain, chart, layers and patterns; station and downed audio cues', () => {
  assert.strictEqual(CORE.MUSIC_RISE_RATE, 1.6);
  assert.strictEqual(CORE.MUSIC_FALL_RATE, 0.5);
  assert.strictEqual(CORE.MUSIC_BASE_BUS_GAIN, 0.5);
  assert.strictEqual(CORE.MUSIC_INTENSITY_BUS_SCALE, 0.22);

  // stepMusicIntensity: rises fast, falls slowly, clamps, survives junk
  assert.ok(Math.abs(CORE.stepMusicIntensity(0, 1, 0.05) - 0.08) < 1e-4);
  assert.ok(Math.abs(CORE.stepMusicIntensity(1, 0, 0.05) - 0.975) < 1e-4);
  assert.strictEqual(CORE.stepMusicIntensity(0, 0.8, 10), 0.8);
  assert.strictEqual(CORE.stepMusicIntensity(1, 0.2, 10), 0.2);
  assert.strictEqual(CORE.stepMusicIntensity(0.5, 1.5, 10), 1.0);
  assert.strictEqual(CORE.stepMusicIntensity(0.5, -0.5, 10), 0.0);
  assert.strictEqual(CORE.stepMusicIntensity('invalid', 'bad', NaN), 0);

  // musicBusGain
  assert.ok(Math.abs(CORE.musicBusGain(1.0, 0) - 0.5) < 1e-4);
  assert.ok(Math.abs(CORE.musicBusGain(1.0, 1.0) - 0.72) < 1e-4);
  assert.strictEqual(CORE.musicBusGain(0, 1.0), 0);
  assert.strictEqual(CORE.musicBusGain(NaN, 1.0), 0);

  // timing and pitch
  assert.ok(Math.abs(CORE.musicStepSeconds(120) - 0.125) < 1e-12);
  assert.strictEqual(CORE.musicStepSeconds(NaN), CORE.musicStepSeconds(CORE.MUSIC_BPM));
  assert.ok(Math.abs(CORE.midiToHz(69) - 440) < 1e-9);
  assert.ok(Math.abs(CORE.midiToHz(57) - 220) < 1e-9);

  // chart: two bars per chord, i-VI-iv-V, loops every phrase
  const per = CORE.MUSIC_BARS_PER_CHORD;
  assert.deepStrictEqual([0, per, 2 * per, 3 * per].map(b => CORE.musicChordAt(b).name), ['Dm', 'Bb', 'Gm', 'A']);
  assert.strictEqual(CORE.musicChordAt(CORE.MUSIC_PHRASE_BARS).name, 'Dm');
  assert.strictEqual(CORE.musicChordAt(-3).name, 'Dm');
  const stepsPerChord = CORE.MUSIC_STEPS_PER_BAR * per;
  assert.ok(CORE.musicChordChanges(0) && CORE.musicChordChanges(stepsPerChord));
  assert.ok(!CORE.musicChordChanges(1) && !CORE.musicChordChanges(CORE.MUSIC_STEPS_PER_BAR));

  // layers: the pad never drops out; everything else enters in order
  const calm = CORE.musicLayerGains(0), full = CORE.musicLayerGains(1);
  assert.ok(calm.pad > 0.4 && full.pad > 0.3, 'pad always present');
  assert.strictEqual(calm.bass + calm.horn + calm.arp, 0, 'calm is pad and boom only');
  assert.ok(full.bass === 1 && full.horn === 1 && full.arp === 1 && full.drums === 1);
  const mid = CORE.musicLayerGains(0.5);
  assert.ok(mid.bass > mid.horn && mid.horn > mid.arp, 'bass enters before brass before strings');
  assert.deepStrictEqual(CORE.musicLayerGains(NaN), calm);

  // drums: density climbs with intensity, the downbeat always lands
  const count = (i) => { let n = 0; for (let s = 0; s < 16; s++) { const h = CORE.musicDrumHits(s, i); n += (h.kick > 0) + (h.snare > 0) + (h.hat > 0) + (h.boom > 0); } return n; };
  assert.ok(count(0) < count(0.3) && count(0.3) < count(0.6) && count(0.6) < count(0.9));
  for (const i of [0, 0.3, 0.6, 0.9]) assert.ok(CORE.musicDrumHits(0, i).boom > 0);
  assert.strictEqual(CORE.musicDrumHits(4, 0.3).snare, 0);
  assert.ok(CORE.musicDrumHits(4, 0.6).snare > 0, 'backbeat from mid intensity');
  const lastBar = (CORE.MUSIC_PHRASE_BARS - 1) * 16;
  assert.ok(CORE.musicDrumHits(lastBar + 13, 0.9).tom > 0, 'fill into the next phrase');
  assert.strictEqual(CORE.musicDrumHits(13, 0.9).tom, 0);

  // bass sits on the chord root (or its octave); arp stays inside the chord
  for (let n = 0; n < CORE.MUSIC_PHRASE_BARS * 16; n++) {
    const chord = CORE.musicChordAt(Math.floor(n / 16));
    for (const i of [0.3, 0.9]) {
      const b = CORE.musicBassNote(n, i);
      assert.ok(b === -1 || b === chord.root || b === chord.root + 12);
    }
    const a = CORE.musicArpNote(n);
    assert.ok(chord.notes.some(t => (a - t) % 12 === 0) && a > Math.max(...chord.notes));
  }
  assert.ok(CORE.musicBassNote(0, 0.3) >= 0 && CORE.musicBassNote(1, 0.3) === -1);

  // stationPurchaseSound:
  assert.strictEqual(CORE.stationPurchaseSound('armory'), 'armory_upgrade');
  assert.strictEqual(CORE.stationPurchaseSound('door'), 'door_unlock');
  assert.strictEqual(CORE.stationPurchaseSound('wall', false), 'weapon_buy');
  assert.strictEqual(CORE.stationPurchaseSound('wall', true), 'pickup_ammo');
  assert.strictEqual(CORE.stationPurchaseSound('plate'), 'pickup_ammo');
  assert.strictEqual(CORE.stationPurchaseSound('lethal'), 'draw');
  assert.strictEqual(CORE.stationPurchaseSound('tactical'), 'draw');
  assert.strictEqual(CORE.stationPurchaseSound('perk'), 'powerup');
  assert.strictEqual(CORE.stationPurchaseSound('unknown'), 'powerup');

  // playerDownSound & playerReviveSound:
  assert.strictEqual(CORE.playerDownSound(), 'player_down');
  assert.strictEqual(CORE.playerReviveSound(), 'player_revive');
});


test('powerupSound, equipmentDeploySound, steadyAimBreathEvent, exhaustionSound, and slideCancelSound govern tactical acoustics', () => {
  // 1) powerupSound
  assert.strictEqual(CORE.powerupSound('nuke'), 'powerup_nuke');
  assert.strictEqual(CORE.powerupSound('maxammo'), 'powerup_ammo');
  assert.strictEqual(CORE.powerupSound('double'), 'powerup_double');
  assert.strictEqual(CORE.powerupSound('instakill'), 'powerup_instakill');
  assert.strictEqual(CORE.powerupSound('other'), 'powerup');
  assert.strictEqual(CORE.powerupSound(undefined), 'powerup');
  assert.strictEqual(CORE.powerupSound(null), 'powerup');

  // 2) equipmentDeploySound
  assert.strictEqual(CORE.equipmentDeploySound('proximity', 'claymore'), 'claymore_plant');
  assert.strictEqual(CORE.equipmentDeploySound('timed', 'claymore'), 'claymore_plant');
  assert.strictEqual(CORE.equipmentDeploySound('proximity', 'frag'), 'claymore_plant');
  assert.strictEqual(CORE.equipmentDeploySound('timed', 'frag'), 'pin');
  assert.strictEqual(CORE.equipmentDeploySound('tactical', 'flash'), 'pin');
  assert.strictEqual(CORE.equipmentDeploySound(), 'pin');

  // 3) steadyAimBreathEvent
  assert.strictEqual(CORE.steadyAimBreathEvent(true, false, 5.0), 'breath_hold');
  assert.strictEqual(CORE.steadyAimBreathEvent(false, true, 0.0), 'breath_gasp');
  assert.strictEqual(CORE.steadyAimBreathEvent(true, true, 4.0), null);
  assert.strictEqual(CORE.steadyAimBreathEvent(false, false, 5.0), null);
  assert.strictEqual(CORE.steadyAimBreathEvent(1, 0, 3.0), 'breath_hold');

  // 4) exhaustionSound
  assert.strictEqual(CORE.exhaustionSound(true, false), 'exhausted');
  assert.strictEqual(CORE.exhaustionSound(true, true), null);
  assert.strictEqual(CORE.exhaustionSound(false, true), null);
  assert.strictEqual(CORE.exhaustionSound(false, false), null);

  // 5) slideCancelSound
  assert.strictEqual(CORE.slideCancelSound(), 'slide_cancel');
});


test('surface impact acoustics, sniper bolt cycle, tactical readiness cues, and weapon draw govern battlefield acoustics', () => {
  // 1) Ballistic surface impact acoustics
  assert.strictEqual(CORE.SPATIAL_IMPACT_MAX_DIST, 55);
  assert.strictEqual(CORE.surfaceImpactSound('metal'), 'impact_metal');
  assert.strictEqual(CORE.surfaceImpactSound('wood'), 'impact_wood');
  assert.strictEqual(CORE.surfaceImpactSound('glass'), 'impact_glass');
  assert.strictEqual(CORE.surfaceImpactSound('ground'), 'impact_ground');
  assert.strictEqual(CORE.surfaceImpactSound('snow'), 'impact_snow');
  assert.strictEqual(CORE.surfaceImpactSound('ice'), 'impact_ice');
  assert.strictEqual(CORE.surfaceImpactSound('concrete'), 'impact');
  assert.strictEqual(CORE.surfaceImpactSound('brick'), 'impact');
  assert.strictEqual(CORE.surfaceImpactSound('sand'), 'impact');
  assert.strictEqual(CORE.surfaceImpactSound(null), 'impact');
  assert.strictEqual(CORE.surfaceImpactSound(undefined), 'impact');

  // 2) Sniper bolt cycle
  assert.strictEqual(CORE.SNIPER_BOLT_DELAY_MS, 280);
  assert.strictEqual(CORE.sniperBoltSound(), 'sniper_bolt');

  // 3) Tactical readiness and mission milestones
  assert.strictEqual(CORE.streakReadySound('uav'), 'streak_ready');
  assert.strictEqual(CORE.streakReadySound('airstrike'), 'streak_ready');
  assert.strictEqual(CORE.streakReadySound('sentry'), 'streak_ready');
  assert.strictEqual(CORE.fieldUpgradeReadySound(), 'field_ready');
  assert.strictEqual(CORE.secondWindSound(), 'second_wind');
  assert.strictEqual(CORE.objectiveCompleteSound(), 'objective_complete');

  // 4) Weapon draw differentiation
  assert.strictEqual(CORE.weaponDrawSound('SR'), 'draw_heavy');
  assert.strictEqual(CORE.weaponDrawSound('BR'), 'draw_heavy');
  assert.strictEqual(CORE.weaponDrawSound('SMG'), 'draw_light');
  assert.strictEqual(CORE.weaponDrawSound('AR'), 'draw');
  assert.strictEqual(CORE.weaponDrawSound(''), 'draw');
  assert.strictEqual(CORE.weaponDrawSound(null), 'draw');
  assert.strictEqual(CORE.weaponDrawSound(undefined), 'draw');
});


test('tactical battlefield and weapon audio polish rules (v113 audio polish)', () => {
  // 1) Constants
  assert.strictEqual(CORE.BULLET_WHIZ_MAX_DIST, 3.6);
  assert.strictEqual(CORE.BULLET_WHIZ_MIN_OFFSET, 0.75);
  assert.strictEqual(CORE.LOW_AMMO_THRESHOLD_AR, 5);
  assert.strictEqual(CORE.LOW_AMMO_THRESHOLD_SMG, 6);
  assert.strictEqual(CORE.LOW_AMMO_THRESHOLD_BR, 4);
  assert.strictEqual(CORE.LOW_AMMO_THRESHOLD_SR, 1);

  // 2) Bullet whiz sound & near-miss detection
  assert.strictEqual(CORE.bulletWhizSound(), 'bullet_whiz');
  assert.strictEqual(CORE.isBulletNearMiss(1.5, 3.6), true);
  assert.strictEqual(CORE.isBulletNearMiss(3.6, 3.6), true);
  assert.strictEqual(CORE.isBulletNearMiss(4.0, 3.6), false);
  assert.strictEqual(CORE.isBulletNearMiss(0, 3.6), false);
  assert.strictEqual(CORE.isBulletNearMiss(-1, 3.6), false);
  assert.strictEqual(CORE.isBulletNearMiss('invalid', 3.6), false);

  // 3) Bullet near-miss offset calculation
  const mOut = { x: 0, y: 0, z: 0 };
  const mRes = CORE.bulletNearMissOffset(0.5, 0.5, 0.75, 3.6, mOut);
  assert.strictEqual(mRes, mOut, 'bulletNearMissOffset mutates out parameter');
  assert.ok(mOut.x >= 0.75 && mOut.x <= 3.6, 'x offset within expected corridor');
  assert.ok(mOut.y >= 0.75 * 0.4 && mOut.y <= 3.6 * 0.5, 'y offset within expected corridor');
  assert.strictEqual(mOut.z, 0);

  // Negative seed offsets
  CORE.bulletNearMissOffset(-0.8, -0.2, 0.75, 3.6, mOut);
  assert.ok(mOut.x < 0, 'negative seed produces negative x offset');
  assert.ok(mOut.y < 0, 'negative seed produces negative y offset');

  // 4) Bullet whiz volume falloff
  assert.strictEqual(CORE.bulletWhizVolume(0, 3.6), 0);
  assert.strictEqual(CORE.bulletWhizVolume(-1, 3.6), 0);
  assert.strictEqual(CORE.bulletWhizVolume(3.6, 3.6), 0);
  assert.strictEqual(CORE.bulletWhizVolume(5.0, 3.6), 0);
  const volMid = CORE.bulletWhizVolume(1.8, 3.6);
  assert.ok(Math.abs(volMid - 0.5) < 1e-4, 'mid-distance volume at 0.5');

  // 5) Low ammo threshold and audio cue gating
  assert.strictEqual(CORE.lowAmmoThreshold('SR'), 1);
  assert.strictEqual(CORE.lowAmmoThreshold('SMG'), 6);
  assert.strictEqual(CORE.lowAmmoThreshold('BR'), 4);
  assert.strictEqual(CORE.lowAmmoThreshold('AR'), 5);
  assert.strictEqual(CORE.lowAmmoThreshold('other'), 5);

  assert.strictEqual(CORE.isLowAmmo(1, 'SR'), true);
  assert.strictEqual(CORE.isLowAmmo(2, 'SR'), false);
  assert.strictEqual(CORE.isLowAmmo(0, 'SR'), false, 'empty is not low, it is dry');
  assert.strictEqual(CORE.isLowAmmo(5, 'AR'), true);
  assert.strictEqual(CORE.isLowAmmo(6, 'AR'), false);

  assert.strictEqual(CORE.lowAmmoSound(1, 5, 'SR'), 'low_ammo');
  assert.strictEqual(CORE.lowAmmoSound(2, 5, 'SR'), null);
  assert.strictEqual(CORE.lowAmmoSound(0, 5, 'SR'), null);
  assert.strictEqual(CORE.lowAmmoSound(5, 30, 'AR'), 'low_ammo');
  assert.strictEqual(CORE.lowAmmoSound(10, 30, 'AR'), null);

  // 6) Empty reload vs tactical reload rules
  assert.strictEqual(CORE.isEmptyReload(0), true);
  assert.strictEqual(CORE.isEmptyReload(-1), true);
  assert.strictEqual(CORE.isEmptyReload(1), false);
  assert.strictEqual(CORE.isEmptyReload(30), false);

  assert.strictEqual(CORE.reloadBoltSound('SR'), 'sniper_bolt');
  assert.strictEqual(CORE.reloadBoltSound('AR'), 'reload_bolt');
  assert.strictEqual(CORE.reloadBoltSound('SMG'), 'reload_bolt');
  assert.strictEqual(CORE.reloadBoltSound('BR'), 'reload_bolt');
});


test('critical heartbeat, elite gunfire, and atmospheric air-absorption audio rules (v118 audio polish)', () => {
  // Constants
  assert.strictEqual(CORE.HEARTBEAT_BPM_MIN, 72);
  assert.strictEqual(CORE.HEARTBEAT_BPM_MAX, 136);
  assert.strictEqual(CORE.AIR_ABSORPTION_MAX_FREQ, 8000);
  assert.strictEqual(CORE.AIR_ABSORPTION_MIN_FREQ, 500);
  assert.strictEqual(CORE.AIR_ABSORPTION_Q, 0.5);

  // Heartbeat BPM scaling with health and critical danger intensity
  // At threshold (25 HP for max 100), intensity is 0 -> min BPM 72
  assert.strictEqual(CORE.heartbeatBpm(25, 100), 72);
  // Full health (100 HP) -> min BPM 72
  assert.strictEqual(CORE.heartbeatBpm(100, 100), 72);
  // Halfway through critical (12.5 HP) -> intensity 0.5 -> 72 + 0.5 * 64 = 104 BPM
  assert.strictEqual(CORE.heartbeatBpm(12.5, 100), 104);
  // Near death (0 HP or 1 HP)
  const bpmNearDeath = CORE.heartbeatBpm(1, 100);
  assert.ok(bpmNearDeath > 130 && bpmNearDeath <= 136);

  // Heartbeat interval (60 / bpm)
  assert.ok(Math.abs(CORE.heartbeatInterval(60) - 1.0) < 1e-5);
  assert.ok(Math.abs(CORE.heartbeatInterval(120) - 0.5) < 1e-5);
  assert.ok(Math.abs(CORE.heartbeatInterval(72) - (60 / 72)) < 1e-5);

  // Heartbeat timer stepping & ready triggering
  // Timer with positive remaining time
  const stepWait = CORE.stepHeartbeatTimer(0.5, 0.1, 72);
  assert.strictEqual(stepWait.ready, false);
  assert.ok(Math.abs(stepWait.nextTimer - 0.4) < 1e-5);

  // Timer expiration triggers ready and resets to interval
  const stepTrigger = CORE.stepHeartbeatTimer(0.05, 0.1, 72);
  assert.strictEqual(stepTrigger.ready, true);
  assert.ok(Math.abs(stepTrigger.nextTimer - (60 / 72)) < 1e-5);

  // Initial zero timer immediately triggers
  const stepZero = CORE.stepHeartbeatTimer(0, 0.016, 120);
  assert.strictEqual(stepZero.ready, true);
  assert.ok(Math.abs(stepZero.nextTimer - 0.5) < 1e-5);

  // shouldPlayHeartbeat gating
  assert.strictEqual(CORE.shouldPlayHeartbeat(false, false, true), true);
  assert.strictEqual(CORE.shouldPlayHeartbeat(true, false, true), false);   // dead
  assert.strictEqual(CORE.shouldPlayHeartbeat(false, true, true), false);   // downed
  assert.strictEqual(CORE.shouldPlayHeartbeat(false, false, false), false);  // nominal health

  // Audio identifiers
  assert.strictEqual(CORE.heartbeatSound(), 'heartbeat');
  assert.strictEqual(CORE.enemyGunfireSound(false), 'eshot');
  assert.strictEqual(CORE.enemyGunfireSound(true), 'eshot_elite');
  assert.strictEqual(CORE.enemyGunfireSound(undefined), 'eshot');

  // Atmospheric air absorption cutoff
  // At zero distance: maximum high-frequency clarity (8000 Hz)
  assert.strictEqual(CORE.spatialAudioCutoff(0, 55), 8000);
  // At maximum distance: muffled absorption cutoff (500 Hz)
  assert.strictEqual(CORE.spatialAudioCutoff(55, 55), 500);
  // Beyond maximum distance: clamped to minimum cutoff (500 Hz)
  assert.strictEqual(CORE.spatialAudioCutoff(70, 55), 500);
  // Negative distance: clamped to maximum cutoff (8000 Hz)
  assert.strictEqual(CORE.spatialAudioCutoff(-5, 55), 8000);
  // Midpoint distance (27.5 m out of 55 m): 8000 - 7500 * 0.5 = 4250 Hz
  assert.strictEqual(CORE.spatialAudioCutoff(27.5, 55), 4250);

  // spatialAudioParams includes cutoff in result
  const nearParams = CORE.spatialAudioParams(0, 0, 0);
  assert.strictEqual(nearParams.audible, true);
  assert.strictEqual(nearParams.cutoff, 8000);

  const midParams = CORE.spatialAudioParams(27.5, 0, 0);
  assert.strictEqual(midParams.audible, true);
  assert.strictEqual(midParams.cutoff, 4250);

  const distantParams = CORE.spatialAudioParams(100, 0, 0);
  assert.strictEqual(distantParams.audible, false);
  assert.strictEqual(distantParams.cutoff, 500);
});


test('suppressed weapon gunfire, armor plate insert/lock, flashbang tinnitus, and flesh hurt audio rules (v123 audio polish)', () => {
  // 1. Weapon fire sound resolution (unsuppressed vs suppressed)
  assert.strictEqual(CORE.weaponFireSound('AR'), 'shot');
  assert.strictEqual(CORE.weaponFireSound('SMG'), 'smg');
  assert.strictEqual(CORE.weaponFireSound('BR'), 'br');
  assert.strictEqual(CORE.weaponFireSound('SR'), 'sniper');
  assert.strictEqual(CORE.weaponFireSound(''), 'shot');
  assert.strictEqual(CORE.weaponFireSound(null), 'shot');
  assert.strictEqual(CORE.weaponFireSound(undefined), 'shot');

  assert.strictEqual(CORE.weaponFireSound('AR', false), 'shot');
  assert.strictEqual(CORE.weaponFireSound('SMG', false), 'smg');
  assert.strictEqual(CORE.weaponFireSound('BR', false), 'br');
  assert.strictEqual(CORE.weaponFireSound('SR', false), 'sniper');

  assert.strictEqual(CORE.weaponFireSound('AR', true), 'shot_suppressed');
  assert.strictEqual(CORE.weaponFireSound('SMG', true), 'smg_suppressed');
  assert.strictEqual(CORE.weaponFireSound('BR', true), 'br_suppressed');
  assert.strictEqual(CORE.weaponFireSound('SR', true), 'sniper_suppressed');
  assert.strictEqual(CORE.weaponFireSound('', true), 'shot_suppressed');
  assert.strictEqual(CORE.weaponFireSound(null, true), 'shot_suppressed');
  assert.strictEqual(CORE.weaponFireSound('UNKNOWN', true), 'shot_suppressed');

  // 2. Armor plate insertion & locking audio cues
  assert.strictEqual(CORE.plateInsertSound(), 'plate_insert');
  assert.strictEqual(CORE.plateLockSound(), 'plate_lock');

  // 3. Flashbang tinnitus ringing constants & trigger conditions
  assert.strictEqual(CORE.TINNITUS_MIN_THRESHOLD, 0.4);
  assert.strictEqual(CORE.TINNITUS_MAX_DURATION, 4.0);
  assert.strictEqual(CORE.TINNITUS_BASE_GAIN, 0.15);
  assert.strictEqual(CORE.tinnitusSound(), 'tinnitus');

  assert.strictEqual(CORE.shouldTriggerTinnitus(1.5, 0, 0.4), true);
  assert.strictEqual(CORE.shouldTriggerTinnitus(0.2, 0, 0.4), false);
  assert.strictEqual(CORE.shouldTriggerTinnitus(1.5, 1.0, 0.4), false);
  assert.strictEqual(CORE.shouldTriggerTinnitus(2.0, 0), true);
  assert.strictEqual(CORE.shouldTriggerTinnitus(0, 0), false);

  assert.ok(Math.abs(CORE.tinnitusVolume(2.0, 4.0, 0.15) - 0.075) < 1e-4);
  assert.strictEqual(CORE.tinnitusVolume(0, 4.0, 0.15), 0);
  assert.strictEqual(CORE.tinnitusVolume(4.0, 4.0, 0.15), 0.15);
  assert.strictEqual(CORE.tinnitusVolume(6.0, 4.0, 0.15), 0.15);

  // 4. Flesh hurt gating & damage acoustics resolution
  assert.strictEqual(CORE.shouldPlayFleshHurt(0), false);
  assert.strictEqual(CORE.shouldPlayFleshHurt(-10), false);
  assert.strictEqual(CORE.shouldPlayFleshHurt(15), true);
  assert.strictEqual(CORE.shouldPlayFleshHurt(undefined), true);
  assert.strictEqual(CORE.shouldPlayFleshHurt(null), true);

  const pureArmor = CORE.playerDamageAcoustics(0, 'block');
  assert.strictEqual(pureArmor.armorSound, 'block');
  assert.strictEqual(pureArmor.playHurt, false);

  const brokenArmor = CORE.playerDamageAcoustics(20, 'armor_break');
  assert.strictEqual(brokenArmor.armorSound, 'armor_break');
  assert.strictEqual(brokenArmor.playHurt, true);

  const pureHealth = CORE.playerDamageAcoustics(35, null);
  assert.strictEqual(pureHealth.armorSound, null);
  assert.strictEqual(pureHealth.playHurt, true);
});


// ============================================================================
// Phase 128 — Audio polish (v128 audio polish)
// ============================================================================
test('v128 audio polish: melee combat impact acoustics, through-cover penetration hitmarker, tactical sprint footsteps, and heavy landing shock rules', () => {
  // 1. Melee impact acoustics
  assert.strictEqual(CORE.MELEE_HIT_SOUND, 'melee_hit');
  assert.strictEqual(CORE.MELEE_BACKSTAB_SOUND, 'melee_backstab');
  assert.strictEqual(CORE.meleeHitSound(true), 'melee_backstab');
  assert.strictEqual(CORE.meleeHitSound(false), 'melee_hit');
  assert.strictEqual(CORE.meleeHitSound(null), 'melee_hit');
  assert.strictEqual(CORE.meleeHitSound(undefined), 'melee_hit');

  // 2. Through-cover penetration hitmarker acoustics
  assert.strictEqual(CORE.hitmarkerSound('cover', false), 'hit_cover');
  assert.strictEqual(CORE.hitmarkerSound('cover', true), 'headshot');
  assert.strictEqual(CORE.hitmarkerSound('block', false), 'block');
  assert.strictEqual(CORE.hitmarkerSound('block', true), 'block');
  assert.strictEqual(CORE.hitmarkerSound('kill', false), null);
  assert.strictEqual(CORE.hitmarkerSound('kill', true), null);
  assert.strictEqual(CORE.hitmarkerSound('hit', false), 'hit');
  assert.strictEqual(CORE.hitmarkerSound('hit', true), 'headshot');
  assert.strictEqual(CORE.hitmarkerSound(null, false), 'hit');
  assert.strictEqual(CORE.hitmarkerSound(null, true), 'headshot');

  // 3. Tactical sprint athletic footstep acoustics
  assert.strictEqual(CORE.playerFootstepSound(false, true), 'step_tac');
  assert.strictEqual(CORE.playerFootstepSound(true, true), 'step_crouch');
  assert.strictEqual(CORE.playerFootstepSound(true, false), 'step_crouch');
  assert.strictEqual(CORE.playerFootstepSound(false, false), 'step');
  assert.strictEqual(CORE.playerFootstepSound(false), 'step');
  assert.strictEqual(CORE.playerFootstepSound(true), 'step_crouch');

  // 4. Heavy fall-damage landing shock acoustics
  assert.strictEqual(CORE.landingSound(true), 'land_heavy');
  assert.strictEqual(CORE.landingSound(false), 'land');
  assert.strictEqual(CORE.landingSound(null), 'land');
  assert.strictEqual(CORE.landingSound(undefined), 'land');
});


test('v133 audio polish: tactical combat and locomotion acoustics rules', () => {
  // 1. Slide-jump kinetic momentum boost acoustics
  assert.strictEqual(CORE.JUMP_SLIDE_SOUND, 'jump_slide');
  assert.strictEqual(CORE.JUMP_SOUND, 'jump');
  assert.strictEqual(CORE.jumpSound(true), 'jump_slide');
  assert.strictEqual(CORE.jumpSound(false), 'jump');
  assert.strictEqual(CORE.jumpSound(), 'jump');
  assert.strictEqual(CORE.jumpSound(null), 'jump');

  // 2. Empty magazine slide-lock / chamber-empty acoustics
  assert.strictEqual(CORE.CHAMBER_EMPTY_SOUND, 'chamber_empty');
  assert.strictEqual(CORE.chamberEmptySound(0), 'chamber_empty');
  assert.strictEqual(CORE.chamberEmptySound(1), null);
  assert.strictEqual(CORE.chamberEmptySound(30), null);
  assert.strictEqual(CORE.chamberEmptySound(-1), null);
  assert.strictEqual(CORE.chamberEmptySound('0'), null);
  assert.strictEqual(CORE.chamberEmptySound(NaN), null);
  assert.strictEqual(CORE.chamberEmptySound(Infinity), null);
  assert.strictEqual(CORE.chamberEmptySound(undefined), null);

  // 3. Grenade priming cook and throw release acoustics
  assert.strictEqual(CORE.GRENADE_COOK_SOUND, 'pin');
  assert.strictEqual(CORE.grenadeCookSound(), 'pin');
  assert.strictEqual(CORE.grenadeThrowSound(true, 'lethal', 'frag'), 'draw');
  assert.strictEqual(CORE.grenadeThrowSound(true, 'proximity', 'claymore'), 'draw');
  assert.strictEqual(CORE.grenadeThrowSound(true, 'tactical', 'flash'), 'draw');
  assert.strictEqual(CORE.grenadeThrowSound(false, 'lethal', 'frag'), 'pin');
  assert.strictEqual(CORE.grenadeThrowSound(false, 'proximity', 'claymore'), 'claymore_plant');
  assert.strictEqual(CORE.grenadeThrowSound(false, 'tactical', 'flash'), 'pin');

  // 4. Hostile melee strike impact acoustics
  assert.strictEqual(CORE.ENEMY_HIT_SOUND, 'enemy_hit');
  assert.strictEqual(CORE.ENEMY_HIT_HEAVY_SOUND, 'enemy_hit_heavy');
  assert.strictEqual(CORE.enemyMeleeHitSound(true, false), 'enemy_hit_heavy');
  assert.strictEqual(CORE.enemyMeleeHitSound(false, true), 'enemy_hit_heavy');
  assert.strictEqual(CORE.enemyMeleeHitSound(true, true), 'enemy_hit_heavy');
  assert.strictEqual(CORE.enemyMeleeHitSound(false, false), 'enemy_hit');
  assert.strictEqual(CORE.enemyMeleeHitSound(), 'enemy_hit');
  assert.strictEqual(CORE.enemyMeleeHitSound(undefined, undefined), 'enemy_hit');
});


test('v138 audio polish: ballistic shield deflection acoustics, helmet headshot acoustics, and heavy landing dual-signature rules', () => {
  // 1. Shield deflection sound
  assert.strictEqual(CORE.SHIELD_DEFLECT_SOUND, 'shield_deflect');
  assert.strictEqual(CORE.shieldDeflectSound(true), 'shield_deflect');
  assert.strictEqual(CORE.shieldDeflectSound(1), 'shield_deflect');
  assert.strictEqual(CORE.shieldDeflectSound(false), null);
  assert.strictEqual(CORE.shieldDeflectSound(0), null);
  assert.strictEqual(CORE.shieldDeflectSound(undefined), 'shield_deflect');

  // 2. Helmet headshot sound
  assert.strictEqual(CORE.HELMET_HIT_SOUND, 'helmet_hit');
  assert.strictEqual(CORE.helmetHitSound(true), 'helmet_hit');
  assert.strictEqual(CORE.helmetHitSound(1), 'helmet_hit');
  assert.strictEqual(CORE.helmetHitSound(false), null);
  assert.strictEqual(CORE.helmetHitSound(0), null);
  assert.strictEqual(CORE.helmetHitSound(undefined), 'helmet_hit');

  // 3. Heavy landing sound dual-signature support
  assert.strictEqual(CORE.LAND_HEAVY_SOUND, 'land_heavy');
  assert.strictEqual(CORE.LAND_SOUND, 'land');
  assert.strictEqual(CORE.landingSound(true), 'land_heavy');
  assert.strictEqual(CORE.landingSound(false), 'land');
  assert.strictEqual(CORE.landingSound(15.0), 'land_heavy');
  assert.strictEqual(CORE.landingSound(11.0), 'land_heavy');
  assert.strictEqual(CORE.landingSound(9.6), 'land_heavy');
  assert.strictEqual(CORE.landingSound(9.5), 'land');
  assert.strictEqual(CORE.landingSound(5.0), 'land');
  assert.strictEqual(CORE.landingSound(0), 'land');
  assert.strictEqual(CORE.landingSound(-5), 'land');

  // 4. Enemy grenadier throw sound
  assert.strictEqual(CORE.enemyGrenadeThrowSound(), 'pin');
});


test('v143 audio polish: enemy archetype footsteps, reload magazine acoustics, and melee surface strike rules', () => {
  // 1. Enemy archetype & Elite footstep acoustics
  assert.strictEqual(CORE.ENEMY_STEP_SOUND, 'estep');
  assert.strictEqual(CORE.ENEMY_STEP_HEAVY_SOUND, 'estep_heavy');
  assert.strictEqual(CORE.enemyFootstepSound(0, false), 'estep');
  assert.strictEqual(CORE.enemyFootstepSound(1, false), 'estep');
  assert.strictEqual(CORE.enemyFootstepSound(2, false), 'estep_heavy');
  assert.strictEqual(CORE.enemyFootstepSound('tank', false), 'estep_heavy');
  assert.strictEqual(CORE.enemyFootstepSound(3, false), 'estep');
  assert.strictEqual(CORE.enemyFootstepSound(4, false), 'estep');
  assert.strictEqual(CORE.enemyFootstepSound(5, false), 'estep');
  assert.strictEqual(CORE.enemyFootstepSound(0, true), 'estep_heavy');
  assert.strictEqual(CORE.enemyFootstepSound(1, true), 'estep_heavy');
  assert.strictEqual(CORE.enemyFootstepSound(2, true), 'estep_heavy');

  // 2. Weapon magazine reload acoustics
  assert.strictEqual(CORE.RELOAD_OUT_SOUND, 'reload_out');
  assert.strictEqual(CORE.RELOAD_IN_SOUND, 'reload_in');
  assert.strictEqual(CORE.RELOAD_HEAVY_OUT_SOUND, 'reload_heavy_out');
  assert.strictEqual(CORE.RELOAD_HEAVY_IN_SOUND, 'reload_heavy_in');
  assert.strictEqual(CORE.RELOAD_SMG_OUT_SOUND, 'reload_smg_out');
  assert.strictEqual(CORE.RELOAD_SMG_IN_SOUND, 'reload_smg_in');

  assert.strictEqual(CORE.reloadMagazineOutSound('SMG'), 'reload_smg_out');
  assert.strictEqual(CORE.reloadMagazineInSound('SMG'), 'reload_smg_in');
  assert.strictEqual(CORE.reloadMagazineOutSound('SR'), 'reload_heavy_out');
  assert.strictEqual(CORE.reloadMagazineInSound('SR'), 'reload_heavy_in');
  assert.strictEqual(CORE.reloadMagazineOutSound('BR'), 'reload_heavy_out');
  assert.strictEqual(CORE.reloadMagazineInSound('BR'), 'reload_heavy_in');
  assert.strictEqual(CORE.reloadMagazineOutSound('AR'), 'reload_out');
  assert.strictEqual(CORE.reloadMagazineInSound('AR'), 'reload_in');
  assert.strictEqual(CORE.reloadMagazineOutSound(''), 'reload_out');
  assert.strictEqual(CORE.reloadMagazineInSound(''), 'reload_in');

  // 3. Melee surface strike knife clank acoustics
  assert.strictEqual(CORE.MELEE_SURFACE_METAL_SOUND, 'melee_hit_metal');
  assert.strictEqual(CORE.MELEE_SURFACE_WOOD_SOUND, 'impact_wood');
  assert.strictEqual(CORE.MELEE_SURFACE_GLASS_SOUND, 'impact_glass');
  assert.strictEqual(CORE.MELEE_SURFACE_GROUND_SOUND, 'impact_ground');
  assert.strictEqual(CORE.MELEE_SURFACE_DEFAULT_SOUND, 'impact');

  assert.strictEqual(CORE.meleeSurfaceSound('metal'), 'melee_hit_metal');
  assert.strictEqual(CORE.meleeSurfaceSound('wood'), 'impact_wood');
  assert.strictEqual(CORE.meleeSurfaceSound('glass'), 'impact_glass');
  assert.strictEqual(CORE.meleeSurfaceSound('ground'), 'impact_ground');
  assert.strictEqual(CORE.meleeSurfaceSound('concrete'), 'impact');
  assert.strictEqual(CORE.meleeSurfaceSound('brick'), 'impact');
  assert.strictEqual(CORE.meleeSurfaceSound(), 'impact');
});


test('v148 audio polish: weapon dry fire, resource pickups, athletic melee swing, and ordnance explosion acoustics rules', () => {
  // 1. Weapon dry fire empty chamber hammer strike acoustics
  assert.strictEqual(CORE.DRY_FIRE_SOUND, 'dry');
  assert.strictEqual(CORE.DRY_FIRE_HEAVY_SOUND, 'dry_heavy');
  assert.strictEqual(CORE.dryFireSound('SR'), 'dry_heavy');
  assert.strictEqual(CORE.dryFireSound('BR'), 'dry_heavy');
  assert.strictEqual(CORE.dryFireSound('SMG'), 'dry');
  assert.strictEqual(CORE.dryFireSound('AR'), 'dry');
  assert.strictEqual(CORE.dryFireSound(''), 'dry');
  assert.strictEqual(CORE.dryFireSound(), 'dry');

  // 2. Resource pickup acoustic differentiation
  assert.strictEqual(CORE.PICKUP_AMMO_SOUND, 'pickup_ammo');
  assert.strictEqual(CORE.PICKUP_MED_SOUND, 'pickup_med');
  assert.strictEqual(CORE.PICKUP_POWER_SOUND, 'powerup');
  assert.strictEqual(CORE.pickupSound('ammo'), 'pickup_ammo');
  assert.strictEqual(CORE.pickupSound('med'), 'pickup_med');
  assert.strictEqual(CORE.pickupSound('health'), 'pickup_med');
  assert.strictEqual(CORE.pickupSound('power', 'nuke'), 'powerup_nuke');
  assert.strictEqual(CORE.pickupSound('power', 'ammo'), 'powerup_ammo');
  assert.strictEqual(CORE.pickupSound('power', 'unknown'), 'powerup');
  assert.strictEqual(CORE.pickupSound(), 'pickup_ammo');

  // 3. Athletic melee swing kinetic whoosh acoustics
  assert.strictEqual(CORE.MELEE_SWING_SOUND, 'melee');
  assert.strictEqual(CORE.MELEE_SWING_HEAVY_SOUND, 'melee_heavy');
  assert.strictEqual(CORE.meleeSwingSound(true, false), 'melee_heavy');
  assert.strictEqual(CORE.meleeSwingSound(false, true), 'melee_heavy');
  assert.strictEqual(CORE.meleeSwingSound(true, true), 'melee_heavy');
  assert.strictEqual(CORE.meleeSwingSound(false, false), 'melee');
  assert.strictEqual(CORE.meleeSwingSound(), 'melee');

  // 4. Ordnance explosion acoustic scale differentiation
  assert.strictEqual(CORE.EXPLOSION_SOUND, 'explosion');
  assert.strictEqual(CORE.EXPLOSION_HEAVY_SOUND, 'explosion_heavy');
  assert.strictEqual(CORE.explosionSound(1.0), 'explosion');
  assert.strictEqual(CORE.explosionSound(1.2), 'explosion_heavy');
  assert.strictEqual(CORE.explosionSound(1.5), 'explosion_heavy');
  assert.strictEqual(CORE.explosionSound(0.45), 'explosion');
  assert.strictEqual(CORE.explosionSound(), 'explosion');
});


test('v153 audio polish: weapon scope acoustics, ballistic casing bounce, heavy tank kill confirmation, and secondary unlock rules', () => {
  // 1. Weapon scope in/out acoustics and transition rules
  assert.strictEqual(CORE.SCOPE_IN_THRESHOLD, 0.8);
  assert.strictEqual(CORE.SCOPE_OUT_THRESHOLD, 0.5);
  assert.strictEqual(CORE.SCOPE_IN_SOUND, 'scope_in');
  assert.strictEqual(CORE.SCOPE_OUT_SOUND, 'scope_out');
  assert.strictEqual(CORE.SCOPE_HEAVY_IN_SOUND, 'scope_heavy_in');
  assert.strictEqual(CORE.SCOPE_HEAVY_OUT_SOUND, 'scope_heavy_out');

  assert.strictEqual(CORE.isWeaponScopeType('SR'), true);
  assert.strictEqual(CORE.isWeaponScopeType('BR'), true);
  assert.strictEqual(CORE.isWeaponScopeType('AR'), false);
  assert.strictEqual(CORE.isWeaponScopeType('SMG'), false);
  assert.strictEqual(CORE.isWeaponScopeType(''), false);
  assert.strictEqual(CORE.isWeaponScopeType(), false);

  assert.strictEqual(CORE.weaponScopeSound('SR', true), 'scope_heavy_in');
  assert.strictEqual(CORE.weaponScopeSound('SR', false), 'scope_heavy_out');
  assert.strictEqual(CORE.weaponScopeSound('BR', true), 'scope_in');
  assert.strictEqual(CORE.weaponScopeSound('BR', false), 'scope_out');
  assert.strictEqual(CORE.weaponScopeSound('AR', true), 'scope_in');
  assert.strictEqual(CORE.weaponScopeSound('AR', false), 'scope_out');
  assert.strictEqual(CORE.weaponScopeSound('', true), 'scope_in');
  assert.strictEqual(CORE.weaponScopeSound(), 'scope_out');

  assert.strictEqual(CORE.scopeTransitionState(0.9, false), 1);
  assert.strictEqual(CORE.scopeTransitionState(0.8, false), 0);
  assert.strictEqual(CORE.scopeTransitionState(0.4, true), -1);
  assert.strictEqual(CORE.scopeTransitionState(0.5, true), 0);
  assert.strictEqual(CORE.scopeTransitionState(0.6, true), 0);
  assert.strictEqual(CORE.scopeTransitionState(0.6, false), 0);

  // 2. Ballistic spent casing bounce acoustics by caliber
  assert.strictEqual(CORE.CASING_SOUND, 'casing');
  assert.strictEqual(CORE.CASING_HEAVY_SOUND, 'casing_heavy');
  assert.strictEqual(CORE.casingBounceSound('SR'), 'casing_heavy');
  assert.strictEqual(CORE.casingBounceSound('BR'), 'casing_heavy');
  assert.strictEqual(CORE.casingBounceSound('AR'), 'casing');
  assert.strictEqual(CORE.casingBounceSound('SMG'), 'casing');
  assert.strictEqual(CORE.casingBounceSound(''), 'casing');
  assert.strictEqual(CORE.casingBounceSound(), 'casing');

  // 3. Heavy tank enemy kill confirmation acoustics
  assert.strictEqual(CORE.KILL_SOUND, 'kill');
  assert.strictEqual(CORE.KILL_HEADSHOT_SOUND, 'kill_headshot');
  assert.strictEqual(CORE.KILL_ELITE_SOUND, 'kill_elite');
  assert.strictEqual(CORE.KILL_HEAVY_SOUND, 'kill_heavy');

  assert.strictEqual(CORE.killConfirmationSound(false, false, true), 'kill_heavy');
  assert.strictEqual(CORE.killConfirmationSound(true, false, true), 'kill_heavy');
  assert.strictEqual(CORE.killConfirmationSound(false, true, true), 'kill_elite');
  assert.strictEqual(CORE.killConfirmationSound(true, true, true), 'kill_elite');
  assert.strictEqual(CORE.killConfirmationSound(false, false, false), 'kill');
  assert.strictEqual(CORE.killConfirmationSound(true, false, false), 'kill_headshot');
  assert.strictEqual(CORE.killConfirmationSound(false, true, false), 'kill_elite');

  // 4. Secondary weapon unlock and station cycling acoustics
  assert.strictEqual(CORE.SECONDARY_UNLOCK_SOUND, 'draw');
  assert.strictEqual(CORE.STATION_CYCLE_SOUND, 'draw_light');
  assert.strictEqual(CORE.secondaryUnlockSound('SR'), 'draw_heavy');
  assert.strictEqual(CORE.secondaryUnlockSound('BR'), 'draw_heavy');
  assert.strictEqual(CORE.secondaryUnlockSound('SMG'), 'draw_light');
  assert.strictEqual(CORE.secondaryUnlockSound('AR'), 'draw');
  assert.strictEqual(CORE.secondaryUnlockSound(), 'draw');
  assert.strictEqual(CORE.stationCycleSound('lethal'), 'draw_light');
  assert.strictEqual(CORE.stationCycleSound('tactical'), 'draw_light');
  assert.strictEqual(CORE.stationCycleSound(), 'draw_light');
});


test('v158 audio polish: enemy gunfire archetype acoustics, armor damage absorption gating, chamber-empty caliber clack, and tactical detonation audio range rules', () => {
  // 1. Enemy gunfire archetype acoustics
  assert.strictEqual(CORE.enemyGunfireSound(false, 2), 'eshot_elite');
  assert.strictEqual(CORE.enemyGunfireSound(false, 'tank'), 'eshot_elite');
  assert.strictEqual(CORE.enemyGunfireSound(false, 0), 'eshot');
  assert.strictEqual(CORE.enemyGunfireSound(false, 1), 'eshot');
  assert.strictEqual(CORE.enemyGunfireSound(false, 3), 'eshot');
  assert.strictEqual(CORE.enemyGunfireSound(false, 4), 'eshot');
  assert.strictEqual(CORE.enemyGunfireSound(false, 5), 'eshot');
  assert.strictEqual(CORE.enemyGunfireSound(true, 0), 'eshot_elite');
  assert.strictEqual(CORE.enemyGunfireSound(true, 2), 'eshot_elite');
  assert.strictEqual(CORE.enemyGunfireSound(false), 'eshot');
  assert.strictEqual(CORE.enemyGunfireSound(true), 'eshot_elite');
  assert.strictEqual(CORE.enemyGunfireSound(undefined), 'eshot');

  // 2. Armor damage absorption gating
  assert.strictEqual(CORE.armorDamageSound(50, 30, 20), 'block');
  assert.strictEqual(CORE.armorDamageSound(50, 50, 0), null);
  assert.strictEqual(CORE.armorDamageSound(50, 50, -5), null);
  assert.strictEqual(CORE.armorDamageSound(50, 0, 50), 'armor_break');
  assert.strictEqual(CORE.armorDamageSound(10, -5, 15), 'armor_break');
  assert.strictEqual(CORE.armorDamageSound(0, 0, 0), null);
  assert.strictEqual(CORE.armorDamageSound(-5, 0, 0), null);
  assert.strictEqual(CORE.armorDamageSound(50, 30), 'block');
  assert.strictEqual(CORE.armorDamageSound(50, 0), 'armor_break');
  assert.strictEqual(CORE.armorDamageSound(0, 0), null);

  // 3. Chamber-empty caliber clack
  assert.strictEqual(CORE.chamberEmptySound(0, 'SR'), 'dry_heavy');
  assert.strictEqual(CORE.chamberEmptySound(0, 'BR'), 'dry_heavy');
  assert.strictEqual(CORE.chamberEmptySound(0, 'AR'), 'chamber_empty');
  assert.strictEqual(CORE.chamberEmptySound(0, 'SMG'), 'chamber_empty');
  assert.strictEqual(CORE.chamberEmptySound(0), 'chamber_empty');
  assert.strictEqual(CORE.chamberEmptySound(1, 'SR'), null);
  assert.strictEqual(CORE.chamberEmptySound(-1, 'SR'), null);
  assert.strictEqual(CORE.chamberEmptySound(NaN, 'SR'), null);

  // 4. Tactical detonation acoustic range
  assert.strictEqual(CORE.TACTICAL_DETONATION_MAX_DIST_BLIND, 65);
  assert.strictEqual(CORE.TACTICAL_DETONATION_MAX_DIST_SMOKE, 85);
  assert.strictEqual(CORE.tacticalDetonationMaxDist('smoke'), 85);
  assert.strictEqual(CORE.tacticalDetonationMaxDist('blind'), 65);
  assert.strictEqual(CORE.tacticalDetonationMaxDist('stun'), 45);
  assert.strictEqual(CORE.tacticalDetonationMaxDist(null), 45);
  assert.strictEqual(CORE.tacticalDetonationMaxDist(undefined), 45);
});


test('occlusion muffles blocked sources on top of air absorption', () => {
  assert.strictEqual(CORE.occludedCutoff(6000, false), 6000);
  assert.strictEqual(CORE.occludedCutoff(6000, true), CORE.OCCLUDED_CUTOFF);
  assert.strictEqual(CORE.occludedCutoff(400, true), 400, 'never brighter than air absorption already made it');
  assert.strictEqual(CORE.occludedCutoff(NaN, false), CORE.AIR_ABSORPTION_MAX_FREQ);
  assert.strictEqual(CORE.occludedGain(false), 1);
  assert.ok(CORE.occludedGain(true) < 1 && CORE.occludedGain(true) > 0.3);
});


test('milestone 3: Snowy Compound ice patches, longer slide physics, and surface acoustics/VFX', () => {
  const snowyDef = CORE.getMapDef('snowy');
  assert.ok(Array.isArray(snowyDef.icePatches), 'snowy map definition must declare icePatches array');
  assert.ok(snowyDef.icePatches.length > 0, 'snowy map must contain at least one ice patch');
  for (const patch of snowyDef.icePatches) {
    assert.ok(patch.minX < patch.maxX, 'ice patch minX must be less than maxX');
    assert.ok(patch.minZ < patch.maxZ, 'ice patch minZ must be less than maxZ');
  }

  // 1. isPositionOnIce test
  const p0 = snowyDef.icePatches[0];
  const midX = (p0.minX + p0.maxX) / 2;
  const midZ = (p0.minZ + p0.maxZ) / 2;
  assert.strictEqual(CORE.isPositionOnIce(midX, midZ, 'snowy'), true, 'midpoint of ice patch must return true on snowy');
  assert.strictEqual(CORE.isPositionOnIce(midX, midZ, 'urban'), false, 'ice patch lookup must return false on urban');
  assert.strictEqual(CORE.isPositionOnIce(40, 40, 'snowy'), false, 'coordinates outside ice patches must return false');

  // 2. Slide physics on ice: slideDuration and slideTimeout
  assert.strictEqual(CORE.slideDuration(false), CORE.SLIDE_DURATION, 'slideDuration on normal ground must return standard SLIDE_DURATION');
  assert.ok(CORE.slideDuration(true) > CORE.SLIDE_DURATION, 'slideDuration on ice must be longer than standard SLIDE_DURATION');
  assert.strictEqual(CORE.slideTimeout(false), CORE.SLIDE_TIMEOUT_T, 'slideTimeout on normal ground must return standard SLIDE_TIMEOUT_T');
  assert.ok(CORE.slideTimeout(true) > CORE.SLIDE_TIMEOUT_T, 'slideTimeout on ice must be longer than standard SLIDE_TIMEOUT_T');

  // 3. Footstep acoustics on snow and ice
  // Player footsteps:
  assert.strictEqual(CORE.playerFootstepSound(false, false, 'urban', false), 'step');
  assert.strictEqual(CORE.playerFootstepSound(true, false, 'urban', false), 'step_crouch');
  assert.strictEqual(CORE.playerFootstepSound(false, true, 'urban', false), 'step_tac');
  assert.strictEqual(CORE.playerFootstepSound(false, false, 'snowy', false), 'step_snow');
  assert.strictEqual(CORE.playerFootstepSound(true, false, 'snowy', false), 'step_snow_crouch');
  assert.strictEqual(CORE.playerFootstepSound(false, true, 'snowy', false), 'step_snow_tac');
  assert.strictEqual(CORE.playerFootstepSound(false, false, 'snowy', true), 'step_ice');
  assert.strictEqual(CORE.playerFootstepSound(true, false, 'snowy', true), 'step_ice_crouch');
  assert.strictEqual(CORE.playerFootstepSound(false, true, 'snowy', true), 'step_ice_tac');

  // Enemy footsteps:
  assert.strictEqual(CORE.enemyFootstepSound(0, false, 'urban', false), 'estep');
  assert.strictEqual(CORE.enemyFootstepSound(0, true, 'urban', false), 'estep_heavy');
  assert.strictEqual(CORE.enemyFootstepSound(0, false, 'snowy', false), 'estep_snow');
  assert.strictEqual(CORE.enemyFootstepSound(0, true, 'snowy', false), 'estep_snow_heavy');
  assert.strictEqual(CORE.enemyFootstepSound(0, false, 'snowy', true), 'estep_ice');
  assert.strictEqual(CORE.enemyFootstepSound(0, true, 'snowy', true), 'estep_ice_heavy');

  // 4. Powder puffs on impact instead of concrete chips
  const snowImpact = CORE.surfaceImpactVfxParams('snow', 'AR');
  assert.strictEqual(snowImpact.chipCount, 0, 'snow impact must produce zero chips');
  assert.strictEqual(snowImpact.sparkCount, 0, 'snow impact must produce zero sparks');
  assert.ok(snowImpact.dustCount > 0, 'snow impact must produce dust powder particles');
  assert.strictEqual(snowImpact.dustColor0, 0xf0f6fc, 'snow dust color0 must be pale powder');
  assert.strictEqual(snowImpact.dustColor1, 0xc4d8ec, 'snow dust color1 must be icy blue-white');

  // 5. Snowfall particle parameters
  assert.strictEqual(CORE.isSnowfallEnabled('snowy'), true);
  assert.strictEqual(CORE.isSnowfallEnabled('urban'), false);
  const snowCfg = CORE.snowfallVfxParams({ particles: 500 });
  assert.strictEqual(snowCfg.enabled, true);
  assert.ok(snowCfg.rate > 0);
  assert.ok(snowCfg.radius > 0);
  assert.strictEqual(CORE.snowfallVfxParams({ particles: 0 }).enabled, false);

  // 6. Viewmodel breath-mist parameters
  assert.strictEqual(CORE.isColdBreathEnabled('snowy'), true);
  assert.strictEqual(CORE.isColdBreathEnabled('urban'), false);
  assert.ok(CORE.breathMistInterval(false, false) > 2.5);
  assert.ok(CORE.breathMistInterval(true, false) < CORE.breathMistInterval(false, false), 'sprint must shorten breath interval');
  const mistParams = CORE.breathMistVfxParams(false, false);
  assert.ok(mistParams.life > 0);
  assert.ok(mistParams.scale > 0);

  // 7. Bullet impact acoustics on snow and ice
  assert.strictEqual(CORE.surfaceImpactSound('snow'), 'impact_snow', 'snow surface bullet impact must route to impact_snow');
  assert.strictEqual(CORE.surfaceImpactSound('ice'), 'impact_ice', 'ice surface bullet impact must route to impact_ice');
});

// S5-05: every literal playSound/playSound3D call uses a valid SOUND_RECIPES key
test('S5-05: all literal playSound and playSound3D calls reference valid SOUND_RECIPES keys', () => {
  const fs = require('fs');
  const path = require('path');
  const srcDir = path.resolve(__dirname, '../../src');

  // Parse SOUND_RECIPES from 50_vfx_audio.js
  const audioSrc = fs.readFileSync(path.join(srcDir, '50_vfx_audio.js'), 'utf8');
  const recipeMatch = audioSrc.match(/const SOUND_RECIPES = \{([\s\S]*?)\n\};/);
  assert.ok(recipeMatch, 'SOUND_RECIPES object not found in 50_vfx_audio.js');
  const recipeKeys = new Set();
  const keyRegex = /^\s*(\w+):/gm;
  let m;
  while ((m = keyRegex.exec(recipeMatch[1])) !== null) {
    recipeKeys.add(m[1]);
  }
  assert.ok(recipeKeys.size > 50, `expected many recipes, got ${recipeKeys.size}`);

  // Scan all src/*.js except 05_* and 06_*
  const files = fs.readdirSync(srcDir)
    .filter(f => f.endsWith('.js') && !f.startsWith('05_') && !f.startsWith('06_'));

  const callRegex = /playSound(?:3D)?\s*\(\s*['"`](\w+)['"`]/g;
  const missing = [];

  for (const file of files) {
    const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
    let match;
    while ((match = callRegex.exec(content)) !== null) {
      const soundName = match[1];
      if (!recipeKeys.has(soundName)) {
        missing.push(`${file}: playSound('${soundName}')`);
      }
    }
  }

  if (missing.length > 0) {
    assert.fail('Missing SOUND_RECIPES entries:\n' + missing.join('\n'));
  }
});
