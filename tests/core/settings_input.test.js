'use strict';
// Core rules: Settings sanitising, touch and mobile look rules.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/settings_input.test.js
const { test, assert, CORE, grenadeBox } = require('./_shared');

test('difficulty has four ordered combat levels and saved legacy values remain valid', () => {
  const levels = Object.values(CORE.DIFFICULTIES);
  assert.deepEqual(levels.map(d => d.label), ['VERY EASY', 'EASY', 'MEDIUM', 'HARD']);
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i].dmg > levels[i - 1].dmg);
    assert.ok(levels[i].accuracy > levels[i - 1].accuracy);
    assert.ok(levels[i].reaction < levels[i - 1].reaction);
  }
  for (const key of ['recruit', 'regular', 'veteran']) {
    assert.equal(CORE.sanitizeSettings({difficulty: key}).difficulty, key);
  }
  assert.equal(CORE.sanitizeSettings({difficulty: 'invalid'}).difficulty, 'regular');
});


test('gyro sensitivity is independently configurable and sanitized', () => {
  const defaults = CORE.defaultSettings();
  assert.equal(defaults.gyroSensitivity, 1);
  assert.equal(CORE.sanitizeSettings({ gyroSensitivity: 2.5 }).gyroSensitivity, 2.5);
  assert.equal(CORE.sanitizeSettings({ gyroSensitivity: 99 }).gyroSensitivity, 4);
});


// ---------------------------------------------------------------- PERFORMANCE TELEMETRY
// Capture is opt-in and bounded so benchmark instrumentation cannot change normal
// gameplay memory use or frame work unless a caller explicitly enables it.
test('performance telemetry is disabled by default and ignores samples until enabled', () => {
  const telemetry = CORE.createFrameTimeTelemetry();
  assert.strictEqual(telemetry.enabled, false);
  assert.strictEqual(telemetry.record(16.7), false);
  assert.deepStrictEqual(telemetry.summary(), {
    count: 0, capacity: 300, min: null, max: null, p50: null, p95: null
  });
});


test('performance telemetry keeps a bounded recent window and computes percentiles', () => {
  const telemetry = CORE.createFrameTimeTelemetry({ enabled: true, maxSamples: 4 });
  [1, 2, 3, 4, 5].forEach(sample => assert.strictEqual(telemetry.record(sample), true));
  assert.deepStrictEqual(telemetry.samples(), [2, 3, 4, 5]);
  assert.deepStrictEqual(telemetry.summary(), {
    count: 4, capacity: 4, min: 2, max: 5, p50: 3.5, p95: 4.85
  });
});


test('performance telemetry rejects invalid frame times and protects sample storage', () => {
  const telemetry = CORE.createFrameTimeTelemetry({ enabled: true, maxSamples: 2 });
  assert.strictEqual(telemetry.record(-1), false);
  assert.strictEqual(telemetry.record(Infinity), false);
  assert.strictEqual(telemetry.record('16'), false);
  assert.strictEqual(telemetry.record(16), true);
  const copy = telemetry.samples();
  copy[0] = 99;
  assert.deepStrictEqual(telemetry.samples(), [16]);
});


test('runtime telemetry is opt-in, bounded, and exposes an exportable snapshot', () => {
  assert.strictEqual(typeof CORE.createRuntimeTelemetry, 'function');
  const telemetry = CORE.createRuntimeTelemetry();
  assert.strictEqual(telemetry.enabled, false);
  assert.strictEqual(telemetry.record(16.7), false);
  assert.deepStrictEqual(telemetry.snapshot(), {
    enabled: false,
    summary: { count: 0, capacity: 300, min: null, max: null, p50: null, p95: null },
    samples: []
  });
});


test('grenade bounce continues through the remaining frame after a wall impact', () => {
  const wall = grenadeBox(0, 1, 0, 0.1, 2, 4);
  const state = { position: { x: -1, y: 1, z: 0 }, velocity: { x: 10, y: 0, z: 0 } };
  CORE.stepGrenadeMotion(state, 0.2, [wall], { bounce: 0.5 });
  assert.ok(state.position.x < -0.1, 'the grenade should be on the reflected side of the wall');
  assert.ok(state.position.x > -1, 'the reflected grenade must travel during the leftover time');
  assert.ok(state.velocity.x < 0, 'wall impact must reflect horizontal velocity');
});


