'use strict';
// Core rules: Player movement, reach, mantle, fall damage, stamina.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/movement.test.js
const { test, assert, CORE, box } = require('./_shared');

test('gyro look converts wrapped sensor angles into finite scaled camera deltas', () => {
  const out = {};
  CORE.gyroLookDelta(1, 2, 0.5, out);
  assert.equal(out.yaw, -1);
  assert.equal(out.pitch, -0.5);
  CORE.gyroLookDelta(0, 180, 2, out);
  assert.equal(out.yaw, 360);
  assert.equal(out.pitch, 0);
  CORE.gyroLookDelta(NaN, Infinity, 1, out);
  assert.equal(out.yaw, 0);
  assert.equal(out.pitch, 0);
});


test('gyro vertical and horizontal axes follow landscape screen orientation', () => {
  const out = {};
  CORE.gyroScreenLookDelta(3, 7, 90, 1, out);
  assert.equal(out.yaw, -3);
  assert.equal(out.pitch, -7);
  CORE.gyroScreenLookDelta(3, 7, 270, 1, out);
  assert.equal(out.yaw, 3);
  assert.equal(out.pitch, 7);
});


// ---------------------------------------------------------------- BUG-02
test('BUG-02: horizontal distance ignores the 1.7 m eye-height offset', () => {
  // Enemy feet at (0,0,0); player eye vector at (0,1.7,0) — same ground spot.
  // The old 3-D check read 1.7 m of pure height as separation and let the enemy
  // stand inside the player. Horizontal distance must report ~0.
  const d = CORE.horizDist(0, 0, 0, 0);
  assert.strictEqual(d, 0);
});


test('melee windup requires the same vertical reach as impact', () => {
  assert.strictEqual(CORE.withinReach(1.5, 0, 2.5), true);
  assert.strictEqual(CORE.withinReach(1.5, 3.65, 2.5), false,
    'an enemy below the player must not begin a melee swing through a slab');
});


test('BUG-02: an enemy at melee reach is inside the stop radius, not outside it', () => {
  const STOP = 1.9;
  // Enemy 1.0 m away on the ground, player anchored at eye height 1.7.
  const horizontal = CORE.horizDist(1.0, 0, 0, 0);
  const naive3D = Math.sqrt(1.0 * 1.0 + 1.7 * 1.7);
  assert.ok(horizontal < STOP, 'horizontal check correctly triggers the stop');
  assert.ok(naive3D > STOP, 'the old 3-D check would have failed to trigger it');
});


// ---------------------------------------------------------------- BUG-03
test('BUG-03: movement is sub-stepped so no substep exceeds the thinnest wall', () => {
  const THINNEST_WALL = 0.8;
  const MAX_STEP = 0.3;
  const sprint = 8.91;                 // speed * sprintMul
  const n = CORE.subStepCount(sprint, 0.1, MAX_STEP);
  assert.ok(n > 1, 'a 0.1 s frame at sprint speed must be split');
  assert.ok((sprint * 0.1) / n < THINNEST_WALL,
    `per-substep travel ${(sprint * 0.1) / n} must stay under ${THINNEST_WALL} m`);
});


test('BUG-03: normal frames are not sub-stepped', () => {
  assert.strictEqual(CORE.subStepCount(8.91, 1 / 60, 0.3), 1);
  assert.strictEqual(CORE.subStepCount(0, 0.1, 0.3), 1);
});


test('BUG-03: substep count is capped so a pathological dt cannot stall the frame', () => {
  assert.ok(CORE.subStepCount(1e6, 1, 0.3) <= CORE.MAX_SUBSTEPS);
});


// ---------------------------------------------------------------- FRAME-RATE / PHYSICS
// A render stall must catch up scheduled automatic shots instead of silently
// lowering the weapon's effective RPM.
test('automatic-fire schedule catches up every missed shot deadline', () => {
  const interval = 60 / 600;
  const schedule = CORE.advanceShotSchedule(0.35, 0.05, interval);
  assert.strictEqual(schedule.shots, 4);
  assert.ok(Math.abs(schedule.nextShot - 0.45) < 1e-12);
});


