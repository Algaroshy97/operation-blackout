// ============ PLAYER CONTROLLER ============
'use strict';
const keys = Object.create(null);
const pressed = Object.create(null);
let paused = false, started = false, pointerLocked = false;
let mouse1Down = false;
let mouseX = 0, mouseY = 0;
const keyboardSprint = { toggled: false, lastTap: -99, tactical: false };
const touchSprint = { toggled: false, lastTap: -99, tactical: false };
const keyboardCrouch = { toggled: false };
const touchCrouch = { toggled: false };
let tacOwner = null, lastSprintInput = null;

function pressSprint(input, mode) {
  if (!started || paused || gameEnded || player.dead || player.downed || player.exhausted) return;
  const tactical = CORE.isTacSprintTriggered(gameT, input.lastTap, false, TAC_TAP_WINDOW);
  input.lastTap = tactical ? -99 : gameT;
  if (mode === 'toggle') input.toggled = tactical || !input.toggled;
  if (tactical) input.tactical = true;
}

function resetSprintInput(input) {
  input.toggled = false;
  input.lastTap = -99;
  input.tactical = false;
  if (tacOwner === input) {
    player.tacT = 0;
    tacOwner = null;
  }
}

function resetKeyboardSprint() {
  resetSprintInput(keyboardSprint);
  delete keys.ShiftLeft;
}

function resetKeyboardCrouch() {
  keyboardCrouch.toggled = false;
  if (typeof player !== 'undefined' && player) {
    player.crouchAfterSlide = false;
    player.prevCrouchHeld = false;
  }
  delete keys.KeyC;
  delete keys.ControlLeft;
  delete keys.ControlRight;
  delete pressed.KeyC;
  delete pressed.ControlLeft;
  delete pressed.ControlRight;
}

function resetTouchCrouch() {
  touchCrouch.toggled = false;
  if (typeof player !== 'undefined' && player) {
    player.crouchAfterSlide = false;
    player.prevCrouchHeld = false;
  }
  delete keys.__touchCrouch;
  delete pressed.__slide;
}

addEventListener('keydown', function (e) {
  if (e.repeat) return;
  if (typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting()) {
    if (e.code === 'Escape' || e.code === 'KeyZ') {
      e.preventDefault();
      if (typeof cancelAirstrikeTargeting === 'function') cancelAirstrikeTargeting(false);
    }
    return;
  }
  keys[e.code] = true; pressed[e.code] = true;
  if (e.code === 'ShiftLeft') pressSprint(keyboardSprint, getSetting('keyboardSprint'));
  if (['Space','ArrowUp','ArrowDown','KeyW','KeyA','KeyS','KeyD'].indexOf(e.code) >= 0) e.preventDefault();
  if ((e.code === 'Escape' || e.code === 'KeyP') && started && !paused) pauseGame();
  if (e.code === 'Tab') {
    e.preventDefault();
    if (started && !paused && typeof setScoreboardVisible === 'function') setScoreboardVisible(true);
  }
});
addEventListener('keyup', function (e) {
  keys[e.code] = false;
  if (e.code === 'Tab') {
    e.preventDefault();
    if (typeof setScoreboardVisible === 'function') setScoreboardVisible(false);
  }
});

canvas.addEventListener('mousedown', function (e) {
  if (!started || paused || player.dead) return;
  if (typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting()) {
    if (e.button === 2 && typeof cancelAirstrikeTargeting === 'function') cancelAirstrikeTargeting(false);
    return;
  }
  if (!pointerLocked) { requestLockSafe(); return; }
  if (e.button === 0) mouse1Down = true;
  if (e.button === 2) keys['Mouse2'] = true;
});
addEventListener('mouseup', function (e) {
  if (e.button === 0) mouse1Down = false;
  if (e.button === 2) keys['Mouse2'] = false;
});
function clearInputState() {
  resetSprintInput(keyboardSprint);
  resetSprintInput(touchSprint);
  resetKeyboardCrouch();
  resetTouchCrouch();
  player.sprinting = false;
  if (typeof cancelTouchSniperFire === 'function') cancelTouchSniperFire();
  if (typeof rebaselineGyro === 'function') rebaselineGyro();
  mouse1Down = false; mouseX = 0; mouseY = 0;
  for (const k in keys) delete keys[k];
  for (const k in pressed) delete pressed[k];
  if (typeof touchState !== 'undefined') {
    touchState.moveX = 0; touchState.moveZ = 0; touchState.firing = false;
    touchState.tapFiring = false; touchState.sniperReleaseShot = false;
    touchState.ads = false; touchState.lookX = 0; touchState.lookY = 0;
  }
  window.__analogMove = null;
}
addEventListener('blur', function () {
  clearInputState();
  if (typeof cancelAirstrikeTargeting === 'function' && typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting()) cancelAirstrikeTargeting(true);
});
addEventListener('pagehide', function () {
  clearInputState();
  if (typeof cancelAirstrikeTargeting === 'function' && typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting()) cancelAirstrikeTargeting(true);
});
document.addEventListener('visibilitychange', function () {
  if (document.hidden) {
    clearInputState();
    if (typeof cancelAirstrikeTargeting === 'function' && typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting()) cancelAirstrikeTargeting(true);
  }
});
addEventListener('contextmenu', function (e) {
  e.preventDefault();
  if (typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting() && typeof cancelAirstrikeTargeting === 'function') cancelAirstrikeTargeting(false);
});
canvas.addEventListener('wheel', function (e) {
  if (started && !paused && !player.dead && !player.downed && !(typeof extraction !== 'undefined' && extraction && extraction.phase === 'cinematic')) cycleWeapon(e.deltaY > 0 ? 1 : -1);
}, { passive: true });

