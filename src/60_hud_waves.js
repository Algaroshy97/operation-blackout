// ============ HUD & WAVES ============
'use strict';
// ---- HUD refs ----
const hud = {
  healthBar: $id('health-bar'), healthNum: $id('health-num'), armorBar: $id('armor-bar'),
  ammoMag: $id('ammo-mag'), ammoRes: $id('ammo-res'), weaponName: $id('weapon-name'),
  reloadHint: $id('reload-hint'), scoreVal: $id('score-val'),
  waveNum: $id('wave-num'), enemiesLeft: $id('enemies-left'),
  waveBig: $id('wb-big'), waveSub: $id('wb-sub'), waveBanner: $id('wave-banner'),
  centerMsg: $id('center-msg'), killfeed: $id('killfeed'),
  dmgVig: $id('damage-vignette'), critVig: $id('critical-vignette'), flash: $id('flash-overlay'),
  hitmark: document.querySelector('#crosshair .hitmark'),
  hitDir: $id('hit-dir-container'),
  sprintInd: $id('sprint-ind'), fps: $id('fps-counter'),
  minimap: $id('minimap-canvas'), compass: $id('compass-canvas'),
  credits: $id('credit-val'),
  streaks: $id('streak-hud'),
  powerBanner: $id('power-banner'),
  grenadeCharge: $id('grenade-charge'),
  grenadeChargeTxt: $id('grenade-charge-txt'),
  grenadeChargeFill: $id('grenade-charge-fill')
};

const _grenadeChargeHudState = { visible: null, pct: -1, speed: -1 };
function updateHudGrenadeCharge(visible, pct, speed) {
  if (!hud.grenadeCharge) {
    hud.grenadeCharge = $id('grenade-charge');
    hud.grenadeChargeTxt = $id('grenade-charge-txt');
    hud.grenadeChargeFill = $id('grenade-charge-fill');
    if (!hud.grenadeCharge) return;
  }
  const vis = Boolean(visible);
  if (!CORE.grenadeChargeHudChanged(_grenadeChargeHudState, vis, pct, speed)) return;
  CORE.syncGrenadeChargeHudState(_grenadeChargeHudState, vis, pct, speed);
  if (!vis) {
    hud.grenadeCharge.style.opacity = '0';
    return;
  }
  hud.grenadeCharge.style.opacity = '1';
  if (hud.grenadeChargeFill) hud.grenadeChargeFill.style.width = _grenadeChargeHudState.pct + '%';
  if (hud.grenadeChargeTxt) hud.grenadeChargeTxt.textContent = CORE.grenadeChargeLabel(_grenadeChargeHudState.speed, _grenadeChargeHudState.pct);
}

// Change-driven: this runs every animation frame (60 Hz). A single flat diff on five
// primitives costs one comparison each and returns on the first mismatch, which is far
// cheaper than the DOM writes, class-list toggles, and touch-plate text checks that the
// full body performs. Force-flush callers (resupply, deploy, reset) pass force=true.
const _hudHealthState = { hp: -1, maxHp: -1, armor: -1, plates: -1, plateInserting: null };
let _touchPlateCache = { plateState: null, plateLabel: null };
function updateHudHealth(force) {
  const hp = Math.max(0, Math.round(player.health));
  const maxHp = typeof playerMaxHealth === 'function' ? playerMaxHealth() : CFG.player.health;
  const maxArmor = (typeof CFG !== 'undefined' && CFG.player && CFG.player.armor) ? CFG.player.armor : 50;
  const armor = Math.round(Math.max(0, player.armor / maxArmor * 100));
  const curPlates = typeof plates !== 'undefined' ? plates : 0;
  const isIns = typeof plateT !== 'undefined' && plateT > 0;
  if (!force && !CORE.healthHudChanged(_hudHealthState, hp, maxHp, armor, curPlates, isIns)) {
    updateHudMobility();
    return;
  }
  CORE.syncHealthHudState(_hudHealthState, hp, maxHp, armor, curPlates, isIns);
  const pct = Math.round(Math.max(0, hp / maxHp * 100));
  hud.healthBar.style.width = pct + '%';
  hud.healthNum.textContent = hp;
  const isLow = CORE.isHealthLow(hp, maxHp);
  const isCrit = CORE.isHealthCritical(hp, maxHp);
  hud.healthBar.classList.toggle('low', isLow);
  hud.healthNum.classList.toggle('low', isLow);
  hud.healthBar.classList.toggle('critical', isCrit);
  hud.healthNum.classList.toggle('critical', isCrit);
  if (hud.healthBar.parentElement) {
    hud.healthBar.parentElement.classList.toggle('critical', isCrit);
  }
  const critVig = hud.critVig || (hud.critVig = $id('critical-vignette'));
  if (critVig) {
    critVig.classList.toggle('active', isCrit);
  }
  const armorPct = armor;
  hud.armorBar.style.width = armorPct + '%';
  const isArmorLow = CORE.isArmorLow(player.armor, maxArmor);
  const isArmorEmpty = CORE.isArmorEmpty(player.armor);
  hud.armorBar.classList.toggle('low', isArmorLow);
  if (hud.armorBar.parentElement) {
    hud.armorBar.parentElement.classList.toggle('empty', isArmorEmpty);
  }
  const isTouch = typeof IS_TOUCH !== 'undefined' && !!IS_TOUCH;
  if (isTouch) {
    const tbtnPlate = hud.tbtnPlate || (hud.tbtnPlate = $id('tbtn-plate'));
    if (tbtnPlate) {
      const isDowned = typeof player !== 'undefined' && !!player.downed;
      const isDead = typeof player !== 'undefined' && !!player.dead;
      const plateState = CORE.touchPlateState(curPlates, player.armor, maxArmor, isIns, isDowned, isDead);
      const plateLabel = CORE.touchPlateLabel(curPlates, isIns, isDowned, isDead);
      if (CORE.touchPlateChanged(_touchPlateCache, plateState, plateLabel)) {
        CORE.syncTouchPlateState(_touchPlateCache, plateState, plateLabel);
        tbtnPlate.classList.toggle('empty', plateState === 'empty');
        tbtnPlate.classList.toggle('inserting', plateState === 'inserting');
        tbtnPlate.classList.toggle('urgent', plateState === 'urgent');
        tbtnPlate.classList.toggle('ready', plateState === 'ready');
        tbtnPlate.classList.toggle('locked', plateState === 'locked');
        if (tbtnPlate.textContent !== plateLabel) tbtnPlate.textContent = plateLabel;
      }
    }
  }
  updateHudMobility();
}

let _lastMobilityState = null;
function updateHudMobility() {
  const isTac = typeof player !== 'undefined' && player.tacT > 0;
  const isSlide = typeof player !== 'undefined' && !!player.sliding;
  const isExh = typeof player !== 'undefined' && !!player.exhausted;
  const state = CORE.sprintIndicatorState(isTac, isSlide, isExh);
  if (state === _lastMobilityState) return;
  _lastMobilityState = state;
  const el = hud.sprintInd || (hud.sprintInd = $id('sprint-ind'));
  if (!el) return;
  const label = CORE.sprintIndicatorLabel(state);
  el.textContent = label;
  el.style.opacity = label ? '1' : '0';
  el.classList.toggle('tac', state === 'tac');
  el.classList.toggle('slide', state === 'slide');
  el.classList.toggle('exhausted', state === 'exhausted');
}
// Change-driven: updateHudAmmo is called every frame from updateWeapons, and DOM writes
// cost significantly more than the primitive equality checks that skip them.
const _hudAmmoState = {
  ammo: -1, reserve: -1, reloading: null, isLow: null, isEmpty: null,
  prompt: null, weaponName: null, lethalCount: -1, tacCount: -1, isCharging: false
};
let _touchFireCache = { fireState: null, fireLabel: null };
let _touchReloadCache = { reloadState: null, reloadLabel: null };
let _touchNadeCache = { eqState: null, eqLabel: null };
let _touchTacCache = { eqState: null, eqLabel: null };
let _touchSwapCache = { swapState: null, swapLabel: null };
function updateHudAmmo(force) {
  const s = curS();
  if (!s) {
    if (_hudAmmoState.ammo !== null) {
      hud.ammoMag.textContent = '—';
      hud.ammoRes.textContent = '';
      _hudAmmoState.ammo = null;
    }
    return;
  }
  const w = curW();
  const wName = w ? w.name : '';
  const isLow = CORE.isAmmoLow(s.ammo, w ? w.mag : 30);
  const isEmpty = CORE.isAmmoEmpty(s.ammo);
  const isTouch = typeof IS_TOUCH !== 'undefined' && !!IS_TOUCH;
  const prompt = CORE.reloadPrompt(s.reloading, s.ammo, s.reserve, isTouch);
  const nadeCount = typeof grenades !== 'undefined' && grenades ? grenades.count : 0;
  const tacCount = typeof tacticalCount !== 'undefined' ? tacticalCount : 0;
  const isChg = typeof grenadeCharging !== 'undefined' && !!grenadeCharging;

  if (!force && !CORE.ammoHudChanged(_hudAmmoState, s.ammo, s.reserve, s.reloading, isLow, isEmpty, prompt, wName, nadeCount, tacCount, isChg)) {
    return;
  }
  CORE.syncAmmoHudState(_hudAmmoState, s.ammo, s.reserve, s.reloading, isLow, isEmpty, prompt, wName, nadeCount, tacCount, isChg);

  hud.ammoMag.textContent = s.ammo;
  const lname = (CORE.equipmentByKey(equippedLethal) || CORE.LETHALS[0]).name;
  let eq = nadeCount + ' ' + lname;
  if (equippedTactical) {
    eq += '  ·  ' + tacCount + ' ' + (CORE.equipmentByKey(equippedTactical) || {}).name;
  }
  hud.ammoRes.textContent = '/ ' + s.reserve + '  ·  ' + eq;
  hud.ammoMag.classList.toggle('low', isLow);
  hud.ammoMag.classList.toggle('empty', isEmpty);
  hud.weaponName.textContent = wName;
  hud.reloadHint.textContent = prompt;
  hud.reloadHint.style.opacity = prompt ? 1 : 0;
  hud.reloadHint.classList.toggle('urgent', isEmpty && !s.reloading);
  if (isTouch) {
    const isDead = typeof player !== 'undefined' && !!player.dead;
    const isAdsFire = (typeof getSetting === 'function' ? getSetting('fireMode') : (typeof SETTINGS !== 'undefined' ? SETTINGS.fireMode : 'fire')) === 'ads + fire';
    const tbtnFire = hud.tbtnFire || (hud.tbtnFire = $id('tbtn-fire'));
    if (tbtnFire) {
      const fireState = CORE.touchFireState(s.ammo, s.reserve, s.reloading, isDead);
      const fireLabel = CORE.touchFireLabel(s.ammo, s.reserve, s.reloading, isAdsFire, isDead);
      if (CORE.touchFireChanged(_touchFireCache, fireState, fireLabel)) {
        CORE.syncTouchFireState(_touchFireCache, fireState, fireLabel);
        tbtnFire.classList.toggle('empty', fireState === 'empty');
        tbtnFire.classList.toggle('dry', fireState === 'dry');
        tbtnFire.classList.toggle('reloading', fireState === 'reloading');
        tbtnFire.classList.toggle('locked', fireState === 'locked');
        if (tbtnFire.textContent !== fireLabel) tbtnFire.textContent = fireLabel;
      }
    }
    const tbtnReload = hud.tbtnReload || (hud.tbtnReload = $id('tbtn-reload'));
    if (tbtnReload) {
      const reloadState = CORE.touchReloadState(s.ammo, s.reserve, s.reloading, isDead);
      const reloadLabel = CORE.touchReloadLabel(s.ammo, s.reserve, s.reloading, isDead);
      if (CORE.touchReloadChanged(_touchReloadCache, reloadState, reloadLabel)) {
        CORE.syncTouchReloadState(_touchReloadCache, reloadState, reloadLabel);
        tbtnReload.classList.toggle('urgent', reloadState === 'urgent');
        tbtnReload.classList.toggle('reloading', reloadState === 'reloading');
        tbtnReload.classList.toggle('empty', reloadState === 'empty');
        tbtnReload.classList.toggle('locked', reloadState === 'locked');
        if (tbtnReload.textContent !== reloadLabel) tbtnReload.textContent = reloadLabel;
      }
    }
    const isDowned = typeof player !== 'undefined' && !!player.downed;
    const tbtnNade = hud.tbtnNade || (hud.tbtnNade = $id('tbtn-nade'));
    if (tbtnNade) {
      const nadeState = CORE.touchEquipmentState(nadeCount, isChg, isDowned, isDead);
      const nadeLabel = CORE.touchLethalLabel(equippedLethal, nadeCount, isChg, isDowned, isDead);
      if (CORE.touchEquipmentChanged(_touchNadeCache, nadeState, nadeLabel)) {
        CORE.syncTouchEquipmentState(_touchNadeCache, nadeState, nadeLabel);
        tbtnNade.classList.toggle('empty', nadeState === 'empty');
        tbtnNade.classList.toggle('charging', nadeState === 'charging');
        tbtnNade.classList.toggle('ready', nadeState === 'ready');
        tbtnNade.classList.toggle('locked', nadeState === 'locked');
        if (tbtnNade.textContent !== nadeLabel) tbtnNade.textContent = nadeLabel;
      }
    }
    const tbtnTac = hud.tbtnTac || (hud.tbtnTac = $id('tbtn-tactical'));
    if (tbtnTac) {
      const tacState = CORE.touchEquipmentState(tacCount, false, isDowned, isDead);
      const tacLabel = CORE.touchTacticalLabel(equippedTactical, tacCount, isDowned, isDead);
      if (CORE.touchEquipmentChanged(_touchTacCache, tacState, tacLabel)) {
        CORE.syncTouchEquipmentState(_touchTacCache, tacState, tacLabel);
        tbtnTac.classList.toggle('empty', tacState === 'empty');
        tbtnTac.classList.toggle('ready', tacState === 'ready');
        tbtnTac.classList.toggle('locked', tacState === 'locked');
        if (tbtnTac.textContent !== tacLabel) tbtnTac.textContent = tacLabel;
      }
    }
    const tbtnSwap = hud.tbtnSwap || (hud.tbtnSwap = $id('tbtn-swap'));
    if (tbtnSwap && typeof weaponsOwned !== 'undefined') {
      const isSwitching = typeof gunSwitchT === 'number' && gunSwitchT < 1;
      const swapState = CORE.touchSwapState(curWeapon, weaponsOwned, isSwitching, isDowned, isDead);
      const swapLabel = CORE.touchSwapLabel(curWeapon, weaponsOwned, typeof CFG !== 'undefined' ? CFG.weapons : null, isSwitching, isDowned, isDead);
      if (CORE.touchSwapChanged(_touchSwapCache, swapState, swapLabel)) {
        CORE.syncTouchSwapState(_touchSwapCache, swapState, swapLabel);
        tbtnSwap.classList.toggle('empty', swapState === 'empty');
        tbtnSwap.classList.toggle('ready', swapState === 'ready');
        tbtnSwap.classList.toggle('switching', swapState === 'switching');
        tbtnSwap.classList.toggle('locked', swapState === 'locked');
        if (tbtnSwap.textContent !== swapLabel) tbtnSwap.textContent = swapLabel;
      }
    }
  }
}