test('grenade motion handles multiple contacts in one frame without looping', () => {
  const left = grenadeBox(-1, 1, 0, 0.1, 2, 4);
  const right = grenadeBox(1, 1, 0, 0.1, 2, 4);
  const state = { position: { x: 0, y: 1, z: 0 }, velocity: { x: 20, y: 0, z: 0 } };
  const result = CORE.stepGrenadeMotion(state, 0.25, [left, right], { bounce: 0.5, maxContacts: 4 });
  assert.ok(result.contacts >= 2, 'one frame should be able to resolve both walls');
  assert.ok(result.contacts <= 4, 'contact handling must be bounded');
  assert.ok(Number.isFinite(state.position.x) && Number.isFinite(state.velocity.x));
});


// ---------------------------------------------------------------- GAP-01 / GAP-02
test('settings fall back to defaults when storage is empty or junk', () => {
  const d = CORE.defaultSettings();
  assert.deepStrictEqual(CORE.sanitizeSettings(null), d);
  assert.deepStrictEqual(CORE.sanitizeSettings('not an object'), d);
  assert.deepStrictEqual(CORE.sanitizeSettings({}), d);
});


test('settings reject out-of-range and hostile stored values', () => {
  // localStorage is user-editable and survives across versions: a bad number here
  // would silently break aiming or blow out the audio bus.
  const s = CORE.sanitizeSettings({
    sensitivity: 9999, fov: -1, masterVolume: 12, quality: 'ultra',
    invertY: 'yes', muted: 'true', unknownKey: 'ignored'
  });
  assert.strictEqual(s.sensitivity, 4.0, 'clamped to max');
  assert.strictEqual(s.fov, 60, 'clamped to min');
  assert.strictEqual(s.masterVolume, 1, 'clamped to max');
  assert.strictEqual(s.quality, 'auto', 'unknown enum falls back to default');
  assert.strictEqual(s.invertY, false, 'non-boolean string falls back to default');
  assert.strictEqual(s.muted, true, '"true" is accepted');
  assert.ok(!('unknownKey' in s), 'unknown keys are dropped');
});


test('settings survive a save/load round trip through JSON', () => {
  const chosen = CORE.sanitizeSettings({ sensitivity: 1.75, fov: 95, muted: true, quality: 'low' });
  const round = CORE.sanitizeSettings(JSON.parse(JSON.stringify(chosen)));
  assert.deepStrictEqual(round, chosen);
});


test('quality auto restores adaptive pixel ratio and shadow settings after low', () => {
  const low = CORE.qualityRenderSettings('low', 2, false);
  const auto = CORE.qualityRenderSettings('auto', 2, false);
  assert.strictEqual(low.shadowEnabled, false);
  assert.strictEqual(auto.shadowEnabled, true);
  assert.strictEqual(auto.shadowType, 'PCFSoftShadowMap');
  assert.strictEqual(auto.pixelRatio, 1.5);
});


test('NaN and Infinity never reach a setting', () => {
  for (const bad of [NaN, Infinity, -Infinity, undefined, {}, []]) {
    const s = CORE.sanitizeSettings({ sensitivity: bad, fov: bad, masterVolume: bad });
    assert.ok(isFinite(s.sensitivity) && s.sensitivity > 0, `sensitivity from ${String(bad)}`);
    assert.ok(isFinite(s.fov) && s.fov >= 60, `fov from ${String(bad)}`);
    assert.ok(isFinite(s.masterVolume) && s.masterVolume >= 0, `volume from ${String(bad)}`);
  }
});


test('look sensitivity scales with the setting and tightens while aiming', () => {
  const hip = CORE.lookSensitivity(1.0, 0);
  assert.ok(Math.abs(hip - CORE.BASE_SENSITIVITY) < 1e-12, 'default setting matches the original feel');
  assert.ok(Math.abs(CORE.lookSensitivity(2.0, 0) - hip * 2) < 1e-12, 'doubling the setting doubles it');
  assert.ok(CORE.lookSensitivity(1.0, 1) < hip, 'ADS is slower than the hip');
});