document.addEventListener('pointerlockchange', function () {
  pointerLocked = document.pointerLockElement === canvas;
  if (pointerLocked) $id('pointer-lock-hint').hidden = true;
  if (!pointerLocked && started && !paused && !player.dead && !gameEnded &&
      !(typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting())) pauseGame();
});
document.addEventListener('pointerlockerror', function () { showPointerLockHint(); });
const MAX_MOUSE_EVENT_DELTA = 80; // reject pointer-lock spikes after a lost/stalled frame
addEventListener('mousemove', function (e) {
  if (!pointerLocked || paused) return;
  mouseX += Math.max(-MAX_MOUSE_EVENT_DELTA, Math.min(MAX_MOUSE_EVENT_DELTA, e.movementX));
  mouseY += Math.max(-MAX_MOUSE_EVENT_DELTA, Math.min(MAX_MOUSE_EVENT_DELTA, e.movementY));
});

// ---- Player state ----
const player = {
  team: 'friendly', isPlayer: true,
  spawnProtectionT: 0,
  pos: new THREE.Vector3(0, CFG.player.height, 24),
  vel: new THREE.Vector3(),
  yaw: Math.PI, pitch: 0,
  onGround: false, crouching: false, sprinting: false, exhausted: false,
  health: CFG.player.health, armor: CFG.player.armor,
  stamina: CFG.player.maxStamina,
  lastDamageT: -99, dead: false,
  lastAttacker: null, downedBy: null,
  kills: 0, deaths: 0,
  bobPhase: 0, bobAmp: 0,
  recoilP: 0, recoilY: 0,   // accumulated recoil offsets (decayed)
  // slide state
  sliding: false, slideT: 0, slideBlend: 0, stanceOffset: 0, slideDir: new THREE.Vector3(),
  crouchAfterSlide: false, prevCrouchHeld: false,
  // jump feel
  coyoteT: 0, jumpBufT: 0, lastGroundT: 0,
  // mantle (see tryMantle) and tactical-sprint burst
  mantleT: 0, mantleFrom: new THREE.Vector3(), mantleTo: new THREE.Vector3(),
  tacT: 0,
  // fall damage: peak downward speed while airborne, and the landing recovery
  airSpeedY: 0, landStunT: 0,
  // last stand: alive, but on the floor and bleeding out
  downed: false,
  heartbeatT: 0
};

// Juggernaut raises the ceiling, so nothing may compare against the raw config
// number any more or the perk silently caps itself away.
function playerMaxHealth() { return CORE.perkMaxHealth(CFG.player.health, perks); }

function eyeHeight() { return player.crouching ? CFG.player.crouchHeight : CFG.player.height; }

// Ground/step height for horizontal collision: we can step onto ledges up to 0.60m
const STEP_H = CORE.STEP_HEIGHT;
// Mantle: step-up alone caps at STEP_H, so a 1 m crate was scenery rather than a
// route and the arena's scattered cover could not be used as one.
const MANTLE_TIME = CORE.MANTLE_DURATION;
const MANTLE_REACH = 0.9;
const MANTLE_MAX_RISE = 1.7;
// Tactical sprint: a short burst at higher speed, paid for with a faster stamina
// burn. Sprint was one speed, which made every rotation feel the same length.
const TAC_TAP_WINDOW = CORE.TAC_TAP_WINDOW;
const TAC_DURATION = CORE.TAC_DURATION;
const TAC_MUL = CORE.TAC_SPRINT_SPEED_MUL;
const TAC_DRAIN = 2.2;
// Distance from the eye to the top of the head. The ceiling resolve keeps this
// much space between the camera and any slab overhead.
const HEAD_CLEARANCE = 0.20;
// Collision is discrete AABB overlap, not swept, so one long frame can teleport
// straight through a wall. The thinnest collidable wall in the arena is 0.8 m and
// dt is clamped at 0.1 s, which at sprint speed is 0.89 m of travel — enough to
// pass clean through. Cap per-substep travel well under that.
const MAX_MOVE_STEP = 0.30;