test('automatic-fire catch-up caps shots after a long render stall', () => {
  const interval = 60 / 600;
  const schedule = CORE.advanceShotSchedule(5.05, 0.05, interval, 4);
  assert.strictEqual(schedule.shots, 4, 'one stalled frame must not fire an unbounded burst');
  assert.ok(Math.abs(schedule.nextShot - 0.45) < 1e-12,
    'capping work must preserve the next missed deadline for a later frame');
});


test('fire clock bounds a render stall without bounding gameplay physics policy', () => {
  assert.strictEqual(CORE.fireClockStep(5, 0.5), 0.5);
  assert.strictEqual(CORE.fireClockStep(0.2, 0.5), 0.2);
  assert.strictEqual(CORE.fireClockStep(-1, 0.5), 0);
});


test('inactive automatic-fire time resets the schedule instead of banking deadlines', () => {
  assert.strictEqual(CORE.shotScheduleAfterInactive(12.5), 0);
});


test('landing impact sampling includes velocity on the landing substep', () => {
  assert.strictEqual(CORE.landingImpactSpeed(0, -12), 12);
  assert.strictEqual(CORE.landingImpactSpeed(8, -6), 8);
});



// ---- BUG-11: ceiling resolve -------------------------------------------------
// The old resolveVertical() zeroed upward velocity on a head bonk but never moved
// the head back out of the slab, so a long frame or a boosted jump could carry it
// through. These pin the replacement's contract.

test('BUG-11 nothing overhead leaves the eye untouched', () => {
  assert.strictEqual(CORE.ceilingClamp(2.5, 0, Infinity, 1.7, 0.2), 2.5);
});


test('BUG-11 a head below the ceiling is not pulled down', () => {
  // eye 2.5 -> head 2.7, slab starts at 3.65: clear, leave it alone.
  assert.strictEqual(CORE.ceilingClamp(2.5, 0, 3.65, 1.7, 0.2), 2.5);
});


test('BUG-11 a head inside the ceiling is pushed back under it', () => {
  // eye 3.6 -> head 3.8, slab bottom 3.65. Clamp the eye to 3.45 so the head
  // sits exactly at the slab, instead of merely stopping the velocity.
  assert.ok(Math.abs(CORE.ceilingClamp(3.6, 0, 3.65, 1.7, 0.2) - 3.45) < 1e-9);
});


test('BUG-11 a head already past the ceiling is pulled back, not left through', () => {
  // This is the actual bug: one big dt puts the eye above the slab entirely.
  // Zeroing velocity there would strand the player inside the geometry.
  const out = CORE.ceilingClamp(5.0, 0, 3.65, 1.7, 0.2);
  assert.ok(Math.abs(out - 3.45) < 1e-9);
  assert.ok(out + 0.2 <= 3.65 + 1e-9, 'head must end up at or below the slab');
});


test('BUG-11 standing on the floor beats clearing the ceiling', () => {
  // A crawlspace shorter than the player: clamping to clear the slab would put
  // the eye at 0.8 - 0.2 = 0.6, below the 1.7 the floor demands. Sinking the
  // camera into the ground is worse than a head in a slab, so the floor wins.
  assert.strictEqual(CORE.ceilingClamp(1.7, 0, 0.8, 1.7, 0.2), 1.7);
});


test('BUG-11 the clamp is relative to the floor being stood on', () => {
  // Standing on a 2 m crate under a 5 m slab: eye 5.2 -> clamp to 4.8.
  assert.strictEqual(CORE.ceilingClamp(5.2, 2, 5.0, 1.7, 0.2), 4.8);
  // Same crate, slab too low to fit under: hold at the crate top + eye height.
  assert.strictEqual(CORE.ceilingClamp(3.7, 2, 3.0, 1.7, 0.2), 3.7);
});


test('BUG-11 crouching changes the clearance the clamp allows', () => {
  // Crouched eye height 1.1: a 2.0 m slab is passable standing? No - clamp to 1.8.
  assert.strictEqual(CORE.ceilingClamp(2.4, 0, 2.0, 1.1, 0.2), 1.8);
});


// ---- Mantle (MOV-01) ----
test('a crate above step height becomes climbable', () => {
  const t = CORE.mantleTarget(0, 0, 0, 0, 1, [box(0, 0.5, 1, 2, 1, 2, 'wood')]);
  assert.ok(t, 'a 1 m crate is a route, not scenery');
  assert.ok(Math.abs(t.y - 1) < 1e-9, 'and the player lands on top of it');
});