// Feedback tiers: leverages CORE.hitmarkerParams to provide distinct visual feedback
// for regular impacts, surface penetration, shield deflection, and fatal kill confirmation.
function showHitmarker(isHead, tier) {
  const p = CORE.hitmarkerParams(isHead, tier);
  hud.hitmark.style.opacity = 1;
  hud.hitmark.style.transform = 'rotate(45deg) scale(' + p.scale + ')';
  hud.hitmark.classList.toggle('kill', p.tier === 'kill');
  const marks = hud.hitmark.children;
  for (let i = 0; i < marks.length; i++) marks[i].style.background = p.color;
  clearTimeout(hud.hitmark._t);
  hud.hitmark._t = setTimeout(function () {
    hud.hitmark.style.opacity = 0;
    hud.hitmark.classList.remove('kill');
  }, p.duration);
  if (p.tier !== 'kill') {
    const snd = CORE.hitmarkerSound(p.tier, isHead);
    if (snd) playSound(snd);
  }
}

function showDamageFx(dirDeg, amount, healthDmg, absorbedDmg) {
  const isArmorOnly = (healthDmg !== undefined && healthDmg <= 0 && absorbedDmg > 0);
  const alpha = CORE.damageVignetteAlpha(amount);
  // Opacity + colour variant only: the gradient is static so the browser composites
  // the layer instead of repainting the viewport on every hit.
  const overlay = CORE.damageVignetteOverlay(alpha, isArmorOnly);
  hud.dmgVig.classList.toggle('armor', overlay.variant === 'armor');
  hud.dmgVig.style.opacity = overlay.opacity.toFixed(3);
  clearTimeout(hud.dmgVig._t);
  hud.dmgVig._t = setTimeout(function () {
    hud.dmgVig.style.opacity = '0';
  }, 220);
  // directional indicator: dirDeg = world bearing of attacker relative to player facing
  if (dirDeg !== undefined) {
    const screenDeg = CORE.screenHitAngle(dirDeg, player.yaw);
    showHitArc(screenDeg, isArmorOnly);
  }
  if (CORE.shouldPlayFleshHurt(healthDmg)) playSound('hurt');
}

// ---- Pooled hit-direction arcs ----
// Every hit taken used to create a <div> plus two setTimeouts. Under sustained
// fire that took the document from ~150 to ~630 elements with hundreds of pending
// timers. Fixed pool, recycled by age, no timers.
const HIT_ARC_POOL = 8, HIT_ARC_LIFE = CORE.HIT_ARC_LIFE;
const hitArcs = [];
(function buildHitArcs() {
  for (let i = 0; i < HIT_ARC_POOL; i++) {
    const el = document.createElement('div');
    el.className = 'hit-dir';
    el.innerHTML = '<div class="arc"></div>';
    el.style.opacity = '0';
    hud.hitDir.appendChild(el);
    hitArcs.push({ el: el, t: -99 });
  }
})();
let hitArcNext = 0;
let _activeHitArcCount = 0;
function showHitArc(screenDeg, isArmor, isMiss) {
  const a = hitArcs[hitArcNext];
  hitArcNext = (hitArcNext + 1) % HIT_ARC_POOL;
  if (a.t < 0) _activeHitArcCount++;
  a.el.style.transform = 'rotate(' + screenDeg + 'deg)';
  a.el.classList.toggle('armor', !!isArmor);
  a.el.classList.toggle('miss', !!isMiss);
  a.el.style.opacity = '0.9';
  a.lastOp = 0.9;
  a.t = gameT;
}
function updateHitArcs() {
  if (typeof CORE !== 'undefined' && typeof CORE.hasActiveHitArcs === 'function') {
    if (!CORE.hasActiveHitArcs(_activeHitArcCount)) return;
  } else if (_activeHitArcCount <= 0) return;
  for (let i = 0; i < hitArcs.length; i++) {
    const a = hitArcs[i];
    if (a.t < 0) continue;
    const age = gameT - a.t;
    const op = CORE.hitArcOpacity(age, HIT_ARC_LIFE, 0.6, 0.9);
    if (op <= 0) {
      if (a.el.style.opacity !== '0') a.el.style.opacity = '0';
      a.el.classList.remove('armor', 'miss');
      a.t = -99;
      a.lastOp = 0;
      if (_activeHitArcCount > 0) _activeHitArcCount--;
    } else {
      if (CORE.hitArcOpacityChanged(a.lastOp, op)) {
        a.el.style.opacity = op.toFixed(3);
        CORE.syncHitArcOpacity(a, op);
      }
    }
  }
}

// ---- Suppression ----
// Near misses (40_enemies.js) that had a clear line to the player: a grey arc
// toward the shooter and a suppression level that darkens (and, with post-FX,
// blurs) the screen edges. The whiz itself is bulletWhizSound, already played.
let suppression = 0, lastNearMissT = -99;
const suppressVig = $id('suppress-vignette');
function noteNearMiss(dirDeg) {
  suppression = CORE.suppressionAdd(suppression);
  lastNearMissT = gameT;
  showHitArc(CORE.screenHitAngle(dirDeg, player.yaw), false, true);
}
function updateSuppression(dt) {
  if (player.dead) suppression = 0;
  suppression = CORE.suppressionDecay(suppression, dt, gameT - lastNearMissT);
  const op = (suppression * 0.85).toFixed(3);
  if (suppressVig._op !== op) { suppressVig.style.opacity = op; suppressVig._op = op; }
}

// ---- Live-grenade warnings ----
// A pooled marker per nearby live grenade, on the same ring as the hit arcs: an
// arrow pointing at it and an upright icon that turns red and blinks once the fuse
// or the distance makes it urgent. Rules live in CORE.grenadeWarnUrgency.
const GREN_WARN_POOL = 4;
const grenWarns = [];
(function buildGrenWarns() {
  const icon = '<svg viewBox="0 0 20 20"><rect x="8" y="1.5" width="5" height="3" rx="0.6" fill="#ffb020"/>' +
    '<path d="M13 3h3.2v1.6H13z" fill="#ffb020"/><ellipse cx="10" cy="12" rx="5.6" ry="6.4" fill="#ffb020"/>' +
    '<path d="M5 10.5h10M5 13.5h10" stroke="#3a2008" stroke-width="1"/></svg>';
  for (let i = 0; i < GREN_WARN_POOL; i++) {
    const el = document.createElement('div');
    el.className = 'gren-warn';
    el.innerHTML = '<div class="gw"><div class="gw-arrow"></div><div class="gw-icon">' + icon + '</div></div>';
    hud.hitDir.appendChild(el);
    grenWarns.push({ el: el, icon: el.querySelector('.gw-icon'), on: false });
  }
})();
function updateGrenadeWarnings() {
  let n = 0;
  if (!player.dead) {
    for (let i = 0; i < liveGrenades.length && n < GREN_WARN_POOL; i++) {
      const g = liveGrenades[i];
      const def = g.def || CORE.LETHALS[0];
      const p = g.m.position;
      const ownInFlight = !g.fromEnemy && !g.atRest && !g.stuck;
      const u = CORE.grenadeWarnUrgency(player.pos.distanceTo(p), CFG.grenade.radius,
        g.fuse, def.fuse, def.mode, ownInFlight);
      if (u <= 0) continue;
      const w = grenWarns[n++];
      const deg = CORE.screenHitAngle(CORE.worldBearing(player.pos.x, player.pos.z, p.x, p.z), player.yaw);
      w.el.style.transform = 'rotate(' + deg.toFixed(1) + 'deg)';
      w.icon.style.transform = 'rotate(' + (-deg).toFixed(1) + 'deg) scale(' + (0.85 + 0.3 * u).toFixed(3) + ')';
      w.el.style.opacity = (0.55 + 0.45 * u).toFixed(3);
      w.el.classList.toggle('hot', u > 0.6);
      w.on = true;
    }
  }
  for (let i = n; i < GREN_WARN_POOL; i++) {
    const w = grenWarns[i];
    if (!w.on) continue;
    w.el.style.opacity = '0';
    w.el.classList.remove('hot');
    w.on = false;
  }
}