// Horizontal AABB resolve with step-up allowance
const _resolveOut = { axis: 'x', val: 0 };
function resolveXZ(pos, r) {
  const feet = pos.y - eyeHeight();
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!CORE.isColliderRelevantXZ(c.min.y, c.max.y, feet, pos.y, STEP_H)) continue;
    if (CORE.resolveAabbXZ(pos.x, pos.z, r, c, _resolveOut)) {
      if (_resolveOut.axis === 'x') { pos.x = _resolveOut.val; player.vel.x = 0; }
      else { pos.z = _resolveOut.val; player.vel.z = 0; }
    }
  }
  // arena bounds
  pos.x = Math.max(-mapBounds, Math.min(mapBounds, pos.x));
  pos.z = Math.max(-mapBounds, Math.min(mapBounds, pos.z));
}

// Vertical resolve: find highest floor below feet+step, lowest ceiling above head
const _vertBoundsOut = { floorY: 0, ceilY: Infinity };
function resolveVertical(pos, r) {
  const feet = pos.y - eyeHeight();
  const bounds = CORE.resolveVerticalBounds(pos.x, pos.z, r, colliders, feet, STEP_H, GROUND, _vertBoundsOut);
  const floorY = bounds.floorY;
  const ceilY = bounds.ceilY;
  const target = floorY + eyeHeight();
  if (pos.y <= target + 0.001 && player.vel.y <= 0) {
    pos.y = target; player.vel.y = 0; player.onGround = true;
  } else {
    player.onGround = false;
  }
  const clamped = CORE.ceilingClamp(pos.y, floorY, ceilY, eyeHeight(), HEAD_CLEARANCE);
  if (clamped < pos.y) {
    pos.y = clamped;
    if (player.vel.y > 0) player.vel.y = 0;   // bonk head
  }
}