test('configurable graphics settings schema, sanitization, and budget rules (v116 mobile UI polish)', () => {
  const keys = ['enemyDetail', 'sceneryDetail', 'effects', 'ragdollQuality', 'shadowQuality', 'postProcessing'];
  for (const k of keys) {
    assert.strictEqual(CORE.defaultSettings()[k], 'auto', k);
    assert.strictEqual(CORE.sanitizeSettings({ [k]: 'invalid' })[k], 'auto');
    const choice = CORE.SETTINGS_SCHEMA[k].values.at(-1);
    assert.strictEqual(CORE.sanitizeSettings({ [k]: choice })[k], choice);
  }

  // Auto desktop vs mobile
  const desktop = CORE.graphicsSettings({}, false);
  const mobile = CORE.graphicsSettings({}, true);
  assert.strictEqual(desktop.enemyDetailed, true);
  assert.strictEqual(mobile.enemyDetailed, false);
  assert.strictEqual(desktop.sceneryDetailed, true);
  assert.strictEqual(mobile.sceneryDetailed, false);
  assert.strictEqual(desktop.particles, 2600);
  assert.strictEqual(mobile.particles, 900);
  assert.strictEqual(desktop.ragdollMax, 6);
  assert.strictEqual(mobile.ragdollMax, 3);
  assert.strictEqual(desktop.shadowSize, 2048);
  assert.strictEqual(mobile.shadowSize, 1024);
  assert.strictEqual(desktop.shadowExtent, 38);
  assert.strictEqual(mobile.shadowExtent, 26);
  assert.strictEqual(desktop.shadowEnemies, 8);
  assert.strictEqual(mobile.shadowEnemies, 4);
  assert.strictEqual(desktop.anisotropy, 8);
  assert.strictEqual(mobile.anisotropy, 4);

  // Explicit overrides on touch
  const full = CORE.graphicsSettings({
    enemyDetail: 'detailed',
    sceneryDetail: 'detailed',
    effects: 'full',
    ragdollQuality: 'full',
    shadowQuality: 'high',
    postProcessing: 'on',
    quality: 'high'
  }, true);
  assert.strictEqual(full.enemyDetailed, true);
  assert.strictEqual(full.sceneryDetailed, true);
  assert.strictEqual(full.particles, 2600);
  assert.strictEqual(full.flashLights, true);
  assert.strictEqual(full.ragdollMax, 6);
  assert.strictEqual(full.ragdollSimulation, 10);
  assert.strictEqual(full.shadowSize, 2048);
  assert.strictEqual(full.shadowEnemies, 8);
  assert.strictEqual(full.shadowType, 'PCFSoftShadowMap');
  assert.strictEqual(full.anisotropy, 8);
  assert.strictEqual(full.postfx, true);

  // Off settings
  const off = CORE.graphicsSettings({
    effects: 'off',
    ragdollQuality: 'off',
    shadowQuality: 'off',
    postProcessing: 'off'
  }, false);
  assert.strictEqual(off.particles, 0);
  assert.strictEqual(off.flashLights, false);
  assert.strictEqual(off.ragdollMax, 0);
  assert.strictEqual(off.shadowEnabled, false);
  assert.strictEqual(off.postfx, false);
});