function addScore(pts, label) {
  score += pts;
  hud.scoreVal.textContent = score;
  if (label) pushKillfeed(label + ' <span class="xp">+' + pts + '</span>');
}

// ---- Credits ----------------------------------------------------------------
// Score only ever went up, and nothing in the game ever read it back, so a
// 30-minute run had no shape. Credits are earned in parallel and are SPENT. Score
// stays the leaderboard number so career bests remain comparable across versions.
let credits = 0;
function addCredits(n) {
  credits += Math.round(n * (powerActive('double') ? 2 : 1));
  if (hud.credits) hud.credits.textContent = credits;
}
function spendCredits(n) {
  if (credits < n) return false;
  credits -= n;
  if (hud.credits) hud.credits.textContent = credits;
  return true;
}

// ---- Power-ups --------------------------------------------------------------
// Timers run on gameT, which does not advance while paused, so a DOUBLE POINTS
// window cannot be burned by opening the pause menu.
const powerUntil = { double: -99, instakill: -99 };
function powerActive(key) { return gameT < powerUntil[key]; }
function activatePowerUp(def) {
  if (def.dur > 0) powerUntil[def.key] = gameT + def.dur;
  if (def.key === 'maxammo') {
    for (let i = 0; i < wState.length; i++) {
      if (!wState[i] || weaponsOwned[i] < 0) continue;
      const cw = wState[i].eff || CFG.weapons[weaponsOwned[i]];
      wState[i].ammo = cw.mag;
      wState[i].reserve = cw.reserveMax;
    }
    grenades.count = Math.max(grenades.count, CFG.grenade.count);
    updateHudAmmo();
  } else if (def.key === 'nuke') {
    // Everything currently alive, credited as kills so the wave still completes
    // through the normal path rather than being force-cleared.
    for (let i = enemies.length - 1; i >= 0; i--) {
      if (!enemies[i].dead) killEnemy(enemies[i], false);
    }
  }
  showPowerBanner(def.label);
  playSound(CORE.powerupSound(def.key));
}
function showPowerBanner(txt) {
  if (!hud.powerBanner) return;
  hud.powerBanner.textContent = txt;
  hud.powerBanner.style.opacity = '1';
  clearTimeout(hud.powerBanner._t);
  hud.powerBanner._t = setTimeout(function () {
    if (hud.powerBanner) hud.powerBanner.style.opacity = '0';
  }, 1800);
}

// ---- Bounded killfeed ----
// One <div> + one setTimeout per kill was unbounded under a multi-kill streak.
// Cap the list and drop the oldest instead; the CSS animation still fades it out.
const KILLFEED_MAX = 5;
function pushKillfeed(html) {
  const li = document.createElement('div');
  li.className = 'killfeed-item';
  li.innerHTML = html;
  hud.killfeed.appendChild(li);
  while (hud.killfeed.childElementCount > KILLFEED_MAX) hud.killfeed.removeChild(hud.killfeed.firstElementChild);
  setTimeout(function () { if (li.parentNode) li.remove(); }, 4200);
}
// ---- Multi-kill streak bonus (wires the previously dead CFG.score.multikill) ----
// A kill within MK_WINDOW of the previous one extends a streak. 2+ kills in a
// row award an escalating bonus (x2, x3, ... capped at x5); the window resets
// after the cap or on a >4 s gap. resetGame() clears the streak state.
// Minimap colours, one per archetype, so a glance tells you what is coming.
const MM_KIND_COLOR = { 0: '#ff4030', 1: '#ff6050', 2: '#ff8830', 3: '#6fa8ff', 4: '#8fd66a', 5: '#ffd24a', 6: '#e0503a' };
// seconds between kills to keep the streak alive
const MK_WINDOW = CORE.MK_WINDOW || 4;
let killStreak = 0, lastKillT = -99;
function registerKillT() {
  killStreak = CORE.advanceKillStreak(killStreak, lastKillT, gameT, MK_WINDOW);
  lastKillT = gameT;
  const label = CORE.multikillLabel(killStreak);
  if (label) {
    addScore(CORE.multikillBonus(CFG.score.multikill, killStreak), label + ' x' + killStreak);
    const s = CORE.multikillSound(killStreak);
    if (s) playSound(s);
  }
}

// ---- Wave system ----
let waveNum = 0, score = 0, kills = 0, headshots = 0;
let shotsFired = 0, shotsHit = 0;
let waveQueue = 0, spawnTimer = 0, waveActive = false, gameEnded = false, gameT = 0;
let betweenWaveT = 0;
// global throttle for positional enemy footsteps
let nextEstepT = 0;
// Bumped by resetGame(). Anything scheduled with setTimeout captures the value at
// schedule time and drops itself if the run has changed since.
let runId = 0;
// The saved deploy choice is fixed for the run (or restored by a checkpoint).
let runDifficulty = (typeof getSetting === 'function' && getSetting('difficulty')) || 'regular';
let endlessMode = false;
function diff() { return CORE.difficulty(runDifficulty); }
// Behaviour unlocks replace the accuracy ramp that capped out at wave 8.
let waveBehaviours = {};
// The wave-15 boss was dropped in favour of spreading variety across the curve.
// This is that decision carried through: every fifth wave is an announced modifier.
let waveSpecial = null;
// Task 12.4, held back until special waves proved the mechanism. A held zone on some
// waves, borrowed from Hardpoint: it works here for the same reason it works there —
// it pulls the player off whatever corner they have decided is safe.
let objective = null;
let objectivesCompleted = 0;
// Districts the player has paid to open. Per-run, like credits.
let openDistricts = [];

function getWaveNum() { return waveNum; }

function captureObjectiveState() {
  if (!objective || typeof objective !== 'object') return null;
  const done = !!objective.done;
  const failed = !!objective.failed;
  const out = {
    type: objective.type,
    done,
    failed
  };
  if (typeof objective.rewarded === 'boolean') out.rewarded = objective.rewarded;
  if (typeof objective.x === 'number') out.x = objective.x;
  if (typeof objective.z === 'number') out.z = objective.z;

  if (objective.type === 'defend') {
    if (objective.target && typeof objective.target.health === 'number') {
      out.hp = objective.target.health;
      out.maxHealth = objective.target.maxHealth || CORE.DEFEND_MAX_HP;
    } else if (typeof objective.hp === 'number') {
      out.hp = objective.hp;
      out.maxHealth = objective.maxHealth || CORE.DEFEND_MAX_HP;
    }
  } else if (objective.type === 'retrieve') {
    if (objective.intel) {
      out.intel = {
        x: objective.intel.x,
        z: objective.intel.z,
        pickedUp: !!objective.intel.pickedUp
      };
    }
    if (objective.dropoff) {
      out.dropoff = {
        x: objective.dropoff.x,
        z: objective.dropoff.z
      };
    }
  } else if (objective.type === 'demolition') {
    if (Array.isArray(objective.sites)) {
      out.sites = objective.sites.map(s => ({
        x: s.x,
        z: s.z,
        planted: !!s.planted,
        t: typeof s.t === 'number' ? s.t : 0
      }));
    }
  } else if (objective.type === 'hold') {
    if (typeof objective.t === 'number') out.t = objective.t;
  }
  return out;
}

// Snapshot of everything a resumed run needs. Only ever called between waves.
function captureRunState() {
  const weapons = [];
  for (let i = 0; i < weaponsOwned.length; i++) {
    const gi = weaponsOwned[i];
    if (gi < 0 || !wState[i]) { weapons.push(null); continue; }
    weapons.push({ gi: gi, ammo: wState[i].ammo, reserve: wState[i].reserve,
      up: wState[i].up ? Object.assign({}, wState[i].up) : null });
  }
  return {
    wave: waveNum, score: score, kills: kills, headshots: headshots,
    shotsFired: shotsFired, shotsHit: shotsHit,
    health: player.health, armor: player.armor, grenades: grenades.count,
    credits: credits, perks: perks.slice(), plates: plates,
    difficulty: runDifficulty, endless: endlessMode, weapons: weapons,
    runPhase: typeof runPhase !== 'undefined' ? runPhase : (endlessMode ? 'endless' : 'active'),
    settlementSnapshot: typeof settlementSnapshot !== 'undefined' ? settlementSnapshot : null,
    modeCombat: typeof captureModeStats === 'function' ? captureModeStats() : null,
    streakKills: streakKills,
    runStreaksEarned: runStreaksEarned,
    openDistricts: openDistricts,
    mapId: (typeof activeMapId !== 'undefined') ? activeMapId : ((typeof getActiveMap === 'function') ? getActiveMap().id : 'urban'),
    weather: typeof activeWeather !== 'undefined' ? activeWeather : 'clear',
    spawnProtectionT: 0,
    objectivesCompleted: objectivesCompleted,
    objectiveState: captureObjectiveState(),
    equipment: { lethal: equippedLethal, tactical: equippedTactical,
      tacticalCount: tacticalCount, fieldCharge: fieldCharge, streakBank: streakBank }
  };
}

function startWave(n) {
  waveNum = n;
  waveBehaviours = CORE.behavioursAtWave(n);
  waveSpecial = CORE.specialWaveAt(n);
  applySpecialLighting(waveSpecial);
  if (typeof CORE !== 'undefined' && typeof CORE.isExtractionWave === 'function' && CORE.isExtractionWave(n, endlessMode)) {
    startExtraction();
  } else {
    startObjective(n);
  }
  waveQueue = CORE.waveQueueSize(n, CFG.wave.baseCount, CFG.wave.growth,
    CFG.wave.victoryWave, diff().count, waveSpecial);
  if (waveSpecial) {
    setTimeout(function () {
      showCenterMsg(waveSpecial.name);
      pushKillfeed('<span class="xp">' + waveSpecial.name + '</span> — ' + waveSpecial.blurb);
    }, 700);
  }
  // Announce what changed, so escalation is legible instead of just "more of them".
  CORE.newBehavioursAtWave(n).forEach(function (b) {
    setTimeout(function () { showCenterMsg(b.label.toUpperCase()); }, 1400);
  });
  CORE.newEnemyKindsAtWave(n).forEach(function (e) {
    setTimeout(function () { showCenterMsg('NEW HOSTILE: ' + e.name.toUpperCase()); }, 2600);
  });
  spawnTimer = 0.5;
  waveActive = true;
  hud.waveNum.textContent = n;
  showWaveBanner(n);
  playSound('wave');
}

// Blackout drops the scene lights instead of adding an enemy type: the wave is
// harder because the player cannot see, not because there is more of it. Saved and
// restored rather than recomputed, so a retune of the lighting never desynchronises
// from this.
let _lightBackup = null;
let _fogBackup = null;
function applySpecialLighting(special) {
  const dark = !!(special && special.dark);
  if (dark && !_lightBackup) {
    // Only `sun` is a named binding; the hemisphere and ambient lights were added
    // anonymously, so collect every light in the scene rather than naming them and
    // leaving a future third light silently un-dimmed.
    _lightBackup = [];
    scene.traverse(function (o) {
      if (o.isLight) { _lightBackup.push({ l: o, i: o.intensity }); o.intensity *= 0.10; }
    });
    if (scene.fog) { _fogBackup = scene.fog.far; scene.fog.far = 42; }
  } else if (!dark && _lightBackup) {
    for (let i = 0; i < _lightBackup.length; i++) {
      _lightBackup[i].l.intensity = _lightBackup[i].i;
    }
    _lightBackup = null;
    if (scene.fog && _fogBackup !== null) { scene.fog.far = _fogBackup; _fogBackup = null; }
  }
}