test('mantle refuses a ledge with no headroom above it', () => {
  const boxes = [box(0, 0.5, 1, 2, 1, 2, 'wood'), box(0, 1.6, 1, 2, 0.4, 2, 'concrete')];
  assert.strictEqual(CORE.mantleTarget(0, 0, 0, 0, 1, boxes), null,
    'mantling into the underside of a slab is worse than not mantling');
});


test('mantle clearance uses standing headroom at the ledge and along the transition', () => {
  const ledge = box(0, 0.5, 1, 2, 1, 2, 'wood');
  const lowCeiling = box(0, 2.575, 1, 2, 0.35, 2, 'concrete');
  assert.ok(CORE.mantleTarget(0, 0, 0, 0, 1, [ledge, lowCeiling], { headroom: 1.3 }),
    'the synthetic opening is large enough only for crouch clearance');
  assert.strictEqual(CORE.mantleTarget(0, 0, 0, 0, 1, [ledge, lowCeiling]), null,
    'a standing player cannot mantle beneath the low ceiling');

  const transitionLedge = box(0, 0.5, 1, 2, 1, 2, 'wood');
  const transitionBeam = box(0, 2.575, 0.3, 2, 0.35, 0.2, 'concrete');
  assert.strictEqual(CORE.mantleTarget(0, 0, 0, 0, 1, [transitionLedge, transitionBeam]), null,
    'standing clearance must hold across the whole mantle transition, not only at its endpoint');
});


test('mantle ignores anything step-up already handles or nothing can reach', () => {
  assert.strictEqual(CORE.mantleTarget(0, 0, 0, 0, 1, [box(0, 0.15, 1, 2, 0.3, 2, 'wood')]), null,
    'a kerb is step-up territory');
  assert.strictEqual(CORE.mantleTarget(0, 0, 0, 0, 1, [box(0, 2.5, 1, 2, 5, 2, 'concrete')]), null,
    'a wall is a wall');
  assert.strictEqual(CORE.mantleTarget(0, 0, 0, 0, 1, []), null);
});


test('mantle picks the highest qualifying ledge under the probe', () => {
  const boxes = [box(0, 0.35, 1, 2, 0.7, 2, 'wood'), box(0, 0.6, 1, 2, 1.2, 2, 'wood')];
  const t = CORE.mantleTarget(0, 0, 0, 0, 1, boxes);
  assert.ok(Math.abs(t.y - 1.2) < 1e-9, 'stacked cover mantles to the top, not the first hit');
});


// ---- Fall damage ----
test('short drops are free and long ones are not', () => {
  assert.strictEqual(CORE.fallDamage(0), 0);
  assert.strictEqual(CORE.fallDamage(CORE.FALL_SAFE_SPEED), 0, 'the safe speed is safe');
  // The curve is quadratic, so a drop barely over the threshold rounds to zero
  // rather than chipping a point off. That soft shoulder is the point — BUG-07 was
  // a damage cliff, and putting one back here would be the same mistake.
  assert.strictEqual(CORE.fallDamage(CORE.FALL_SAFE_SPEED + 0.1), 0, 'no cliff at the edge');
  assert.ok(CORE.fallDamage(CORE.FALL_SAFE_SPEED * 1.3) > 0, 'but a real overshoot hurts');
  assert.strictEqual(CORE.fallDamage(CORE.FALL_LETHAL_SPEED), 100);
  assert.strictEqual(CORE.fallDamage(999), 100, 'and never more than 100');
});


test('fall damage rises with impact speed and never goes backwards', () => {
  let prev = -1;
  for (let v = 0; v <= 30; v += 0.5) {
    const d = CORE.fallDamage(v);
    assert.ok(d >= prev, 'damage fell between ' + (v - 0.5) + ' and ' + v);
    prev = d;
  }
});