const tmpV = new THREE.Vector3();
const _assistFrom = new THREE.Vector3();
const _assistDir = new THREE.Vector3();
const _velOut = { x: 0, z: 0 };
const _targetVelOut = { x: 0, z: 0 };
const _absYOut = { offset: 0, delta: 0 };
const _absPOut = { offset: 0, delta: 0 };
const _bobStepOut = { phase: 0, amp: 0 };
const _jumpTimersOut = { coyoteT: 0, jumpBufT: 0 };
const _assistDeltasOut = { yawDelta: 0, pitchDelta: 0 };
const _assistLookOut = { yaw: 0, pitch: 0 };
function updatePlayerStance(wantCrouch, dt) {
  // Change the collision height around the feet and ease the visual eye height.
  if (wantCrouch !== player.crouching &&
      (wantCrouch || CORE.hasCrouchHeadroom(player.pos.x, player.pos.z, CFG.player.radius, player.pos.y + CFG.player.height - eyeHeight(), CFG.player.height, colliders))) {
    const previousHeight = eyeHeight();
    player.crouching = wantCrouch;
    const heightDelta = eyeHeight() - previousHeight;
    player.pos.y += heightDelta;
    player.stanceOffset -= heightDelta;
  }
  player.stanceOffset *= Math.exp(-15 * dt);
}
function updatePlayer(dt) {
  if (player.dead) return;
  if (player.spawnProtectionT > 0 && (typeof paused === 'undefined' || !paused)) {
    player.spawnProtectionT = (typeof CORE !== 'undefined' && typeof CORE.stepSpawnProtection === 'function')
      ? CORE.stepSpawnProtection(player.spawnProtectionT, dt)
      : Math.max(0, player.spawnProtectionT - dt);
  }
  // mobile: joystick axes -> keys/look accumulators
  applyTouchInput();
  // look
  const sens = CORE.lookSensitivity(getSetting('sensitivity'), adsAmount);
  const invertY = getSetting('invertY') ? -1 : 1;
  // aim assist: when ADS/scoped and near an enemy, add a gentle pull toward chest
  let assistYaw = 0, assistPitch = 0;
  if (adsAmount > 0.8 && enemies.length) {
    camera.getWorldPosition(_assistFrom);
    _assistDir.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const nudged = applyAimAssist(_assistDir, _assistFrom);
    // convert nudge into small yaw/pitch deltas (applied as look rotation offset, not permanent)
    if (CORE.hasAimAssistNudge(nudged, _assistDir)) {
      CORE.aimAssistAngularDeltas(nudged.x, nudged.y, nudged.z, _assistDir.x, _assistDir.y, _assistDir.z, _assistDeltasOut);
      assistYaw = _assistDeltasOut.yawDelta;
      assistPitch = _assistDeltasOut.pitchDelta;
    }
  }
  // Counter-input spends the outstanding recoil BEFORE it moves the real aim.
  // Recoil is an additive camera offset that decays back to zero, so a player who
  // pulled down used to keep the correction in player.pitch and finish the burst
  // aiming at the floor: the kick went away, their compensation did not.
  const yawDelta = -mouseX * sens;
  const pitchDelta = -mouseY * sens * invertY;
  CORE.absorbRecoil(player.recoilY, yawDelta, _absYOut);
  CORE.absorbRecoil(player.recoilP, pitchDelta, _absPOut);
  player.recoilY = _absYOut.offset;
  player.recoilP = _absPOut.offset;
  player.yaw += _absYOut.delta;
  player.pitch += _absPOut.delta;
  CORE.stepAimAssistLook(player.yaw, player.pitch, assistYaw, assistPitch, dt, CORE.AIM_ASSIST_TRACK_RATE, _assistLookOut);
  player.yaw = _assistLookOut.yaw;
  player.pitch = _assistLookOut.pitch;
  mouseX = 0; mouseY = 0;
  // recoil decay — now only what the player did NOT compensate for
  const curGun = typeof curW === 'function' ? curW() : null;
  const decayRate = typeof CORE !== 'undefined' && typeof CORE.weaponRecoilDecayRate === 'function'
    ? CORE.weaponRecoilDecayRate(curGun ? curGun.type : '', !!player.crouching, !!player.sliding)
    : CORE.RECOIL_DECAY_RATE;
  player.recoilP = CORE.recoilDecay(player.recoilP, dt, decayRate);
  player.recoilY = CORE.recoilDecay(player.recoilY, dt, decayRate);

  // A mantle owns movement while it runs. Looking around stays live, which is why
  // this sits after the look block rather than at the top of the function.
  if (player.mantleT > 0) {
    keyboardSprint.tactical = touchSprint.tactical = false;
    const step = CORE.stepMantleProgress(player.mantleT, dt, MANTLE_TIME);
    player.mantleT = step.remainingT;
    player.pos.lerpVectors(player.mantleFrom, player.mantleTo, step.progressK);
    player.vel.set(0, 0, 0);
    if (step.completed) { player.onGround = true; player.coyoteT = CORE.MANTLE_COYOTE_GRACE; }
    return;
  }

  const analogMove = window.__analogMove;
  const moveX = analogMove ? analogMove.x : Number(!!keys.KeyD) - Number(!!keys.KeyA);
  const moveZ = analogMove ? analogMove.z : Number(!!keys.KeyW) - Number(!!keys.KeyS);
  const moveThreshold = analogMove ? CORE.JOYSTICK_MOVE_THRESHOLD : 0;
  const movingInput = Math.abs(moveX) > moveThreshold || Math.abs(moveZ) > moveThreshold;
  const sprintInput = analogMove ? touchSprint : keyboardSprint;
  const runRequested = analogMove ? touchRunRequested()
    : getSetting('keyboardSprint') === 'toggle' ? keyboardSprint.toggled : keys.ShiftLeft;
  const canRun = movingInput && !keys.Mouse2 && !player.downed && player.landStunT <= 0;

  // ---- Slide & Crouch (C/Ctrl or touch) ----
  const kbCrouchMode = typeof getSetting === 'function' ? getSetting('keyboardCrouch') : 'hold';
  const tCrouchMode = typeof getSetting === 'function' ? getSetting('touchCrouch') : 'hold';
  const kbCrouchEdge = !!(pressed['KeyC'] || pressed['ControlLeft'] || pressed['ControlRight']);
  const touchCrouchEdge = !!pressed['__slide'];
  const crouchKey = !!(keys.KeyC || keys.ControlLeft || keys.ControlRight || keys.__touchCrouch);
  const crouchPressed = kbCrouchEdge || touchCrouchEdge;
  const wasSliding = player.sliding;
  const wasSprinting = player.sprinting && lastSprintInput === sprintInput;
  const startsSlide = !wasSliding && (crouchKey || crouchPressed) &&
    (wasSprinting || (runRequested && !player.crouching)) && player.onGround && canRun && !player.exhausted;
  const wantsTac = sprintInput.tactical;
  keyboardSprint.tactical = touchSprint.tactical = false;
  if (!wasSliding) {
    if (tacOwner !== sprintInput) player.tacT = 0;
    if (wantsTac && (startsSlide || (runRequested && canRun && !crouchKey)) && !player.exhausted) {
      player.tacT = TAC_DURATION;
      tacOwner = sprintInput;
    }
  }
  let finishSlideCrouched = false;
  if (startsSlide) {
    startSlide(moveX, moveZ);
    player.crouchAfterSlide = false;
  }
  if (player.sliding) {
    player.slideT += dt;
    // A/D or a lateral stick input curves the slide smoothly.
    if (Math.abs(moveX) > moveThreshold) {
      const steerRate = CORE.SLIDE_ACTIVE_STEER_RATE || CORE.SLIDE_STEER_RATE;
      CORE.stepSlideSteering(player.slideDir.x, player.slideDir.z, Math.sign(moveX), player.yaw, dt, steerRate, player.slideDir);
    }
    const isTacSlide = typeof player !== 'undefined' && typeof player.tacT === 'number' && player.tacT > 0;
    const sprintBase = typeof CORE !== 'undefined' && typeof CORE.slideBaseSprintSpeed === 'function'
      ? CORE.slideBaseSprintSpeed(CFG.player.speed, CFG.player.sprintMul, isTacSlide)
      : CFG.player.speed * CFG.player.sprintMul;
    const crouchBase = CFG.player.speed * CORE.SLIDE_END_MUL;
    const activeMId = (typeof getActiveMap === 'function') ? (getActiveMap().id || 'urban') : 'urban';
    const onIce = typeof CORE !== 'undefined' && typeof CORE.isPositionOnIce === 'function' && CORE.isPositionOnIce(player.pos.x, player.pos.z, activeMId);
    const slideDur = typeof CORE !== 'undefined' && typeof CORE.activeSlideDuration === 'function'
      ? CORE.activeSlideDuration(onIce)
      : (typeof CORE.slideDuration === 'function' ? CORE.slideDuration(onIce) : CORE.SLIDE_DURATION);
    const slideSpeed = CORE.slideSpeedAt(player.slideT, sprintBase, crouchBase, slideDur, CORE.SLIDE_START_MUL, CORE.SLIDE_END_MUL);
    player.vel.x = player.slideDir.x * slideSpeed;
    player.vel.z = player.slideDir.z * slideSpeed;
    if (wasSliding && crouchPressed && CORE.canSlideCancel(player.slideT, CORE.SLIDE_CANCEL_MIN_T)) {
      player.sliding = false;
      finishSlideCrouched = true;
      playSound(CORE.slideCancelSound());
      spawnSlideDust(player.pos, 'cancel', Math.hypot(player.vel.x, player.vel.z));
    }
    if (player.sliding && CORE.isSlideExpired(player.slideT, true, movingInput, slideDur, CORE.SLIDE_STOP_MIN_T)) {
      player.sliding = false;
      finishSlideCrouched = true;
      spawnSlideDust(player.pos, 'stop', Math.hypot(player.vel.x, player.vel.z));
    }
    // slide-jump: convert momentum into a boost jump (exits crouch/slide)
    if (pressed['Space'] && player.onGround) {
      player.sliding = false;
      finishSlideCrouched = false;
      player.crouchAfterSlide = false;
      keyboardCrouch.toggled = false;
      touchCrouch.toggled = false;
      const spd = Math.hypot(player.vel.x, player.vel.z);
      const boost = CORE.slideJumpBoost(spd, sprintBase, CORE.SLIDE_BOOST_MAX, CORE.SLIDE_BOOST_SCALE);
      player.vel.x *= boost; player.vel.z *= boost;
      player.vel.y = CFG.player.jumpVel * CORE.SLIDE_JUMP_Y_MUL;
      player.onGround = false;
      player.jumpBufT = 0;
      player.coyoteT = 0;
      playSound(CORE.jumpSound(true));
      spawnSlideDust(player.pos, 'jump', spd);
    }
  }
  if (finishSlideCrouched) {
    // A fresh sprint press should stand and run, not toggle off the old sprint.
    sprintInput.toggled = false;
    const activeMode = analogMove ? tCrouchMode : kbCrouchMode;
    if (activeMode === 'toggle') {
      if (analogMove) touchCrouch.toggled = true;
      else keyboardCrouch.toggled = true;
    } else {
      player.crouchAfterSlide = true;
    }
  } else if (!startsSlide && !wasSliding) {
    if (kbCrouchEdge) {
      if (kbCrouchMode === 'toggle') keyboardCrouch.toggled = !keyboardCrouch.toggled;
      else player.crouchAfterSlide = false;
    }
    if (touchCrouchEdge) {
      if (tCrouchMode === 'toggle') touchCrouch.toggled = !touchCrouch.toggled;
      else player.crouchAfterSlide = false;
    }
    if (player.prevCrouchHeld && !crouchKey) player.crouchAfterSlide = false;
  }
  if (!finishSlideCrouched && !wasSliding && player.crouching && (pressed['Space'] || pressed['ShiftLeft'] || pressed['__touchSprint'])) {
    player.crouchAfterSlide = false;
    keyboardCrouch.toggled = false;
    touchCrouch.toggled = false;
  }
  player.prevCrouchHeld = crouchKey;

  updatePlayerStance(player.sliding || crouchKey || keyboardCrouch.toggled || touchCrouch.toggled || player.crouchAfterSlide || player.downed, dt);
  const slideTarget = player.sliding ? 1 : 0;
  player.slideBlend += (slideTarget - player.slideBlend) * -Math.expm1(-(slideTarget ? 12 : 8) * dt);

  const wantSprint = runRequested && canRun && !player.crouching;
  if (player.tacT > 0 && ((!player.sliding && (!wantSprint || tacOwner !== sprintInput)) || player.exhausted)) player.tacT = 0;
  else if (player.tacT > 0) player.tacT = Math.max(0, player.tacT - dt);
  const wasExhausted = player.exhausted;
  if (wantSprint && !player.exhausted) {
    player.sprinting = true;
    player.stamina = CORE.stepPlayerStamina(player.stamina, CFG.player.maxStamina, true, player.tacT > 0, dt, 1, TAC_DRAIN, CORE.STAMINA_RECOVER_RATE);
    player.exhausted = CORE.isPlayerExhausted(player.stamina, player.exhausted, CFG.player.maxStamina, CORE.STAMINA_EXHAUST_RECOVER_RATIO);
    if (player.exhausted) player.sprinting = false;
  } else {
    player.sprinting = false;
    player.stamina = CORE.stepPlayerStamina(player.stamina, CFG.player.maxStamina, false, false, dt, 1, TAC_DRAIN, CORE.STAMINA_RECOVER_RATE);
    player.exhausted = CORE.isPlayerExhausted(player.stamina, player.exhausted, CFG.player.maxStamina, CORE.STAMINA_EXHAUST_RECOVER_RATIO);
  }
  lastSprintInput = sprintInput;
  if (player.exhausted || player.downed) {
    resetSprintInput(keyboardSprint);
    resetSprintInput(touchSprint);
  }
  const exSnd = CORE.exhaustionSound(player.exhausted, wasExhausted);
  if (exSnd) playSound(exSnd);

  // Analog movement keeps stick magnitude for walking.
  let ix = moveX, iz = moveZ;
  window.__analogMag = analogMove ? Math.min(1, Math.hypot(ix, iz)) : 1;
  const len = Math.hypot(ix, iz);
  if (len > 0) { ix /= len; iz /= len; }
  const cw = curW();
  const speed = CORE.playerMoveSpeed(
    CFG.player.speed,
    window.__analogMag || 1,
    player.sprinting,
    player.tacT > 0,
    player.downed,
    player.landStunT > 0,
    player.crouching,
    adsDown(),
    CFG.player.sprintMul,
    CFG.player.crouchMul,
    cw ? CORE.weaponAdsMoveMultiplier(cw.type, cw.moveMul) : 1,
    typeof plateT === 'number' && plateT > 0
  );
  CORE.movementTargetVelocity(ix, iz, player.yaw, speed, _targetVelOut);
  const targetVX = _targetVelOut.x, targetVZ = _targetVelOut.z;
  // air control: partial authority while airborne (not while sliding)
  const rate = CORE.movementAccelRate(player.onGround, player.sliding, len > 0, CFG.player.accel, CFG.player.decel);
  if (!player.sliding) {
    CORE.stepHorizontalVelocity(player.vel.x, player.vel.z, targetVX, targetVZ, rate, dt, player.onGround, len > 0, _velOut);
    player.vel.x = _velOut.x;
    player.vel.z = _velOut.z;
  }

  // jump: coyote time (0.12s grace after leaving ground) + jump buffering (0.15s)
  CORE.stepJumpTimers(player.coyoteT, player.jumpBufT, player.onGround, !!pressed['Space'], dt, _jumpTimersOut);
  player.coyoteT = _jumpTimersOut.coyoteT;
  player.jumpBufT = _jumpTimersOut.jumpBufT;
  if (player.onGround) player.lastGroundT = gameT;
  // A mantle beats a jump: if there is a ledge in front, climbing it is what the
  // player meant. Anything under STEP_H is already handled by step-up.
  if (player.downed || player.landStunT > 0) player.jumpBufT = 0;
  if (player.jumpBufT > 0 && !player.sliding && tryMantle()) {
    player.jumpBufT = 0;
  } else if (CORE.canInitiateJump(player.jumpBufT, player.coyoteT, player.crouching, player.sliding, player.downed, player.landStunT)) {
    player.vel.y = CFG.player.jumpVel;
    player.onGround = false; player.coyoteT = 0; player.jumpBufT = 0;
    playSound(CORE.jumpSound(false));
  }

  // gravity + integrate, sub-stepped so a long frame cannot tunnel a thin wall
  const moveSpeedNow = Math.max(Math.hypot(player.vel.x, player.vel.z), Math.abs(player.vel.y));
  const steps = CORE.subStepCount(moveSpeedNow, dt, MAX_MOVE_STEP);
  const sdt = dt / steps;
  for (let s = 0; s < steps; s++) {
    player.vel.y -= CFG.player.gravity * sdt;
    // Capture the landing substep's downward velocity before resolveVertical()
    // zeroes it, rather than waiting for the next render frame.
    if (!player.onGround) player.airSpeedY = CORE.landingImpactSpeed(player.airSpeedY, player.vel.y);
    player.pos.x += player.vel.x * sdt;
    player.pos.z += player.vel.z * sdt;
    player.pos.y += player.vel.y * sdt;
    resolveXZ(player.pos, CFG.player.radius);
    resolveVertical(player.pos, CFG.player.radius);
  }

  // health regen
  // A downed player does not regenerate: the bleed-out has to mean something.
  const timeSinceDmg = gameT - player.lastDamageT;
  const maxHp = playerMaxHealth();
  if (CORE.canRegenHealth(player.downed, timeSinceDmg, CFG.player.regenDelay, player.health, maxHp)) {
    player.health = CORE.stepHealthRegen(player.health, maxHp, CFG.player.regenRate, diff().regen, dt);
  }

  // critical health heartbeat audio
  const isCrit = CORE.isHealthCritical(player.health, maxHp);
  if (CORE.shouldPlayHeartbeat(player.dead, player.downed, isCrit)) {
    const bpm = CORE.heartbeatBpm(player.health, maxHp);
    const hb = CORE.stepHeartbeatTimer(player.heartbeatT, dt, bpm);
    player.heartbeatT = hb.nextTimer;
    if (hb.ready) playSound(CORE.heartbeatSound());
  } else {
    player.heartbeatT = 0;
  }

  // head bob
  const hSpeed = Math.hypot(player.vel.x, player.vel.z);
  CORE.stepHeadBob(player.bobPhase, player.bobAmp, player.onGround, hSpeed, player.sprinting, dt, _bobStepOut);
  player.bobPhase = _bobStepOut.phase;
  player.bobAmp = _bobStepOut.amp;

  // Fall damage. The original code said "none (arena is flat)", which stopped being
  // true the moment mantling put the player on crates, containers and the roof. The
  // impact speed is sampled BEFORE the resolver zeroes it, on the frame the player
  // regains ground contact.
  if (!player.onGround) {
    player.airSpeedY = Math.max(player.airSpeedY, -player.vel.y);
  } else if (player.airSpeedY > 0) {
    const impact = player.airSpeedY;
    player.airSpeedY = 0;
    const dust = CORE.landingDustParams(impact);
    if (dust && typeof fxDust === 'function') fxDust(player.pos, dust.count, dust.spread, dust.color);
    const dmg = CORE.fallDamage(impact);
    if (dmg > 0) {
      const mul = CORE.landingSpeedMul(impact);
      player.vel.x *= mul;
      player.vel.z *= mul;
      player.landStunT = CORE.landingStunDuration(mul);
      damagePlayer(dmg, undefined, 'fall');
      player._heavyLanded = true;
      playSound(CORE.landingSound(true));
      playSound('hurt');
    }
  }
  // A hard landing costs a moment of control: no sprint, no jump, reduced speed.
  if (player.landStunT > 0) player.landStunT = Math.max(0, player.landStunT - dt);
  // out-of-bounds safety
  if (player.pos.y < -5) { player.pos.set(0, CFG.player.height, 24); player.vel.set(0, 0, 0); }
}