// ---- Objective zone & wave objectives ---------------------------------------
const objRingGeo = new THREE.RingGeometry(CORE.OBJECTIVE_RADIUS - 0.25, CORE.OBJECTIVE_RADIUS, 48);
const objRingMat = new THREE.MeshBasicMaterial({ color: 0x4fd08a, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
const objPillarGeo = new THREE.BoxGeometry(0.5, 4, 0.5);
const objPillarMat = new THREE.MeshBasicMaterial({ color: 0x4fd08a, transparent: true, opacity: 0.3 });
const objDefendGeo = new THREE.BoxGeometry(1.2, 1.8, 1.2);
const objDefendMat = new THREE.MeshBasicMaterial({ color: 0x38b6ff, transparent: true, opacity: 0.8 });
const objIntelGeo = new THREE.BoxGeometry(0.6, 0.4, 0.4);
const objIntelMat = new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.9 });
const objMortarGeo = new THREE.CylinderGeometry(0.5, 0.7, 1.0, 12);
const objMortarMat = new THREE.MeshBasicMaterial({ color: 0xff5f4a, transparent: true, opacity: 0.8 });

let objRing = null, objPillar = null;
let objMeshes = [];

function clearObjectiveVisuals() {
  if (objRing) { scene.remove(objRing); objRing = null; }
  if (objPillar) { scene.remove(objPillar); objPillar = null; }
  for (let i = 0; i < objMeshes.length; i++) {
    if (objMeshes[i]) scene.remove(objMeshes[i]);
  }
  objMeshes.length = 0;
  if (_objHudState.visible) resetObjectiveHudCache();
}

function clearObjective() {
  objective = null;
  clearObjectiveVisuals();
}

var extraction = null;

function clearExtractionVisuals() {
  if (!extraction) return;
  if (extraction.helicopter && typeof scene !== 'undefined' && scene && scene.remove) {
    scene.remove(extraction.helicopter);
  }
  if (extraction.smokeMarker && typeof scene !== 'undefined' && scene && scene.remove) {
    scene.remove(extraction.smokeMarker);
  }
  if (extraction.lzRing && typeof scene !== 'undefined' && scene && scene.remove) {
    scene.remove(extraction.lzRing);
  }
  for (const resource of extraction.ownedResources) resource.dispose();
  extraction = null;
}