test('a jump off a crate is survivable and a drop off the roof is not', () => {
  // Impact speed for a free fall from h is sqrt(2 g h) with the game's gravity.
  const g = 16;
  const speedFrom = (h) => Math.sqrt(2 * g * h);
  assert.strictEqual(CORE.fallDamage(speedFrom(1.5)), 0, 'stepping off a crate');
  assert.strictEqual(CORE.fallDamage(speedFrom(2.8)), 0, 'off a container');
  assert.ok(CORE.fallDamage(speedFrom(6.9)) > 0, 'off the central building roof');
  assert.ok(CORE.fallDamage(speedFrom(6.9)) < 100, 'but it should not be an instant kill');
});


test('a hard landing costs speed, a soft one does not', () => {
  assert.strictEqual(CORE.landingSpeedMul(CORE.FALL_SAFE_SPEED), 1);
  assert.ok(CORE.landingSpeedMul(CORE.FALL_SAFE_SPEED * 1.5) < 1);
  assert.ok(CORE.landingSpeedMul(99) > 0, 'never zero, never negative');
  let prev = 2;
  for (let v = 0; v <= 40; v += 1) {
    const m = CORE.landingSpeedMul(v);
    assert.ok(m <= prev + 1e-9, 'the penalty must not ease off as the drop grows');
    prev = m;
  }
});


// ============================================================================
// Reach needs a vertical gate, and ragdoll collision needs a broad phase
// ============================================================================

test('reach requires being close horizontally AND on the same level', () => {
  // BUG-02 made every gameplay radius horizontal, which was right: player.pos sits
  // at eye height and a 3-D distance read 1.7 m of pure height as separation. But
  // horizontal-only makes a whole storey invisible — an agent on the ground floor
  // measured zero distance from a player on the slab 5.85 m above it and swung
  // through the concrete.
  assert.strictEqual(CORE.withinReach(1.5, 0, 2.5), true, 'beside each other');
  assert.strictEqual(CORE.withinReach(0, 5.85, 2.5), false, 'directly below, one storey');
  assert.strictEqual(CORE.withinReach(0, -5.85, 2.5), false, 'directly above, one storey');
  assert.strictEqual(CORE.withinReach(9, 0, 2.5), false, 'same level, far away');
});


test('the vertical allowance is generous enough for a crate', () => {
  // An agent standing on a crate or a step must still reach a player beside it.
  // Only a whole storey should break contact.
  assert.strictEqual(CORE.withinReach(1.5, 1.2, 2.5), true, 'on a knee-high crate');
  assert.strictEqual(CORE.withinReach(1.5, -1.2, 2.5), true, 'player on the crate');
  assert.ok(CORE.REACH_MAX_VERT >= 1.8, 'a step up must not break melee');
  assert.ok(CORE.REACH_MAX_VERT < 3.4, 'but a floor must');
});


test('the vertical gate is symmetric and respects its own boundary', () => {
  const v = CORE.REACH_MAX_VERT;
  assert.strictEqual(CORE.withinReach(1, v, 2.5), true, 'exactly at the limit is in');
  assert.strictEqual(CORE.withinReach(1, -v, 2.5), true);
  assert.strictEqual(CORE.withinReach(1, v + 0.01, 2.5), false, 'just past it is out');
  assert.strictEqual(CORE.withinReach(1, -v - 0.01, 2.5), false);
});


test('reach respects the horizontal boundary too, and rejects junk', () => {
  assert.strictEqual(CORE.withinReach(2.5, 0, 2.5), true, 'exactly at reach is in');
  assert.strictEqual(CORE.withinReach(2.51, 0, 2.5), false);
  assert.strictEqual(CORE.withinReach(NaN, 0, 2.5), false, 'NaN must not read as in reach');
  assert.strictEqual(CORE.withinReach(1, NaN, 2.5), false);
});


test('a caller can tighten the vertical allowance but not lose it', () => {
  assert.strictEqual(CORE.withinReach(1, 1.5, 2.5, 1.0), false, 'explicit tighter limit');
  assert.strictEqual(CORE.withinReach(1, 0.5, 2.5, 1.0), true);
  assert.strictEqual(CORE.withinReach(1, 1.5, 2.5, undefined), true, 'undefined uses the default');
});