// damage entry point (called by enemies/projectiles)
function damagePlayer(amount, dirDeg, damageType, attacker) {
  const nearby = typeof LAN !== 'undefined' && LAN.channel;
  if (nearby && LAN.role !== 'host') return;
  if (player.dead || godMode) return;
  if (player.spawnProtectionT > 0) return;
  if (player.invulnerable || (typeof runPhase !== 'undefined' && runPhase === 'cinematic')) return;
  const activeMode = typeof getActiveMode === 'function' ? getActiveMode() : null;
  const isSettled = (typeof matchSettled === 'function')
    ? matchSettled()
    : ((typeof gameEnded !== 'undefined' && gameEnded) || (!!(activeMode && activeMode.id && activeMode.id !== 'survival') && typeof activeMode.isOver === 'function' && activeMode.isOver()));
  if (isSettled) return;
  // Gun Game bots hit harder or softer depending on the tier weapon they earned.
  const attackerMul = (typeof actorDamageMul === 'function') ? actorDamageMul(attacker) : 1;
  if (attackerMul !== 1) amount = amount * attackerMul;
  // Remember how this blow landed: the Gun Game ladder only credits weapon kills
  // and only a knife kill demotes, so the type has to survive to killPlayer().
  player.lastDamageType = (typeof damageType === 'string' && damageType) ? damageType : undefined;
  const allowFriendlyFire = (typeof CFG !== 'undefined' && CFG && CFG.friendlyFire === true) || (attacker && attacker.friendlyFire === true) || player.friendlyFire === true;
  if (attacker && attacker !== player && !attacker.isPlayer) {
    const isAlly = (typeof CORE !== 'undefined' && typeof CORE.isFriendlyFire === 'function')
      ? CORE.isFriendlyFire(attacker, player)
      : (((attacker.team || (attacker.kind !== undefined ? 'enemy' : 'friendly'))) === (player.team || 'friendly'));
    if (isAlly && !allowFriendlyFire) return;
  }
  const res = CORE.resolveArmorDamage(amount, player.armor, undefined, damageType);
  const armorSnd = CORE.armorDamageSound(player.armor, res.remainingArmor, res.absorbedDamage);
  player.armor = res.remainingArmor;
  player.health -= res.healthDamage;
  player.lastDamageT = gameT;
  player.lastAttacker = attacker || null;
  if (armorSnd) playSound(armorSnd);
  showDamageFx(dirDeg, amount, res.healthDamage, res.absorbedDamage);
  updateHudHealth();
  // A lethal hit no longer ends the run outright: losing 30-40 minutes to one
  // mistake was the worst moment the game had. downPlayer() decides between a
  // Second Wind, a bleed-out, and death.
  if (player.health <= 0) {
    player.health = 0;
    if (nearby) killPlayer(attacker);
    else downPlayer(attacker);
  }
}