test('v156 mobile UI polish: touch control activation gating, downed key sanitization, and action capability rules', () => {
  // 1. Touch control activation gating across player lifecycle states
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-fire', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-reload', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-jump', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-slide', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-ads', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-melee', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-swap', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-pause', true, false, false, false, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('joy-base', true, false, false, false, false), true);

  // Downed player: fire, reload, pause, joy are enabled; actions/stanced buttons are locked
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-fire', true, false, false, true, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-reload', true, false, false, true, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-pause', true, false, false, true, false), true);
  assert.strictEqual(CORE.canTouchControlActivate('joy-base', true, false, false, true, false), true);

  assert.strictEqual(CORE.canTouchControlActivate('tbtn-jump', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-slide', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-ads', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-melee', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-swap', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-nade', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-tactical', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-streak', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-plate', true, false, false, true, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-use', true, false, false, true, false), false);

  // Dead player: all controls locked
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-fire', true, false, true, false, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-reload', true, false, true, false, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-pause', true, false, true, false, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-jump', true, false, true, false, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('joy-base', true, false, true, false, false), false);

  // Paused / editing / unstarted
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-pause', true, true, false, false, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-fire', true, true, false, false, false), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-pause', true, false, false, false, true), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-fire', true, false, false, false, true), false);
  assert.strictEqual(CORE.canTouchControlActivate('tbtn-fire', false, false, false, false, false), false);

  // 2. Action key lockout while downed
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('Space'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('KeyC'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('Mouse2'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('KeyG'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('__use'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('__melee'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('__plate'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('__tactical'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('__streak'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('__field'), true);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('KeyW'), false);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned('KeyR'), false);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned(''), false);
  assert.strictEqual(CORE.isActionKeyLockedWhileDowned(null), false);

  // 3. Downed input key sanitization
  const k = { KeyC: true, Mouse2: true, KeyG: true, __use: true, KeyW: true };
  const p = { Space: true, __melee: true, __plate: true, KeyR: true };
  const cleared = CORE.sanitizeDownedInputKeys(k, p);
  assert.strictEqual(cleared, 7);
  assert.strictEqual(k.KeyC, false);
  assert.strictEqual(k.Mouse2, false);
  assert.strictEqual(k.KeyG, false);
  assert.strictEqual(k.KeyW, true);
  assert.strictEqual(p.Space, undefined);
  assert.strictEqual(p.__melee, undefined);
  assert.strictEqual(p.__plate, undefined);
  assert.strictEqual(p.KeyR, true);

  // Null / empty safety
  assert.strictEqual(CORE.sanitizeDownedInputKeys(null, null), 0);
});


test('v161 mobile UI polish: optical ADS & scope look sensitivity scaling, touch action availability, and empty control pointer-events', () => {
  // 1. Constants
  assert.strictEqual(CORE.TOUCH_ADS_SENSITIVITY_MUL, 0.65);
  assert.strictEqual(CORE.TOUCH_SCOPED_SENSITIVITY_MUL, 0.40);
  assert.strictEqual(CORE.TOUCH_STEADY_SENSITIVITY_MUL, 0.25);

  // 2. Optical look sensitivity scaling
  assert.strictEqual(CORE.touchLookSensitivity(1.0, false, false, false), 1.0);
  assert.ok(Math.abs(CORE.touchLookSensitivity(1.0, true, false, false) - 0.65) < 1e-4);
  assert.ok(Math.abs(CORE.touchLookSensitivity(1.0, true, true, false) - 0.40) < 1e-4);
  assert.ok(Math.abs(CORE.touchLookSensitivity(1.0, true, true, true) - 0.25) < 1e-4);
  assert.ok(Math.abs(CORE.touchLookSensitivity(1.5, true, false, false) - (1.5 * 0.65)) < 1e-4);
  assert.ok(Math.abs(CORE.touchLookSensitivity(2.0, true, true, false) - (2.0 * 0.40)) < 1e-4);
  assert.strictEqual(CORE.touchLookSensitivity(null, false, false, false), 1.0);
  assert.strictEqual(CORE.touchLookSensitivity(-2, false, false, false), 1.0);

  // 3. Action availability validation
  assert.strictEqual(CORE.isTouchActionAvailable('ready'), true);
  assert.strictEqual(CORE.isTouchActionAvailable('urgent'), true);
  assert.strictEqual(CORE.isTouchActionAvailable('active'), true);
  assert.strictEqual(CORE.isTouchActionAvailable('empty'), false);
  assert.strictEqual(CORE.isTouchActionAvailable('locked'), false);
  assert.strictEqual(CORE.isTouchActionAvailable('cooldown'), false);
});


test('milestone 3: settings schema includes gameMap enum defaulting to urban', () => {
  const schema = CORE.SETTINGS_SCHEMA.gameMap;
  assert.ok(schema, 'SETTINGS_SCHEMA must define gameMap');
  assert.strictEqual(schema.type, 'enum');
  assert.strictEqual(schema.def, 'urban');
  assert.ok(schema.values.includes('urban') && schema.values.includes('snowy'));

  const sanitized = CORE.sanitizeSettings({ gameMap: 'snowy' });
  assert.strictEqual(sanitized.gameMap, 'snowy');
  const fallback = CORE.sanitizeSettings({ gameMap: 'invalid_map' });
  assert.strictEqual(fallback.gameMap, 'urban');
});