test('isAutoSprint triggers on forward joystick tilt above threshold without ADS', () => {
  assert.strictEqual(CORE.JOYSTICK_SPRINT_FORWARD, 0.72);
  assert.strictEqual(CORE.JOYSTICK_SPRINT_MAGNITUDE, 0.82);
  // Full forward push (moveX: 0, moveZ: 1.0, ads: false) -> sprints
  assert.strictEqual(CORE.isAutoSprint(0, 1.0, false), true);
  // Forward-right diagonal (moveX: 0.45, moveZ: 0.75, magnitude = 0.875) -> sprints
  assert.strictEqual(CORE.isAutoSprint(0.45, 0.75, false), true);
  // ADS blocks sprint regardless of joystick deflection
  assert.strictEqual(CORE.isAutoSprint(0, 1.0, true), false);
  assert.strictEqual(CORE.isAutoSprint(0.45, 0.75, true), false);
  // Deflection below forward threshold fails even if magnitude is large (e.g. side-strafe)
  assert.strictEqual(CORE.isAutoSprint(0.85, 0.5, false), false);
  // Deflection below magnitude threshold fails even with forward tilt
  assert.strictEqual(CORE.isAutoSprint(0, 0.75, false), false);
  // Neutral/center stick fails
  assert.strictEqual(CORE.isAutoSprint(0, 0, false), false);
  // Backward tilt fails
  assert.strictEqual(CORE.isAutoSprint(0, -1.0, false), false);
  // Rejects invalid/non-numeric/NaN/Infinity inputs safely
  assert.strictEqual(CORE.isAutoSprint(NaN, 1.0, false), false);
  assert.strictEqual(CORE.isAutoSprint(0, Infinity, false), false);
  assert.strictEqual(CORE.isAutoSprint('0', 1.0, false), false);
  assert.strictEqual(CORE.isAutoSprint(undefined, 1.0, false), false);
});


// A held sprint control must behave like the keyboard's Shift: any direction, any
// stick depth. Auto-sprint (full forward tilt) stays available for players who
// never touch the button.
test('touchSprintIntent honours a held sprint control in any direction', () => {
  // Half-depth forward push: too shallow for auto-sprint, sprinting while held.
  assert.strictEqual(CORE.isAutoSprint(0, 0.5, false), false);
  assert.strictEqual(CORE.touchSprintIntent(true, 0, 0.5, false), true);
  // Sideways and backward movement sprint too, exactly like Shift on desktop.
  assert.strictEqual(CORE.touchSprintIntent(true, -0.9, 0, false), true);
  assert.strictEqual(CORE.touchSprintIntent(true, 0, -0.6, false), true);
  // Aiming down sights cancels sprint while the button is held.
  assert.strictEqual(CORE.touchSprintIntent(true, 1.0, 0.8, true), false);
  // A held button with a centred stick has no movement input to speed up.
  assert.strictEqual(CORE.touchSprintIntent(true, 0, 0, false), false);
  // Release falls back to the existing auto-sprint rule.
  assert.strictEqual(CORE.touchSprintIntent(false, 0, 1.0, false), true);
  assert.strictEqual(CORE.touchSprintIntent(false, 0, 0.5, false), false);
  // Junk input never sprints.
  assert.strictEqual(CORE.touchSprintIntent(true, NaN, 0.5, false), false);
  assert.strictEqual(CORE.touchSprintIntent(true, '1', 1, false), false);
  // A non-boolean held flag is treated as "not held": the auto rule decides.
  assert.strictEqual(CORE.touchSprintIntent('yes', 0, 0.3, false), false);
  assert.strictEqual(CORE.touchSprintIntent('yes', 0, 1.0, false), true);
});