function startExtraction(forcedSpot) {
  clearObjective();
  clearExtractionVisuals();
  // Open approach west of the central building on both supported maps.
  const spot = forcedSpot || { x: -15, z: -1 };

  const heliGroup = new THREE.Group();
  const heliMat = (typeof MAT !== 'undefined' && MAT && MAT.metal) ? MAT.metal : new THREE.MeshBasicMaterial({ color: 0x2e353b });
  const rotorMat = new THREE.MeshBasicMaterial({ color: 0x111111 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.8, 5.0), heliMat);
  body.position.y = 1.0;
  heliGroup.add(body);

  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 4.0), heliMat);
  boom.position.set(0, 1.3, -4.0);
  heliGroup.add(boom);

  const tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.2, 0.2), rotorMat);
  tailRotor.position.set(0.35, 1.6, -5.8);
  heliGroup.add(tailRotor);

  const mainRotor = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.08, 0.4), rotorMat);
  mainRotor.position.set(0, 2.1, 0);
  heliGroup.add(mainRotor);

  const skid1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 4.4), rotorMat);
  skid1.position.set(-1.1, 0.06, 0);
  const skid2 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 4.4), rotorMat);
  skid2.position.set(1.1, 0.06, 0);
  heliGroup.add(skid1);
  heliGroup.add(skid2);

  heliGroup.position.set(spot.x, 35, spot.z);
  heliGroup.userData = { mainRotor: mainRotor, tailRotor: tailRotor };
  if (typeof scene !== 'undefined' && scene && scene.add) scene.add(heliGroup);

  const lzRingGeo = new THREE.RingGeometry(CORE.EXTRACTION_LZ_RADIUS - 0.25, CORE.EXTRACTION_LZ_RADIUS, 48);
  const lzRingMat = new THREE.MeshBasicMaterial({ color: 0x38e078, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
  const lzRing = new THREE.Mesh(lzRingGeo, lzRingMat);
  lzRing.rotation.x = -Math.PI / 2;
  lzRing.position.set(spot.x, 0.05, spot.z);
  if (typeof scene !== 'undefined' && scene && scene.add) scene.add(lzRing);

  const markerGeo = new THREE.CylinderGeometry(0.15, 0.18, 0.45, 12);
  const markerMat = new THREE.MeshBasicMaterial({ color: 0x38e078 });
  const smokeMarker = new THREE.Mesh(markerGeo, markerMat);
  smokeMarker.position.set(spot.x, 0.22, spot.z);
  if (typeof scene !== 'undefined' && scene && scene.add) scene.add(smokeMarker);

  extraction = {
    active: true,
    phase: 'surge',
    surgeTimer: CORE.EXTRACTION_SURGE_TIME,
    lz: spot,
    helicopter: heliGroup,
    lzRing: lzRing,
    smokeMarker: smokeMarker,
    cinematicTimer: 0,
    ownedResources: [body.geometry, boom.geometry, tailRotor.geometry, mainRotor.geometry,
      skid1.geometry, skid2.geometry, rotorMat, lzRingGeo, lzRingMat, markerGeo, markerMat]
  };
  if (heliMat !== (typeof MAT !== 'undefined' && MAT && MAT.metal)) extraction.ownedResources.push(heliMat);

  setTimeout(function () {
    if (typeof showCenterMsg === 'function') showCenterMsg('EXTRACTION PROTOCOL ACTIVATED');
    if (typeof pushKillfeed === 'function') pushKillfeed('<span class="xp">EXTRACTION PROTOCOL</span> — SURVIVE 90S FOR HELICOPTER EVAC');
  }, 500);
}

function completeObjective(label) {
  if (!objective || objective.done || objective.rewarded) return;
  objective.done = true;
  objective.rewarded = true;
  objectivesCompleted++;
  addCredits(CORE.OBJECTIVE_CREDITS);
  addScore(CORE.OBJECTIVE_CREDITS, label || 'Objective complete');
  if (typeof awardFreeStreak === 'function') awardFreeStreak();
  showCenterMsg((label ? label.toUpperCase() : 'OBJECTIVE') + ' COMPLETE');
  playSound(CORE.objectiveCompleteSound());
  clearObjectiveVisuals();
}

function onObjectiveTargetDestroyed(target, attacker) {
  if (!objective || objective.done || objective.failed) return;
  objective.failed = true;
  objective.done = true;
  showCenterMsg('GENERATOR DESTROYED — OBJECTIVE FAILED');
  playSound('death');
  clearObjectiveVisuals();
}

function startObjective(n, forcedType) {
  clearObjective();
  if (forcedType === 'extraction') {
    startExtraction();
    return;
  }
  const type = forcedType || ((typeof CORE !== 'undefined' && typeof CORE.objectiveTypeAtWave === 'function')
    ? CORE.objectiveTypeAtWave(n)
    : (CORE.objectiveWaveAt(n) ? 'hold' : null));
  if (!type) return;

  const ring = openSpawnPoints();
  const idx = CORE.pickObjectiveSpot(ring, player.pos.x, player.pos.z);
  if (idx < 0) return;
  const spot = ring[idx];

  if (type === 'defend') {
    const target = {
      pos: new THREE.Vector3(spot[0], 0.9, spot[1]),
      health: CORE.DEFEND_MAX_HP,
      maxHealth: CORE.DEFEND_MAX_HP,
      team: 'friendly',
      dead: false,
      isObjectiveTarget: true,
      kind: 'generator'
    };
    objective = {
      type: 'defend',
      target: target,
      x: spot[0],
      z: spot[1],
      done: false,
      failed: false
    };
    const mesh = new THREE.Mesh(objDefendGeo, objDefendMat);
    mesh.position.set(spot[0], 0.9, spot[1]);
    scene.add(mesh);
    objMeshes.push(mesh);
    setTimeout(function () { showCenterMsg('DEFEND THE GENERATOR'); }, 1900);
  } else if (type === 'retrieve') {
    const dropSpot = (typeof activeMap !== 'undefined' && activeMap && activeMap.playerSpawn)
      ? activeMap.playerSpawn
      : { x: 0, z: 0 };
    const dropX = Array.isArray(dropSpot) ? dropSpot[0] : (dropSpot.x || 0);
    const dropZ = Array.isArray(dropSpot)
      ? (dropSpot.length >= 3 ? dropSpot[2] : dropSpot[1])
      : (dropSpot.z || 0);
    objective = {
      type: 'retrieve',
      intel: { x: spot[0], z: spot[1], pickedUp: false },
      dropoff: { x: dropX, z: dropZ },
      x: spot[0],
      z: spot[1],
      done: false,
      failed: false
    };
    const mesh = new THREE.Mesh(objIntelGeo, objIntelMat);
    mesh.position.set(spot[0], 0.3, spot[1]);
    scene.add(mesh);
    objMeshes.push(mesh);
    setTimeout(function () { showCenterMsg('RECOVER THE INTEL'); }, 1900);
  } else if (type === 'demolition') {
    const spot2Idx = (idx + Math.floor(ring.length / 2)) % ring.length;
    const spot2 = ring[spot2Idx];
    objective = {
      type: 'demolition',
      sites: [
        { x: spot[0], z: spot[1], planted: false, t: 0 },
        { x: spot2[0], z: spot2[1], planted: false, t: 0 }
      ],
      x: spot[0],
      z: spot[1],
      done: false,
      failed: false
    };
    const m1 = new THREE.Mesh(objMortarGeo, objMortarMat);
    m1.position.set(spot[0], 0.5, spot[1]);
    scene.add(m1);
    objMeshes.push(m1);
    const m2 = new THREE.Mesh(objMortarGeo, objMortarMat);
    m2.position.set(spot2[0], 0.5, spot2[1]);
    scene.add(m2);
    objMeshes.push(m2);
    setTimeout(function () { showCenterMsg('DESTROY ENEMY MORTARS'); }, 1900);
  } else {
    objective = { type: 'hold', x: spot[0], z: spot[1], t: 0, done: false, failed: false };
    objRing = new THREE.Mesh(objRingGeo, objRingMat);
    objRing.rotation.x = -Math.PI / 2;
    objRing.position.set(spot[0], 0.05, spot[1]);
    scene.add(objRing);
    objPillar = new THREE.Mesh(objPillarGeo, objPillarMat);
    objPillar.position.set(spot[0], 2, spot[1]);
    scene.add(objPillar);
    setTimeout(function () { showCenterMsg('HOLD THE ZONE (60S)'); }, 1900);
  }
}

function restoreObjective(state) {
  clearObjective();
  if (!state || typeof state !== 'object' || !state.type) return;
  const done = !!state.done;
  const failed = !!state.failed;
  const rewarded = typeof state.rewarded === 'boolean' ? state.rewarded : (done && !failed);

  if (done || failed) {
    objective = {
      type: state.type,
      done: done,
      failed: failed,
      rewarded: rewarded
    };
    if (typeof state.x === 'number') objective.x = state.x;
    if (typeof state.z === 'number') objective.z = state.z;
    return;
  }

  const type = state.type;
  const ring = openSpawnPoints();
  const fallbackIdx = (ring && ring.length > 0) ? CORE.pickObjectiveSpot(ring, player.pos.x, player.pos.z) : -1;
  const fallbackSpot = (fallbackIdx >= 0 && ring[fallbackIdx]) ? ring[fallbackIdx] : ((ring && ring[0]) || [0, 0]);

  if (type === 'defend') {
    const spotX = typeof state.x === 'number' ? state.x : fallbackSpot[0];
    const spotZ = typeof state.z === 'number' ? state.z : fallbackSpot[1];
    const maxHp = (typeof state.maxHealth === 'number') ? state.maxHealth : CORE.DEFEND_MAX_HP;
    const hp = (typeof state.hp === 'number') ? Math.max(0, Math.min(maxHp, state.hp)) : maxHp;
    const dead = hp <= 0;
    const target = {
      pos: new THREE.Vector3(spotX, 0.9, spotZ),
      health: hp,
      maxHealth: maxHp,
      team: 'friendly',
      dead: dead,
      isObjectiveTarget: true,
      kind: 'generator'
    };
    objective = {
      type: 'defend',
      target: target,
      x: spotX,
      z: spotZ,
      done: dead,
      failed: dead,
      rewarded: false
    };
    if (!dead) {
      const mesh = new THREE.Mesh(objDefendGeo, objDefendMat);
      mesh.position.set(spotX, 0.9, spotZ);
      scene.add(mesh);
      objMeshes.push(mesh);
    }
  } else if (type === 'retrieve') {
    const intelX = (state.intel && typeof state.intel.x === 'number') ? state.intel.x : (typeof state.x === 'number' ? state.x : fallbackSpot[0]);
    const intelZ = (state.intel && typeof state.intel.z === 'number') ? state.intel.z : (typeof state.z === 'number' ? state.z : fallbackSpot[1]);
    const pickedUp = !!(state.intel ? state.intel.pickedUp : state.pickedUp);
    const dropSpot = (typeof activeMap !== 'undefined' && activeMap && activeMap.playerSpawn)
      ? activeMap.playerSpawn
      : { x: 0, z: 0 };
    const defaultDropX = Array.isArray(dropSpot) ? dropSpot[0] : (dropSpot.x || 0);
    const defaultDropZ = Array.isArray(dropSpot)
      ? (dropSpot.length >= 3 ? dropSpot[2] : dropSpot[1])
      : (dropSpot.z || 0);
    const dropX = (state.dropoff && typeof state.dropoff.x === 'number') ? state.dropoff.x : defaultDropX;
    const dropZ = (state.dropoff && typeof state.dropoff.z === 'number') ? state.dropoff.z : defaultDropZ;

    objective = {
      type: 'retrieve',
      intel: { x: intelX, z: intelZ, pickedUp: pickedUp },
      dropoff: { x: dropX, z: dropZ },
      x: intelX,
      z: intelZ,
      done: false,
      failed: false,
      rewarded: false
    };
    if (!pickedUp) {
      const mesh = new THREE.Mesh(objIntelGeo, objIntelMat);
      mesh.position.set(intelX, 0.3, intelZ);
      scene.add(mesh);
      objMeshes.push(mesh);
    }
  } else if (type === 'demolition') {
    let sites = null;
    if (Array.isArray(state.sites) && state.sites.length >= 2) {
      sites = state.sites.slice(0, 2).map(s => ({
        x: typeof s.x === 'number' ? s.x : 0,
        z: typeof s.z === 'number' ? s.z : 0,
        planted: !!s.planted,
        t: typeof s.t === 'number' ? s.t : 0
      }));
    } else {
      const spot2Idx = (ring && ring.length > 1) ? Math.floor(ring.length / 2) : 0;
      const spot2 = (ring && ring[spot2Idx]) || fallbackSpot;
      sites = [
        { x: fallbackSpot[0], z: fallbackSpot[1], planted: false, t: 0 },
        { x: spot2[0], z: spot2[1], planted: false, t: 0 }
      ];
    }
    objective = {
      type: 'demolition',
      sites: sites,
      x: sites[0].x,
      z: sites[0].z,
      done: false,
      failed: false,
      rewarded: false
    };
    for (let i = 0; i < sites.length; i++) {
      if (!sites[i].planted) {
        const m = new THREE.Mesh(objMortarGeo, objMortarMat);
        m.position.set(sites[i].x, 0.5, sites[i].z);
        scene.add(m);
        objMeshes.push(m);
      } else {
        objMeshes.push(null);
      }
    }
  } else {
    // 'hold'
    const holdX = typeof state.x === 'number' ? state.x : fallbackSpot[0];
    const holdZ = typeof state.z === 'number' ? state.z : fallbackSpot[1];
    const holdT = typeof state.t === 'number' ? Math.max(0, Math.min(CORE.OBJECTIVE_HOLD, state.t)) : 0;
    objective = { type: 'hold', x: holdX, z: holdZ, t: holdT, done: false, failed: false, rewarded: false };
    objRing = new THREE.Mesh(objRingGeo, objRingMat);
    objRing.rotation.x = -Math.PI / 2;
    objRing.position.set(holdX, 0.05, holdZ);
    scene.add(objRing);
    objPillar = new THREE.Mesh(objPillarGeo, objPillarMat);
    objPillar.position.set(holdX, 2, holdZ);
    scene.add(objPillar);
  }
}

const _objHudState = { visible: false, inside: false, pct: -1, ringInside: null };
let _objEl = null, _objBarEl = null, _objTxtEl = null;
function getObjEls() {
  if (!_objEl) {
    _objEl = $id('objective-hud');
    _objBarEl = $id('objective-fill');
    _objTxtEl = $id('objective-txt');
  }
  return _objEl;
}
function resetObjectiveHudCache() {
  _objHudState.visible = false;
  _objHudState.inside = false;
  _objHudState.pct = -1;
  _objHudState.ringInside = null;
  if (getObjEls()) _objEl.style.opacity = '0';
}

function updateObjective(dt) {
  if (!objective || objective.done || player.dead) {
    if (_objHudState.visible) resetObjectiveHudCache();
    return;
  }
  const type = objective.type || 'hold';
  // These markers are placed on the ground, not on upper building floors.
  const nearObjectiveFloor = Math.abs(player.pos.y - eyeHeight() - GROUND) <= 2;
  if (type === 'defend') {
    if (objective.target.dead || objective.target.health <= 0) {
      onObjectiveTargetDestroyed(objective.target);
      return;
    }
    const hpPct = CORE.defendHpPct(objective.target.health, objective.target.maxHealth);
    if (CORE.objectiveHudChanged(_objHudState, true, true, hpPct)) {
      CORE.syncObjectiveHudState(_objHudState, true, true, hpPct);
      if (getObjEls()) {
        _objEl.style.opacity = '1';
        if (_objBarEl) _objBarEl.style.width = hpPct + '%';
        if (_objTxtEl) _objTxtEl.textContent = CORE.objectiveLabel(true, hpPct, 'defend');
      }
    }
  } else if (type === 'retrieve') {
    if (!objective.intel.pickedUp) {
      const d = CORE.horizDist(player.pos.x, player.pos.z, objective.intel.x, objective.intel.z);
      if (nearObjectiveFloor && d <= CORE.RETRIEVE_PICKUP_RADIUS) {
        objective.intel.pickedUp = true;
        showCenterMsg('INTEL RECOVERED — DELIVER TO BASE');
        playSound('pickup_ammo');
        if (objMeshes.length > 0) {
          if (objMeshes[0]) scene.remove(objMeshes[0]);
          objMeshes.length = 0;
        }
      }
      if (CORE.objectiveHudChanged(_objHudState, true, false, 0)) {
        CORE.syncObjectiveHudState(_objHudState, true, false, 0);
        if (getObjEls()) {
          _objEl.style.opacity = '1';
          if (_objBarEl) _objBarEl.style.width = '0%';
          if (_objTxtEl) _objTxtEl.textContent = CORE.objectiveLabel(false, 0, 'retrieve');
        }
      }
    } else {
      const d = CORE.horizDist(player.pos.x, player.pos.z, objective.dropoff.x, objective.dropoff.z);
      if (nearObjectiveFloor && d <= CORE.RETRIEVE_DROPOFF_RADIUS) {
        completeObjective('Intel retrieved');
        return;
      }
      if (CORE.objectiveHudChanged(_objHudState, true, true, 100)) {
        CORE.syncObjectiveHudState(_objHudState, true, true, 100);
        if (getObjEls()) {
          _objEl.style.opacity = '1';
          if (_objBarEl) _objBarEl.style.width = '100%';
          if (_objTxtEl) _objTxtEl.textContent = CORE.objectiveLabel(true, 100, 'retrieve');
        }
      }
    }
  } else if (type === 'demolition') {
    let plantedCount = 0;
    let activeSitePlanting = false;
    let siteProgress = 0;
    for (let i = 0; i < objective.sites.length; i++) {
      const s = objective.sites[i];
      if (s.planted) {
        plantedCount++;
        continue;
      }
      const d = CORE.horizDist(player.pos.x, player.pos.z, s.x, s.z);
      const inside = nearObjectiveFloor && d <= CORE.DEMOLITION_RADIUS;
      s.t = CORE.demolitionProgress(s.t, dt, inside, CORE.DEMOLITION_PLANT_TIME);
      if (inside) {
        activeSitePlanting = true;
        siteProgress = Math.round((s.t / CORE.DEMOLITION_PLANT_TIME) * 100);
      }
      if (CORE.demolitionComplete(s.t, CORE.DEMOLITION_PLANT_TIME)) {
        s.planted = true;
        plantedCount++;
        showCenterMsg('CHARGE PLANTED — MORTAR DESTROYED');
        playSound('objective_complete');
        if (objMeshes[i]) {
          scene.remove(objMeshes[i]);
          objMeshes[i] = null;
        }
      }
    }
    if (objective.sites.every(function (s) { return s.planted; })) {
      completeObjective('Mortars destroyed');
      return;
    }
    const labelPct = plantedCount + '/' + objective.sites.length;
    if (CORE.objectiveHudChanged(_objHudState, true, activeSitePlanting, activeSitePlanting ? siteProgress : plantedCount)) {
      CORE.syncObjectiveHudState(_objHudState, true, activeSitePlanting, activeSitePlanting ? siteProgress : plantedCount);
      if (getObjEls()) {
        _objEl.style.opacity = '1';
        if (_objBarEl) _objBarEl.style.width = (activeSitePlanting ? siteProgress : (plantedCount / objective.sites.length * 100)) + '%';
        if (_objTxtEl) _objTxtEl.textContent = CORE.objectiveLabel(activeSitePlanting, labelPct, 'demolition');
      }
    }
  } else {
    // 'hold'
    const radSq = CORE.OBJECTIVE_RADIUS * CORE.OBJECTIVE_RADIUS;
    const inside = nearObjectiveFloor && CORE.isPlayerInObjectiveZone(player.pos.x, player.pos.z, objective.x, objective.z, radSq);
    objective.t = CORE.objectiveProgress(objective.t, dt, inside, CORE.OBJECTIVE_HOLD);
    const pct = Math.round(objective.t / CORE.OBJECTIVE_HOLD * 100);
    if (CORE.objectiveHudChanged(_objHudState, true, inside, pct)) {
      CORE.syncObjectiveHudState(_objHudState, true, inside, pct);
      if (getObjEls()) {
        _objEl.style.opacity = '1';
        if (_objBarEl) _objBarEl.style.width = pct + '%';
        if (_objTxtEl) _objTxtEl.textContent = CORE.objectiveLabel(inside, pct, 'hold');
      }
    }
    if (objRing && objRing.material && CORE.objectiveRingOpacityChanged(_objHudState.ringInside, inside)) {
      _objHudState.ringInside = inside;
      objRing.material.opacity = CORE.objectiveRingOpacity(inside);
    }
    if (CORE.objectiveComplete(objective.t, CORE.OBJECTIVE_HOLD)) {
      completeObjective('Zone held');
    }
  }
}

function settleClearedWave() {
  waveActive = false;
  betweenWaveT = 4;
  addScore(CORE.waveClearScore(CFG.score.waveClear, waveNum, CORE.WAVE_SCORE_PER_WAVE), 'Wave ' + waveNum + ' cleared');
  addCredits(CORE.creditsForWave(waveNum));
  if (objective && !objective.done && objective.type === 'defend' && !objective.failed && objective.target && !objective.target.dead) {
    completeObjective('Generator defended');
  }
  if (objective && !objective.done) {
    objective.failed = true;
    objective.done = true;
  }
  reviveFromDown();
  unlockSecondary();
  resupply();
}

function updateWaves(dt) {
  updateObjective(dt);
  if (gameEnded || player.dead) return;
  const living = aliveEnemies();

  if (typeof extraction !== 'undefined' && extraction) {
    if (extraction.phase === 'surge') {
      extraction.surgeTimer = Math.max(0, extraction.surgeTimer - dt);
      if (waveActive && living < CFG.wave.maxActive) {
        waveQueue = Math.max(waveQueue, 4);
      }
      if (typeof hud !== 'undefined' && hud && hud.enemiesLeft) {
        hud.enemiesLeft.textContent = CORE.extractionHudLabel('surge', extraction.surgeTimer);
      }
      if (extraction.surgeTimer <= 0) {
        extraction.phase = 'lz';
        if (typeof showCenterMsg === 'function') showCenterMsg('EXTRACTION HELICOPTER LANDING — REACH THE LZ!');
        if (typeof pushKillfeed === 'function') pushKillfeed('<span class="xp">EXTRACTION LZ OPEN</span> — GET TO THE HELICOPTER');
      }
    } else if (extraction.phase === 'lz') {
      if (extraction.helicopter) {
        extraction.helicopter.position.y = Math.max(1.0, extraction.helicopter.position.y - dt * 8);
        if (extraction.helicopter.userData && extraction.helicopter.userData.mainRotor) {
          extraction.helicopter.userData.mainRotor.rotation.y += dt * 30;
        }
      }
      const dist = Math.hypot(player.pos.x - extraction.lz.x, player.pos.z - extraction.lz.z);
      if (typeof hud !== 'undefined' && hud && hud.enemiesLeft) {
        hud.enemiesLeft.textContent = CORE.extractionHudLabel('lz', 0, dist);
      }
      if (typeof pfxEmit === 'function' && typeof PFX_SMOKE !== 'undefined') {
        pfxEmit(PFX_SMOKE, extraction.lz.x, 0.3, extraction.lz.z, (Math.random()-0.5)*0.5, 2.0, (Math.random()-0.5)*0.5, 1.8, 0.4, 2.8, 0x40e059, 0x1a7333, 0.7, 0.8, -0.3, PF_RISE);
      }
      if (extraction.helicopter && extraction.helicopter.position.y <= 1.0 && Math.abs(player.pos.y - eyeHeight() - GROUND) <= 2 && CORE.isPlayerInsideLz(player.pos.x, player.pos.z, extraction.lz.x, extraction.lz.z, CORE.EXTRACTION_LZ_RADIUS)) {
        extraction.phase = 'cinematic';
        extraction.cinematicTimer = 0;
        runPhase = 'cinematic';
        // Invalidate in-flight shots and scheduled airstrikes before boarding.
        runId++;
        reviveFromDown();
        player.invulnerable = true;
        player.pos.set(extraction.lz.x, GROUND + eyeHeight(), extraction.lz.z);
        player.vel.set(0, 0, 0);
        if (typeof clearInputState === 'function') clearInputState();
        if (typeof cancelGrenadeCharge === 'function') cancelGrenadeCharge();
        if (typeof clearExtractionOrdnance === 'function') clearExtractionOrdnance();
        if (typeof showCenterMsg === 'function') showCenterMsg('EXTRACTION IN PROGRESS');
      }
    } else if (extraction.phase === 'cinematic') {
      const step = CORE.extractionCinematicStep(extraction.cinematicTimer, dt, CORE.EXTRACTION_CINEMATIC_DURATION);
      extraction.cinematicTimer = step.nextTimer;
      if (extraction.helicopter) {
        extraction.helicopter.position.y += dt * 10;
        player.pos.y = GROUND + eyeHeight() + extraction.helicopter.position.y - 1;
        if (extraction.helicopter.userData && extraction.helicopter.userData.mainRotor) {
          extraction.helicopter.userData.mainRotor.rotation.y += dt * 45;
        }
      }
      if (typeof hud !== 'undefined' && hud && hud.enemiesLeft) {
        hud.enemiesLeft.textContent = CORE.extractionHudLabel('cinematic');
      }
      if (step.complete) {
        for (let i = enemies.length - 1; i >= 0; i--) {
          scene.remove(enemies[i].parts.group);
          disposeEnemyGeometry(enemies[i]);
        }
        enemies.length = 0;
        waveQueue = 0;
        settleClearedWave();
        player.pos.y = GROUND + eyeHeight();
        if (typeof clearInputState === 'function') clearInputState();
        clearExtractionVisuals();
        player.invulnerable = false;
        victory();
        return;
      }
    }
  }

  if (extraction && extraction.phase === 'cinematic') return;
  if (waveActive) {
    if (waveQueue > 0) {
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        const earlyCap = waveNum <= 4 && runDifficulty === 'very-easy' ? 4
          : waveNum <= 4 && runDifficulty === 'recruit' ? 7 : CFG.wave.maxActive;
        const canSpawn = Math.max(0, Math.min(CFG.wave.maxActive, earlyCap) - living);
        if (canSpawn > 0) {
          // Burst size and cadence scale with how much of the wave is still
          // queued: wave 15 used to need ~37 s of pure spawn gating before kill
          // time, which read as slow rather than climactic.
          const pressure = CORE.waveSpawnPressure(waveQueue, CORE.WAVE_SPAWN_PRESSURE_QUEUE);
          const count = CORE.waveSpawnBurstCount(waveQueue, canSpawn, pressure, Math.random());
          for (let i = 0; i < count; i++) {
            spawnFromQueue();
          }
          spawnTimer = CORE.waveSpawnDelay(pressure, Math.random()) *
            (waveNum <= 4 && runDifficulty === 'very-easy' ? 1.7 : waveNum <= 4 && runDifficulty === 'recruit' ? 1.3 : 1);
        } else {
          spawnTimer = 0.5;
        }
      }
    } else if (living === 0 && !extraction) {
      // wave cleared
      settleClearedWave();
      if (!endlessMode && waveNum >= CFG.wave.victoryWave) {
        saveCheckpoint(captureRunState());
        clearObjective();
        victory();
        return;
      }
      // between waves = the only safe save point
      saveCheckpoint(captureRunState());
      // the zone belongs to the wave that spawned it
      clearObjective();
      // cleared banner stays up through the countdown
      showWaveBanner(waveNum, true);
    }
  } else {
    betweenWaveT -= dt;
    updateWaveCountdown();
    if (betweenWaveT <= 0) startWave(waveNum + 1);
  }
  let left = waveQueue + living;
  const preview = !waveActive && left === 0;
  if (preview) left = CORE.waveEnemyCount(waveNum + 1, CFG.wave.baseCount, CFG.wave.growth);
  if (extraction) {
    _hudEnemiesLeft = -1;
  } else if (_hudWavePreview !== preview || CORE.enemiesRemainingChanged(_hudEnemiesLeft, left)) {
    _hudEnemiesLeft = CORE.syncEnemiesRemaining(left);
    _hudWavePreview = preview;
    hud.enemiesLeft.textContent = CORE.hostilesRemainingLabel(left, preview);
  }
}
let _hudEnemiesLeft = -1, _hudWavePreview = false;
// Zero ammo means zero kills, which means zero drops, which means the run can
// never recover — measured at wave 2 with a fixed-skill bot: 0 rounds, 0 pickups,
// enemies still alive. Drop a cache directly when the player has been dry for a
// few seconds, so the floor does not depend on getting a kill first.
let dryT = 0, nextCacheT = -99;
function updateAmmoRelief(dt) {
  const hasAmmo = CORE.hasPlayerRounds(wState, weaponsOwned);
  dryT = CORE.stepAmmoReliefTimer(dryT, dt, hasAmmo);
  if (hasAmmo || !waveActive || player.dead) return;
  if (CORE.isAmmoReliefNeeded(waveActive, player.dead, dryT, gameT, nextCacheT, CORE.AMMO_RELIEF_DRY_THRESHOLD)) {
    nextCacheT = gameT + CORE.AMMO_RELIEF_COOLDOWN;
    // just in front of the player, never inside geometry
    for (let a = 0; a < 8; a++) {
      const ang = player.yaw + Math.PI + a * 0.8;
      const x = player.pos.x + Math.sin(ang) * 4, z = player.pos.z + Math.cos(ang) * 4;
      if (Math.abs(x) > mapBounds || Math.abs(z) > mapBounds) continue;
      if (!CORE.isSpawnValid(x, z, colliders, 0.6, 1.8, 0.4)) continue;
      forceAmmoPickup(x, z);
      showCenterMsg('AMMO CACHE DROPPED');
      return;
    }
  }
}

