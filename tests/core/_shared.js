'use strict';
// Shared setup for the split core-rule suites in tests/core/*.test.js.
// Helpers that used to sit between tests in tests/test_core.js live here so every
// subsystem file can run on its own (`node --test tests/core/weapons.test.js`).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const CORE = require(path.join(__dirname, '..', '..', 'src', '01_core.js'));


// The real arena geometry, rebuilt from the same numbers 10_config_world.js uses,
// so nav tests run against the map players actually play.
function buildArenaColliders() {
  const out = [];
  const box = (x, y, z, w, h, d) => out.push({
    min: { x: x - w / 2, y: y - h / 2, z: z - d / 2 },
    max: { x: x + w / 2, y: y + h / 2, z: z + d / 2 }
  });
  const S = 90;
  // perimeter
  box(0, 3, -S / 2, S + 4, 6, 1); box(0, 3, S / 2, S + 4, 6, 1);
  box(-S / 2, 3, 0, 1, 6, S + 4); box(S / 2, 3, 0, 1, 6, S + 4);
  // central building ground floor (doors on every side)
  [[-5.5, -7], [5.5, -7], [-5.5, 7], [5.5, 7]].forEach(p => box(p[0], 1.7, p[1], 7, 3.4, 0.8));
  [[-9, -4.5], [-9, 4.5], [9, -4.5], [9, 4.5]].forEach(p => box(p[0], 1.7, p[1], 0.8, 3.4, 5));
  box(0, 3.9, 0, 18.6, 0.5, 14.6);    // 2nd-floor slab
  box(0, 6.65, 0, 18, 0.5, 14);       // roof
  [[-6, -4], [6, -4], [-6, 4], [6, 4]].forEach(p => box(p[0], 1.7, p[1], 1.2, 3.4, 1.2));
  [[-5.4, -7.0], [5.4, -7.0], [-5.4, 7.0], [5.4, 7.0]].forEach(p => box(p[0], 4.55, p[1], 7.2, 0.9, 0.8));
  box(-9.0, 4.55, 0, 0.8, 0.9, 14); box(9.0, 4.55, 0, 0.8, 0.9, 14);
  for (let i = 0; i < 10; i++) {
    const top = (i + 1) * 0.4;
    box(0, top / 2, 13.6 - i * 0.8, 3.2, top, 0.82);
    box(0, top / 2, -13.6 + i * 0.8, 3.2, top, 0.82);
  }
  // corner districts (the big blockers that break naive seek)
  box(28, 2.5, -28, 16, 5, 12); box(-28, 2, 28, 12, 4, 12); box(26, 3, 30, 10, 6, 10);
  box(-28, 1.5, -28, 14, 3, 1); box(-33.5, 1.5, -22, 1, 3, 13); box(-24, 1.5, -30, 8, 3, 1);
  return out;
}


const ARENA = buildArenaColliders();

const STEP_H = 0.6;


// ---------------------------------------------------------------- GRENADE COLLISION
function grenadeBox(x, y, z, w, h, d) {
  return {
    min: { x: x - w / 2, y: y - h / 2, z: z - d / 2 },
    max: { x: x + w / 2, y: y + h / 2, z: z + d / 2 }
  };
}


const kindsAt = (w) => {
  const s = new Set();
  for (let i = 0; i < 4000; i++) s.add(CORE.pickEnemyKind(w, i / 4000));
  return s;
};


// ---- Penetration (GUN-03) ----
function box(x, y, z, w, h, d, mat) {
  return { min: { x: x - w / 2, y: y - h / 2, z: z - d / 2 },
           max: { x: x + w / 2, y: y + h / 2, z: z + d / 2 }, mat: mat };
}


// ============================================================================
// Ragdolls and fall damage
// ============================================================================

function settle(rag, boxes, seconds) {
  const n = Math.round((seconds === undefined ? 5 : seconds) * 60);
  for (let i = 0; i < n; i++) CORE.ragdollStep(rag, 1 / 60, boxes || [], 0);
  return rag;
}

function nodeYs(rag) { return rag.order.map((p) => p.y); }


// ============================================================================
// Attachments (13.3) and objective waves (12.4)
// ============================================================================

const M4 = { name: 'M4 Carbine', type: 'AR', dmg: 26, rpm: 750, mag: 30, reserveMax: 150,
             reload: 2.1, spread: 0.014, adsSpread: 0.004, recoilV: 0.014, recoilH: 0.006,
             range: 120, auto: true };


// ---- Ragdoll broad phase ----
// Named ragBox, not box: the penetration tests already declare a top-level ragBox(),
// and a second one silently replaced it — those tests then ran against untagged
// colliders and failed. Same shared-scope hazard as ENG-05, in the test file.
function ragBox(x, y, z, w, h, d) {
  return { min: { x: x - w / 2, y: y - h / 2, z: z - d / 2 },
           max: { x: x + w / 2, y: y + h / 2, z: z + d / 2 } };
}

module.exports = { test, assert, path, CORE, buildArenaColliders, ARENA, STEP_H, grenadeBox, kindsAt, box, settle, nodeYs, M4, ragBox };