test('joystickInput clamps radius, maps screen delta to movement axes, and gates deadzone', () => {
  assert.strictEqual(CORE.JOYSTICK_RADIUS, 56);
  assert.strictEqual(CORE.JOYSTICK_DEADZONE, 0.12);

  // Full forward push (up on screen is negative dy = -56) -> clamped (0, -56), moveX 0, moveZ +1.0
  const fwd = CORE.joystickInput(0, -56, 56, 0.12);
  assert.strictEqual(fwd.clampedX, 0);
  assert.strictEqual(fwd.clampedY, -56);
  assert.strictEqual(fwd.moveX, 0);
  assert.strictEqual(fwd.moveZ, 1.0);

  // Over-displacement (> radius): clamps stick displacement to radius (56)
  const over = CORE.joystickInput(0, -112, 56, 0.12);
  assert.strictEqual(over.clampedX, 0);
  assert.strictEqual(over.clampedY, -56);
  assert.strictEqual(over.moveX, 0);
  assert.strictEqual(over.moveZ, 1.0);

  // Strafe right (positive dx = +56, dy = 0) -> clamped (56, 0), moveX +1.0, moveZ 0
  const right = CORE.joystickInput(56, 0, 56, 0.12);
  assert.strictEqual(right.clampedX, 56);
  assert.strictEqual(right.clampedY, 0);
  assert.strictEqual(right.moveX, 1.0);
  assert.strictEqual(right.moveZ, 0);

  // Backward push (positive dy = +56) -> clamped (0, 56), moveX 0, moveZ -1.0
  const back = CORE.joystickInput(0, 56, 56, 0.12);
  assert.strictEqual(back.clampedX, 0);
  assert.strictEqual(back.clampedY, 56);
  assert.strictEqual(back.moveX, 0);
  assert.strictEqual(back.moveZ, -1.0);

  // Inside deadzone (< 0.12 * 56 = 6.72 px): visual stick tracks displacement, movement zeroed
  const dead = CORE.joystickInput(4, -4, 56, 0.12);
  assert.strictEqual(dead.clampedX, 4);
  assert.strictEqual(dead.clampedY, -4);
  assert.strictEqual(dead.moveX, 0);
  assert.strictEqual(dead.moveZ, 0);

  // Uses default constants when parameters are omitted
  const def = CORE.joystickInput(0, -56);
  assert.strictEqual(def.clampedY, -56);
  assert.strictEqual(def.moveZ, 1.0);

  // Rejects invalid/non-numeric inputs safely
  const invalid = CORE.joystickInput(NaN, 0);
  assert.strictEqual(invalid.clampedX, 0);
  assert.strictEqual(invalid.clampedY, 0);
  assert.strictEqual(invalid.moveX, 0);
  assert.strictEqual(invalid.moveZ, 0);
});


test('touchMovementKeys, JOYSTICK_MOVE_THRESHOLD, and touchReloadState resolve mobile touch input and reload feedback', () => {
  // Constant verification
  assert.strictEqual(CORE.JOYSTICK_MOVE_THRESHOLD, 0.15);

  // Discrete movement key resolution
  const forward = CORE.touchMovementKeys(0, 0.5);
  assert.deepStrictEqual(forward, { w: true, s: false, a: false, d: false });

  const backward = CORE.touchMovementKeys(0, -0.5);
  assert.deepStrictEqual(backward, { w: false, s: true, a: false, d: false });

  const right = CORE.touchMovementKeys(0.5, 0);
  assert.deepStrictEqual(right, { w: false, s: false, a: false, d: true });

  const left = CORE.touchMovementKeys(-0.5, 0);
  assert.deepStrictEqual(left, { w: false, s: false, a: true, d: false });

  // Diagonal movement
  const diag = CORE.touchMovementKeys(0.4, -0.4);
  assert.deepStrictEqual(diag, { w: false, s: true, a: false, d: true });

  // Sub-threshold deadzone deflection
  const dead = CORE.touchMovementKeys(0.1, -0.1);
  assert.deepStrictEqual(dead, { w: false, s: false, a: false, d: false });

  // Custom threshold parameter
  const custom = CORE.touchMovementKeys(0.3, 0.3, 0.4);
  assert.deepStrictEqual(custom, { w: false, s: false, a: false, d: false });

  // Reusable output object avoids garbage collection allocation
  const reusableOut = { w: false, s: false, a: false, d: false };
  const res = CORE.touchMovementKeys(0.6, 0.7, 0.15, reusableOut);
  assert.strictEqual(res, reusableOut);
  assert.strictEqual(reusableOut.w, true);
  assert.strictEqual(reusableOut.d, true);

  // Corrupt / non-numeric input handling
  const junk = CORE.touchMovementKeys('bad', NaN);
  assert.deepStrictEqual(junk, { w: false, s: false, a: false, d: false });

  // touchReloadState: urgent when magazine is empty with reserves and not reloading
  assert.strictEqual(CORE.touchReloadState(0, 30, false), 'urgent');
  assert.strictEqual(CORE.touchReloadState(-1, 5, false), 'urgent');

  // Reloading state overrides empty status
  assert.strictEqual(CORE.touchReloadState(0, 30, true), 'reloading');
  assert.strictEqual(CORE.touchReloadState(15, 30, true), 'reloading');

  // Normal / non-urgent states
  assert.strictEqual(CORE.touchReloadState(15, 30, false), '', 'ammo in magazine is not urgent');
  assert.strictEqual(CORE.touchReloadState(1, 30, false), '', 'last round in magazine is not yet urgent');
  assert.strictEqual(CORE.touchReloadState(0, 0, false), '', 'depleted reserve has no ammo to reload');
  assert.strictEqual(CORE.touchReloadState(0, -5, false), '', 'negative reserve has no ammo to reload');
  assert.strictEqual(CORE.touchReloadState(NaN, 30, false), '', 'corrupt ammo returns non-urgent default');
});