function aliveEnemies() {
  return CORE.countAliveEnemies(enemies);
}

// spawn points ring the arena; pick far from player
const spawnPoints = [];
(function () {
  const pts = (typeof getActiveMap === 'function' && getActiveMap().spawnPoints) || (typeof CORE !== 'undefined' && CORE.getMapDef && CORE.getMapDef('urban').spawnPoints);
  if (pts) for (let i = 0; i < pts.length; i++) spawnPoints.push([pts[i][0], pts[i][1]]);
})();
function spawnFromQueue() {
  waveQueue--;
  // pick spawn point far from player but capped so waves arrive quickly
  // A sealed district is excluded from the ring. Spawning into one queues bodies
  // in a space nothing can path out of, which is BUG-01 by another route.
  const ring = openSpawnPoints();
  let best = 0, bestScore = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const d = Math.hypot(ring[i][0] - player.pos.x, ring[i][1] - player.pos.z);
    // sweet spot: 18-35m from player
    const score = CORE.spawnCandidateScore(d, CORE.WAVE_SPAWN_SWEET_SPOT, Math.random());
    if (score > bestScore) { bestScore = score; best = i; }
  }
  const sp = ring[best];
  // Jitter, but never into a wall: ~2% of raw jittered points land inside solid
  // geometry, which is roughly 7 enemies per full run spawning clipped in a crate.
  // Resample, then fall back to the unjittered ring point.
  let x = sp[0], z = sp[1];
  for (let attempt = 0; attempt < 8; attempt++) {
    const jx = sp[0] + (Math.random() - 0.5) * CORE.WAVE_SPAWN_JITTER;
    const jz = sp[1] + (Math.random() - 0.5) * CORE.WAVE_SPAWN_JITTER;
    if (CORE.isSpawnValid(jx, jz, colliders, 0.6, 1.8)) { x = jx; z = jz; break; }
  }
  // A special wave draws from its own kind list, falling back to the normal table
  // when none of its kinds has unlocked yet.
  let kind = null;
  if (typeof extraction !== 'undefined' && extraction && extraction.phase === 'surge') {
    kind = CORE.pickExtractionSurgeKind(Math.random());
  } else if (waveSpecial) {
    kind = CORE.specialKind(waveSpecial, waveNum, Math.random());
  }
  if (kind === null) kind = CORE.pickEnemyKind(waveNum, Math.random());
  const elite = CORE.rollElite(waveNum, Math.random());
  spawnEnemy(kind, x, z, { elite: elite });
}