let godMode = false;

// ---- Mantle ----
function tryMantle() {
  if (player.mantleT > 0) return false;
  const dirX = -Math.sin(player.yaw), dirZ = -Math.cos(player.yaw);
  const feet = player.pos.y - eyeHeight();
  const t = CORE.mantleTarget(feet, player.pos.x, player.pos.z, dirX, dirZ, colliders, {
    reach: MANTLE_REACH,
    minRise: STEP_H,
    maxRise: MANTLE_MAX_RISE,
    headroom: CFG.player.height,
    radius: CFG.player.radius
  });
  if (!t) return false;
  player.mantleT = MANTLE_TIME;
  player.mantleFrom.set(player.pos.x, player.pos.y, player.pos.z);
  player.mantleTo.set(t.x, t.y + CFG.player.height, t.z);
  player.sliding = false;
  player.onGround = false;
  playSound(CORE.mantleSound());
  spawnSlideDust(player.pos, 'mantle', Math.hypot(player.vel.x, player.vel.z));
  return true;
}

// ---- Slide helpers ----
function startSlide(moveX = 0, moveZ = 1) {
  player.sliding = true;
  player.slideT = 0;
  // Carry existing momentum, or use the movement input when starting from rest.
  const hv = tmpV.set(player.vel.x, 0, player.vel.z);
  if (hv.lengthSq() <= 1) {
    CORE.movementTargetVelocity(moveX, moveZ, player.yaw, 1, _targetVelOut);
    hv.set(_targetVelOut.x, 0, _targetVelOut.z);
  }
  player.slideDir.copy(hv.normalize());
  playSound(CORE.slideStartSound());
  spawnSlideDust(player.pos, 'start', Math.hypot(player.vel.x, player.vel.z));
}