test('slideSpeedAt and slideJumpBoost govern kinetic slide momentum and jump transfer', () => {
  const sprintSpd = 5.4 * 1.5; // 8.1 m/s
  const crouchSpd = 5.4 * 0.5; // 2.7 m/s

  // At start of slide (t = 0): 1.2x sprint speed = 9.72 m/s
  const startSpeed = CORE.slideSpeedAt(0, sprintSpd, crouchSpd, 0.9, 1.2, 0.5);
  assert.ok(Math.abs(startSpeed - 9.72) < 1e-4);

  // At end of slide (t = 0.9): crouch speed = 2.7 m/s
  const endSpeed = CORE.slideSpeedAt(0.9, sprintSpd, crouchSpd, 0.9, 1.2, 0.5);
  assert.ok(Math.abs(endSpeed - 2.7) < 1e-4);

  // Halfway through slide (t = 0.45): exact midpoint = 6.21 m/s
  const midSpeed = CORE.slideSpeedAt(0.45, sprintSpd, crouchSpd, 0.9, 1.2, 0.5);
  assert.ok(Math.abs(midSpeed - 6.21) < 1e-4);

  // Clamping outside bounds
  assert.ok(Math.abs(CORE.slideSpeedAt(-0.5, sprintSpd, crouchSpd, 0.9, 1.2, 0.5) - 9.72) < 1e-4);
  assert.ok(Math.abs(CORE.slideSpeedAt(2.0, sprintSpd, crouchSpd, 0.9, 1.2, 0.5) - 2.7) < 1e-4);

  // Jump boost transfer
  assert.strictEqual(CORE.slideJumpBoost(0, sprintSpd, 1.35, 0.3), 1.0);
  const sprintBoost = CORE.slideJumpBoost(sprintSpd, sprintSpd, 1.35, 0.3);
  assert.ok(Math.abs(sprintBoost - 1.30) < 1e-4);

  // Max boost clamping
  const cappedBoost = CORE.slideJumpBoost(sprintSpd * 2, sprintSpd, 1.35, 0.3);
  assert.strictEqual(cappedBoost, 1.35);
});


test('stepPlayerStamina and isPlayerExhausted govern stamina depletion, recovery, and exhaustion gates', () => {
  const maxStamina = 5.0;

  // Base sprint drain (1.0/s)
  const drained = CORE.stepPlayerStamina(5.0, maxStamina, true, false, 1.0, 1.0, 2.2, 0.7);
  assert.ok(Math.abs(drained - 4.0) < 1e-4);

  // Tactical sprint drain (2.2/s)
  const tacDrained = CORE.stepPlayerStamina(5.0, maxStamina, true, true, 1.0, 1.0, 2.2, 0.7);
  assert.ok(Math.abs(tacDrained - 2.8) < 1e-4);

  // Drain clamping to 0
  const empty = CORE.stepPlayerStamina(1.0, maxStamina, true, true, 2.0, 1.0, 2.2, 0.7);
  assert.strictEqual(empty, 0);

  // Recovery (0.7/s)
  const recovered = CORE.stepPlayerStamina(0, maxStamina, false, false, 2.0, 1.0, 2.2, 0.7);
  assert.ok(Math.abs(recovered - 1.4) < 1e-4);

  // Recovery clamping to maxStamina
  const full = CORE.stepPlayerStamina(4.8, maxStamina, false, false, 1.0, 1.0, 2.2, 0.7);
  assert.strictEqual(full, 5.0);

  // Exhaustion state gates
  // Zero stamina triggers exhaustion
  assert.strictEqual(CORE.isPlayerExhausted(0, false, maxStamina, 0.35), true);

  // Stays exhausted until recovering past 35% threshold (1.75)
  assert.strictEqual(CORE.isPlayerExhausted(1.5, true, maxStamina, 0.35), true);
  assert.strictEqual(CORE.isPlayerExhausted(1.75, true, maxStamina, 0.35), true);
  assert.strictEqual(CORE.isPlayerExhausted(1.8, true, maxStamina, 0.35), false);

  // Non-exhausted player is not exhausted while stamina remains positive
  assert.strictEqual(CORE.isPlayerExhausted(1.0, false, maxStamina, 0.35), false);
});