// A sealed district must be excluded from the spawn ring. `usableSpawnPoints`
// guarantees at least one point survives, but fall back to the full ring anyway —
// a wave that cannot start is worse than a wave that starts somewhere awkward.
function openSpawnPoints() {
  const m = (typeof getActiveMap === 'function') ? getActiveMap() : null;
  const pts = (m && m.spawnPoints) || spawnPoints;
  const dists = (m && m.districts) || openDistricts;
  const usable = (typeof CORE !== 'undefined' && CORE.usableSpawnPoints) ? CORE.usableSpawnPoints(pts, openDistricts, dists) : pts;
  return usable.length ? usable : pts;
}

function resupply() {
  for (let i = 0; i < wState.length; i++) {
    if (!wState[i]) continue;
    const weapon = wState[i].eff || CFG.weapons[weaponsOwned[i]];
    wState[i].reserve = CORE.waveResupplyAmmo(wState[i].reserve, weapon.reserveMax, weapon.mag, CORE.RESUPPLY_MAG_RATIO);
  }
  player.armor = CFG.player.armor;
  grenades.count = Math.min(CFG.grenade.count, grenades.count + CFG.grenade.countPerWaves);
  updateHudAmmo(); updateHudHealth(true);
}

// ---- Secondary weapon unlock ----
// Slot 2 starts empty every deploy (pickGun clears it); the SWAP button, Digit2
// and the mouse wheel were all dead controls pointing at that empty slot.
// Clearing a wave now grants the next roster weapon into slot 2. Idempotent:
// once the slot is filled it never fires again for the rest of the run.
function unlockSecondary() {
  if (weaponsOwned[1] >= 0) return false;
  // The player's deploy-time pick, not an arbitrary roster neighbour.
  let gi = (typeof pendingSecondary !== 'undefined' && pendingSecondary >= 0)
    ? pendingSecondary : (weaponsOwned[0] + 1) % CFG.weapons.length;
  // never the primary, and never the sidearm, which is already carried
  for (let k = 0; k < CFG.weapons.length && (gi === weaponsOwned[0] || CFG.weapons[gi].sidearm); k++) {
    gi = (gi + 1) % CFG.weapons.length;
  }
  weaponsOwned[1] = gi;
  // Build slot-1 state directly — initWeapons() would also reset slot 0's
  // live ammo/reserve, a hidden free refill mid-run.
  wState[1] = { ammo: CFG.weapons[gi].mag, reserve: CFG.weapons[gi].reserveMax, reloading: false, reloadT: 0, nextShot: 0 };
  refreshWeaponStats(1);
  wState[1].ammo = wState[1].eff ? wState[1].eff.mag : wState[1].ammo;
  wState[1].reserve = wState[1].eff ? wState[1].eff.reserveMax : wState[1].reserve;
  // a marksman secondary frees slot 3
  syncMarksmanSlot();
  const w = CFG.weapons[gi];
  pushKillfeed('SECONDARY UNLOCKED: <span class="xp">' + w.name.toUpperCase() + '</span>');
  playSound(CORE.secondaryUnlockSound(w ? w.type : ''));
  return true;
}

function showWaveBanner(n, cleared) {
  // n = wave number; cleared = shown after clearing wave n (stays up for the countdown);
  // n = 0 = pre-battle "GET READY" banner at deploy (stays up until wave 1 starts).
  const banners = CORE.waveBannerLabels(n, cleared, CFG.wave.victoryWave);
  hud.waveBig.textContent = banners.big;
  hud.waveSub.textContent = banners.sub;
  hud.waveBanner.style.opacity = 1;
  clearTimeout(hud.waveBanner._t);
  // cleared/ready banners stay visible; the countdown (updateWaveCountdown) ticks
  // the sub text and the next startWave() replaces and auto-hides the banner.
  _waveCountdownState.waveNum = -1;
  _waveCountdownState.displaySec = -1;
  if (n >= 1 && !cleared) hud.waveBanner._t = setTimeout(function () { hud.waveBanner.style.opacity = 0; }, 2200);
}
// Live "NEXT WAVE IN N" countdown during the between-wave gap (was a dead 4 s
// pause with no feedback). Runs from updateWaves only while playing. Change-gated
// so DOM textContent is only mutated once per second instead of 60 Hz.
const _waveCountdownState = { waveNum: -1, displaySec: -1 };
function updateWaveCountdown() {
  if (!CORE.waveCountdownChanged(_waveCountdownState, waveNum, betweenWaveT)) return;
  CORE.syncWaveCountdownState(_waveCountdownState, waveNum, betweenWaveT);
  hud.waveSub.textContent = CORE.waveCountdownLabel(waveNum, betweenWaveT);
}
let _centerMsgTimer = null;
function showCenterMsg(txt) {
  if (!hud.centerMsg) hud.centerMsg = $id('center-msg');
  if (!hud.centerMsg) return;
  hud.centerMsg.textContent = txt;
  hud.centerMsg.style.opacity = '1';
  clearTimeout(_centerMsgTimer);
  _centerMsgTimer = setTimeout(function () { if (hud.centerMsg) hud.centerMsg.style.opacity = '0'; }, 1800);
}

// ---- Minimap + compass ----
const mmCtx = hud.minimap.getContext('2d');
const cpCtx = hud.compass.getContext('2d');
const MM_STATION_COLOR = {
  wall: '#4fd08a', armory: '#ffd24a', perk: '#6fa8ff', plate: '#cfd6dd',
  lethal: '#ff8a6a', tactical: '#6fd8e8', door: '#e8c46a'
};
// Metres of unaided detection. The UAV lifts this to the whole minimap.
const MM_BASE_DETECT = 26;
var _minimapBlocks = null;
let _minimapBlockCanvas = null, _minimapBlockCtx = null;
let _minimapBlockPose = { x: NaN, z: NaN, yaw: NaN, scale: NaN, blocks: null, ready: false };
function paintMinimapBlocks(ctx, px, pz, yaw, scale, blocks, R) {
  ctx.save(); ctx.translate(R, R); ctx.rotate(yaw);
  ctx.fillStyle = 'rgba(160,170,185,0.5)';
  const maxBlockDistSq = R * R * 2.4;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!CORE.isMinimapBlockVisible(b.minX, b.minZ, b.w, b.d, px, pz, scale, maxBlockDistSq)) continue;
    ctx.fillRect((b.minX - px) * scale, (b.minZ - pz) * scale, b.w * scale, b.d * scale);
  }
  ctx.restore();
}
function drawMinimapBlockLayer(px, pz, yaw, scale, blocks, W, R) {
  const pose = _minimapBlockPose;
  if (pose.x !== px || pose.z !== pz || pose.yaw !== yaw || pose.scale !== scale || pose.blocks !== blocks) {
    pose.x = px; pose.z = pz; pose.yaw = yaw; pose.scale = scale; pose.blocks = blocks; pose.ready = false;
    // While moving, draw directly: transferring a canvas each turn can cost more
    // than the blocks themselves, particularly on software rendering backends.
    paintMinimapBlocks(mmCtx, px, pz, yaw, scale, blocks, R);
    return;
  }
  if (!pose.ready) {
    if (!_minimapBlockCanvas) {
      _minimapBlockCanvas = document.createElement('canvas');
      _minimapBlockCanvas.width = W; _minimapBlockCanvas.height = W;
      _minimapBlockCtx = _minimapBlockCanvas.getContext('2d');
    }
    _minimapBlockCtx.clearRect(0, 0, W, W);
    paintMinimapBlocks(_minimapBlockCtx, px, pz, yaw, scale, blocks, R);
    pose.ready = true;
  }
  // Identity transform / integer destination preserves the static raster. Dynamic
  // markers still draw on every existing HUD tick, above exactly the same blocks.
  mmCtx.drawImage(_minimapBlockCanvas, 0, 0);
}
function getMinimapBlocks() {
  if (!_minimapBlocks && typeof colliders !== 'undefined' && colliders && colliders.length) {
    _minimapBlocks = CORE.filterMinimapColliders(colliders, 0.6);
  }
  return _minimapBlocks || [];
}
function invalidateMinimapBlocks() {
  _minimapBlocks = null;
}

let _mmBlipOut = { x: 0, z: 0 };
let _sentryPtrOut = { x: 0, z: 0 };