test('canRegenHealth and stepHealthRegen govern natural combat recovery', () => {
  const maxHp = 100;
  const regenDelay = 4.0;

  // Downed player cannot regenerate
  assert.strictEqual(CORE.canRegenHealth(true, 5.0, regenDelay, 50, maxHp), false);

  // Damage delay lockout
  assert.strictEqual(CORE.canRegenHealth(false, 3.5, regenDelay, 50, maxHp), false);

  // Full health needs no regeneration
  assert.strictEqual(CORE.canRegenHealth(false, 5.0, regenDelay, 100, maxHp), false);

  // Bleeding out / dead cannot regenerate
  assert.strictEqual(CORE.canRegenHealth(false, 5.0, regenDelay, 0, maxHp), false);

  // Valid regen conditions
  assert.strictEqual(CORE.canRegenHealth(false, 5.0, regenDelay, 60, maxHp), true);

  // Step health regen calculation
  const healed = CORE.stepHealthRegen(60, maxHp, 20, 1.0, 0.5);
  assert.ok(Math.abs(healed - 70) < 1e-4);

  // Step health regen with difficulty multiplier
  const hardHealed = CORE.stepHealthRegen(60, maxHp, 20, 0.8, 0.5);
  assert.ok(Math.abs(hardHealed - 68) < 1e-4);

  // Clamped at maxHealth
  const cappedHeal = CORE.stepHealthRegen(95, maxHp, 20, 1.0, 1.0);
  assert.strictEqual(cappedHeal, 100);
});


test('ammoPickupRestore and medkitPickupRestore calculate resource replenishment and perk scaling', () => {
  // Ammo pickup: 1.5x mag size (30 * 1.5 = 45 rounds)
  const ammoRes = CORE.ammoPickupRestore(30, 120, 30, 1.0);
  assert.strictEqual(ammoRes, 75);

  // Ammo pickup with Scavenger perk (1.6x -> 72 rounds)
  const scavAmmo = CORE.ammoPickupRestore(30, 120, 30, 1.6);
  assert.strictEqual(scavAmmo, 102);

  // Ammo pickup reserve cap
  const cappedAmmo = CORE.ammoPickupRestore(100, 120, 30, 1.6);
  assert.strictEqual(cappedAmmo, 120);

  // Medkit pickup: base 35 HP + 15 Armor
  const medkitRes = CORE.medkitPickupRestore(50, 100, 10, 50, 1.0);
  assert.strictEqual(medkitRes.health, 85);
  assert.strictEqual(medkitRes.armor, 25);

  // Medkit pickup with Scavenger perk (35 * 1.6 = 56 HP, 15 * 1.6 = 24 Armor)
  const scavMedkit = CORE.medkitPickupRestore(50, 100, 10, 50, 1.6);
  assert.strictEqual(scavMedkit.health, 100); // capped from 106
  assert.strictEqual(scavMedkit.armor, 34);

  // Medkit pickup clamping at full health/armor
  const fullMedkit = CORE.medkitPickupRestore(95, 100, 45, 50, 1.0);
  assert.strictEqual(fullMedkit.health, 100);
  assert.strictEqual(fullMedkit.armor, 50);
});