function drawMinimap() {
  const W = 150, R = 75;
  const scale = CORE.minimapScale(R, CFG.world.size, 8);
  mmCtx.clearRect(0, 0, W, W);
  const px = player.pos.x, pz = player.pos.z;
  drawMinimapBlockLayer(px, pz, player.yaw, scale, getMinimapBlocks(), W, R);
  mmCtx.save();
  mmCtx.translate(R, R);
  // rotate so up = facing
  mmCtx.rotate(player.yaw);
  // Baseline detection is near-only; the UAV reveals the whole arena. That split
  // is what gives the minimap — and the streak — any meaning at all.
  const detectSq = CORE.minimapDetectRadiusSq(uavActive(), R, MM_BASE_DETECT, scale);
  const maxEnemyDistSq = Math.min(R * R, detectSq);
  if (objective && !objective.done) {
    if (objective.type === 'defend' && objective.target && !objective.target.dead) {
      CORE.minimapBlipOffset(objective.target.pos.x, objective.target.pos.z, px, pz, scale, _mmBlipOut);
      mmCtx.strokeStyle = '#38b6ff';
      mmCtx.lineWidth = 2;
      mmCtx.beginPath();
      mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, 6, 0, 7);
      mmCtx.stroke();
    } else if (objective.type === 'retrieve') {
      const tgt = (objective.intel && objective.intel.pickedUp) ? objective.dropoff : objective.intel;
      if (tgt) {
        CORE.minimapBlipOffset(tgt.x, tgt.z, px, pz, scale, _mmBlipOut);
        mmCtx.strokeStyle = (objective.intel && objective.intel.pickedUp) ? '#4fd08a' : '#ffd24a';
        mmCtx.lineWidth = 2;
        mmCtx.beginPath();
        mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, 5, 0, 7);
        mmCtx.stroke();
      }
    } else if (objective.type === 'demolition' && objective.sites) {
      for (let sIdx = 0; sIdx < objective.sites.length; sIdx++) {
        const s = objective.sites[sIdx];
        if (s.planted) continue;
        CORE.minimapBlipOffset(s.x, s.z, px, pz, scale, _mmBlipOut);
        mmCtx.strokeStyle = '#ff5f4a';
        mmCtx.lineWidth = 2;
        mmCtx.beginPath();
        mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, 5, 0, 7);
        mmCtx.stroke();
      }
    } else {
      CORE.minimapBlipOffset(objective.x, objective.z, px, pz, scale, _mmBlipOut);
      mmCtx.strokeStyle = '#4fd08a';
      mmCtx.lineWidth = 2;
      mmCtx.beginPath();
      mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, CORE.OBJECTIVE_RADIUS * scale, 0, 7);
      mmCtx.stroke();
    }
  }
  // Stations. Drawn under the enemies: a hostile marker must never be hidden by
  // a shop marker.
  const rSq = R * R;
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    CORE.minimapBlipOffset(st.x, st.z, px, pz, scale, _mmBlipOut);
    if (!CORE.isMinimapBlipVisible(_mmBlipOut.x, _mmBlipOut.z, rSq)) continue;
    mmCtx.fillStyle = MM_STATION_COLOR[st.kind] || '#ffffff';
    mmCtx.fillRect(_mmBlipOut.x - 2.5, _mmBlipOut.z - 2.5, 5, 5);
    mmCtx.strokeStyle = 'rgba(0,0,0,.6)';
    mmCtx.lineWidth = 1;
    mmCtx.strokeRect(_mmBlipOut.x - 2.5, _mmBlipOut.z - 2.5, 5, 5);
  }
  // Friendly deployables & drops (sentries, munitions, pickups)
  if (typeof sentries !== 'undefined' && sentries.length > 0) {
    for (let i = 0; i < sentries.length; i++) {
      const s = sentries[i];
      if (!s.m) continue;
      CORE.minimapBlipOffset(s.m.position.x, s.m.position.z, px, pz, scale, _mmBlipOut);
      if (!CORE.isMinimapBlipVisible(_mmBlipOut.x, _mmBlipOut.z, rSq)) continue;
      mmCtx.fillStyle = CORE.MINIMAP_SENTRY_COLOR;
      mmCtx.beginPath();
      mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, CORE.MINIMAP_SENTRY_RADIUS, 0, 7);
      mmCtx.fill();
      const relYaw = (s.m.rotation ? s.m.rotation.y : 0) - player.yaw;
      CORE.sentryMinimapPointer(_mmBlipOut.x, _mmBlipOut.z, relYaw, 5.5, _sentryPtrOut);
      mmCtx.strokeStyle = '#ffffff';
      mmCtx.lineWidth = 1.2;
      mmCtx.beginPath();
      mmCtx.moveTo(_mmBlipOut.x, _mmBlipOut.z);
      mmCtx.lineTo(_sentryPtrOut.x, _sentryPtrOut.z);
      mmCtx.stroke();
    }
  }
  if (typeof munitions !== 'undefined' && munitions.length > 0) {
    const halfBox = CORE.MINIMAP_MUNITIONS_SIZE / 2;
    for (let i = 0; i < munitions.length; i++) {
      const b = munitions[i];
      if (!b.m) continue;
      CORE.minimapBlipOffset(b.m.position.x, b.m.position.z, px, pz, scale, _mmBlipOut);
      if (!CORE.isMinimapBlipVisible(_mmBlipOut.x, _mmBlipOut.z, rSq)) continue;
      mmCtx.fillStyle = CORE.MINIMAP_MUNITIONS_COLOR;
      mmCtx.fillRect(_mmBlipOut.x - halfBox, _mmBlipOut.z - halfBox, CORE.MINIMAP_MUNITIONS_SIZE, CORE.MINIMAP_MUNITIONS_SIZE);
      mmCtx.strokeStyle = 'rgba(0,0,0,0.6)';
      mmCtx.lineWidth = 1;
      mmCtx.strokeRect(_mmBlipOut.x - halfBox, _mmBlipOut.z - halfBox, CORE.MINIMAP_MUNITIONS_SIZE, CORE.MINIMAP_MUNITIONS_SIZE);
    }
  }
  if (typeof pickups !== 'undefined' && pickups.length > 0) {
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p.m) continue;
      CORE.minimapBlipOffset(p.m.position.x, p.m.position.z, px, pz, scale, _mmBlipOut);
      if (!CORE.isMinimapBlipVisible(_mmBlipOut.x, _mmBlipOut.z, rSq)) continue;
      const rad = CORE.pickupMinimapPulse(p.t, CORE.PICKUP_BLINK_START, CORE.PICKUP_LIFE, CORE.MINIMAP_PICKUP_BASE_RADIUS);
      if (rad <= 0) continue;
      mmCtx.fillStyle = CORE.minimapPickupColor(p.kind);
      mmCtx.beginPath();
      mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, rad, 0, 7);
      mmCtx.fill();
    }
  }
  // enemies
  const cbMarkers = typeof getSetting === 'function' ? !!getSetting('colorblindMarkers') : false;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead || e.nearbyActor) continue;
    CORE.minimapBlipOffset(e.pos.x, e.pos.z, px, pz, scale, _mmBlipOut);
    if (!CORE.isMinimapBlipVisible(_mmBlipOut.x, _mmBlipOut.z, maxEnemyDistSq)) continue;
    mmCtx.fillStyle = (typeof CORE !== 'undefined' && typeof CORE.minimapActorColor === 'function')
      ? CORE.minimapActorColor(e)
      : (MM_KIND_COLOR[e.kind] || '#ff4030');
    const rad = CORE.minimapEnemyRadius(e.kind);
    mmCtx.beginPath(); mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, rad, 0, 7); mmCtx.fill();
    if (e.elite) {
      mmCtx.strokeStyle = '#ffd24a'; mmCtx.lineWidth = 1.5;
      mmCtx.beginPath(); mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, rad + 2.5, 0, 7); mmCtx.stroke();
    }
    // GAP-08: colourblind players get a shape cue, not just a hue cue.
    if (cbMarkers && e.kind !== 0) {
      mmCtx.strokeStyle = '#fff'; mmCtx.lineWidth = 1.2;
      mmCtx.beginPath(); mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, 6, 0, 7); mmCtx.stroke();
    }
  }
  if (typeof activeAirstrikes !== 'undefined' && activeAirstrikes.length > 0) {
    for (let i = 0; i < activeAirstrikes.length; i++) {
      const st = activeAirstrikes[i];
      CORE.minimapBlipOffset(st.tx, st.tz, px, pz, scale, _mmBlipOut);
      const zr = (st.zoneR || 11) * scale;
      mmCtx.fillStyle = 'rgba(255,70,40,0.22)';
      mmCtx.strokeStyle = '#ff5a3c';
      mmCtx.lineWidth = 1.5;
      mmCtx.beginPath(); mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, zr, 0, Math.PI * 2); mmCtx.fill(); mmCtx.stroke();
    }
  }
  if (typeof isAirstrikeTargeting === 'function' && isAirstrikeTargeting()) {
    mmCtx.save();
    mmCtx.strokeStyle = 'rgba(255,210,74,0.45)';
    mmCtx.lineWidth = 1;
    mmCtx.setLineDash([4, 4]);
    mmCtx.beginPath();
    mmCtx.arc(0, 0, Math.min(R - 2, (CORE.AIRSTRIKE_MAX_RANGE || 45) * scale), 0, Math.PI * 2);
    mmCtx.stroke();
    mmCtx.restore();
    if (typeof airstrikeHover !== 'undefined' && airstrikeHover && airstrikeHover.active) {
      CORE.minimapBlipOffset(airstrikeHover.worldX, airstrikeHover.worldZ, px, pz, scale, _mmBlipOut);
      const zr = (CORE.AIRSTRIKE_ZONE_RADIUS || 11) * scale;
      mmCtx.fillStyle = airstrikeHover.valid ? 'rgba(255,210,74,0.25)' : 'rgba(255,60,40,0.25)';
      mmCtx.strokeStyle = airstrikeHover.valid ? '#ffd24a' : '#ff4030';
      mmCtx.lineWidth = 1.8;
      mmCtx.beginPath(); mmCtx.arc(_mmBlipOut.x, _mmBlipOut.z, zr, 0, Math.PI * 2); mmCtx.fill(); mmCtx.stroke();
      mmCtx.beginPath();
      mmCtx.moveTo(_mmBlipOut.x - 5, _mmBlipOut.z); mmCtx.lineTo(_mmBlipOut.x + 5, _mmBlipOut.z);
      mmCtx.moveTo(_mmBlipOut.x, _mmBlipOut.z - 5); mmCtx.lineTo(_mmBlipOut.x, _mmBlipOut.z + 5);
      mmCtx.stroke();
    }
  }
  mmCtx.restore();
  // player arrow (center, up)
  mmCtx.fillStyle = '#7ee08a';
  mmCtx.beginPath();
  mmCtx.moveTo(R, R - 7); mmCtx.lineTo(R - 5, R + 5); mmCtx.lineTo(R + 5, R + 5);
  mmCtx.closePath(); mmCtx.fill();
  // Extraction is a HUD marker, not a world effect: keep it above all map
  // layers and clamp distant LZs to the rim so their direction stays visible.
  if (typeof extraction !== 'undefined' && extraction && extraction.lz) {
    mmCtx.save();
    CORE.minimapBlipOffset(extraction.lz.x, extraction.lz.z, px, pz, scale, _mmBlipOut);
    const distance = Math.hypot(_mmBlipOut.x, _mmBlipOut.z);
    const clamp = distance > R - 13 ? (R - 13) / distance : 1;
    const cos = Math.cos(player.yaw), sin = Math.sin(player.yaw);
    const x = R + (_mmBlipOut.x * cos - _mmBlipOut.z * sin) * clamp;
    const y = R + (_mmBlipOut.x * sin + _mmBlipOut.z * cos) * clamp;
    mmCtx.fillStyle = '#102a18';
    mmCtx.strokeStyle = '#72ff9b'; mmCtx.lineWidth = 2;
    mmCtx.beginPath(); mmCtx.arc(x, y, 10, 0, Math.PI * 2); mmCtx.fill(); mmCtx.stroke();
    mmCtx.fillStyle = '#ffffff'; mmCtx.font = 'bold 9px sans-serif';
    mmCtx.textAlign = 'center'; mmCtx.textBaseline = 'middle';
    mmCtx.fillText('LZ', x, y);
    mmCtx.restore();
  }
}

// UI-02: the canvas was 560 px wide inside a 280 px overflow:hidden strip with no
// CSS width, so drawCompass centred the heading at x=280 — the strip's RIGHT clip
// edge — while the yellow index line sits at the centre. The compass read ~45 deg
// off with half its ticks invisible. Derive every offset from the real canvas size.
let _lastDrawnCompassYaw = null;
function drawCompass() {
  if (!CORE.compassNeedsRedraw(_lastDrawnCompassYaw, player.yaw, CORE.COMPASS_YAW_THRESHOLD)) return;
  _lastDrawnCompassYaw = player.yaw;
  const w = hud.compass.width, h = hud.compass.height;
  const cx = w / 2;
  cpCtx.clearRect(0, 0, w, h);
  cpCtx.font = 'bold 11px Segoe UI';
  cpCtx.textAlign = 'center';
  const heading = CORE.compassHeading(player.yaw);
  // draw ticks every 15deg within +/- 60 of heading
  // 90 degrees of heading across the visible strip
  const pxPerDeg = w / 90;
  for (let d = -60; d <= 60; d += 5) {
    const deg = CORE.compassTickAngle(heading, d);
    // snap to 5-degree marks
    const dispDeg = CORE.compassSnapAngle(deg, 5);
    const off = CORE.compassTickOffset(dispDeg, heading);
    if (!CORE.compassTickVisible(off, 45)) continue;
    const x = cx + off * pxPerDeg;
    const isMajor = dispDeg % 45 === 0;
    cpCtx.fillStyle = CORE.compassTickStyle(isMajor);
    if (dispDeg % 15 === 0) cpCtx.fillRect(x - 1, 12, 2, 6);
    if (isMajor) {
      const lbl = CORE.compassCardinalLabel(dispDeg);
      if (lbl) cpCtx.fillText(lbl, x, 10);
      else cpCtx.fillText(String(dispDeg), x, 10);
    }
  }
}
