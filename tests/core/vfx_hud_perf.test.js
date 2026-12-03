'use strict';
// Core rules: Ragdolls, particles, HUD/minimap, visual feedback, performance rules.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/vfx_hud_perf.test.js
const { test, assert, CORE, box, settle, nodeYs, M4, ragBox } = require('./_shared');

test('S5-07: casing offsets keep the port ray when safe and constrain unsafe poses', () => {
  const out = {};
  assert.equal(CORE.casingSpawnOffset(0.15, -0.1, -0.3, out), out);
  assert.ok(Math.abs(out.x / -out.z - 0.5) < 1e-12);
  assert.ok(Math.abs(out.y / -out.z + 1 / 3) < 1e-12);
  assert.deepEqual(CORE.casingSpawnOffset(0.3, -0.1, -0.8), { x: 0.3, y: -0.1, z: -0.8 });
  for (const port of [[0.15, -0.1, -0.3], [0, 0, 0], [-1, 2, -0.1], [2, -2, -0.1], [0.1, 0, 0.2]]) {
    const { x, y, z } = CORE.casingSpawnOffset(...port);
    assert.ok(z < 0 && Math.hypot(x, y, z) >= 0.7);
    assert.ok(x >= 0.03 * -z - 1e-12 && x <= 0.85 * -z + 1e-12 && Math.abs(y) <= 0.65 * -z + 1e-12);
  }
});

// ---- Shadow budget -----------------------------------------------------------
// Each casting enemy is drawn twice (colour pass + shadow pass), so at a wave-15
// load the soldiers cost more draw calls than the entire static arena.

test('shadow budget keeps everything when the roster fits', () => {
  const pos = [{ x: 0, z: 0 }, { x: 5, z: 5 }, { x: 9, z: 1 }];
  const keep = CORE.shadowCasters(pos, 0, 0, 8);
  assert.strictEqual(keep.length, 3);
  assert.deepStrictEqual(keep.slice().sort(), [0, 1, 2]);
});


test('shadow budget keeps the nearest enemies, not the first ones', () => {
  //                       far        near       mid
  const pos = [{ x: 40, z: 0 }, { x: 2, z: 0 }, { x: 10, z: 0 }];
  const keep = CORE.shadowCasters(pos, 0, 0, 2);
  assert.deepStrictEqual(keep, [1, 2], 'nearest first, far one dropped');
});


test('shadow budget never returns more than the budget', () => {
  const pos = [];
  for (let i = 0; i < 14; i++) pos.push({ x: i * 3, z: 0 });
  assert.strictEqual(CORE.shadowCasters(pos, 0, 0, 4).length, 4);
  assert.strictEqual(CORE.shadowCasters(pos, 0, 0, 8).length, 8);
});


test('shadow budget measures horizontally, like every other gameplay radius', () => {
  // y is ignored: an enemy on a rooftop directly overhead is NEAR, not far.
  const pos = [{ x: 0, y: 12, z: 1 }, { x: 30, y: 0, z: 0 }];
  assert.deepStrictEqual(CORE.shadowCasters(pos, 0, 0, 1), [0]);
});


test('shadow budget handles an empty roster', () => {
  assert.deepStrictEqual(CORE.shadowCasters([], 0, 0, 8), []);
});


test('a ragdoll has one node per rig bone and links them all', () => {
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  assert.strictEqual(rag.order.length, CORE.RAGDOLL_NODES.length);
  assert.strictEqual(rag.links.length, CORE.RAGDOLL_LINKS.length);
  for (const d of CORE.RAGDOLL_NODES) {
    assert.ok(rag.nodes[d.key], d.key + ' must exist');
    assert.ok(rag.nodes[d.key].inv > 0, d.key + ' needs a mass');
  }
  // Every link must join nodes that exist, or the solver silently skips it.
  for (const L of CORE.RAGDOLL_LINKS) {
    assert.ok(rag.nodes[L[0]] && rag.nodes[L[1]], 'link ' + L[0] + '-' + L[1]);
    assert.ok(L[2] > 0 && L[2] <= 1, 'stiffness out of range on ' + L[0] + '-' + L[1]);
  }
});


test('a ragdoll starts standing and ends up lying down', () => {
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  assert.ok(rag.nodes.head.y > 1.5, 'starts in a standing pose');
  settle(rag);
  assert.ok(rag.nodes.head.y < 0.5, 'the head ends on the floor');
  assert.ok(Math.max.apply(null, nodeYs(rag)) < 0.6, 'nothing is left standing');
});


test('a ragdoll never sinks through the ground', () => {
  const rag = CORE.makeRagdoll(0, 3, 0, 0);
  CORE.ragdollImpulse(rag, 'chest', 0, -0.4, 0);   // slammed downward
  settle(rag, [], 6);
  for (const p of rag.order) {
    assert.ok(p.y >= -1e-6, 'node ' + p.key + ' at y=' + p.y);
  }
});


test('a ragdoll comes to rest and reports it', () => {
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  assert.strictEqual(rag.settled, false, 'not settled the instant it is made');
  settle(rag);
  assert.strictEqual(rag.settled, true);
  assert.ok(CORE.ragdollEnergy(rag) < 1e-3, 'and it actually stopped moving');
});


test('the impulse direction decides which way the body falls', () => {
  // This is the whole reason a ragdoll beats a death clip: the same enemy has to
  // fall differently depending on where it was shot from.
  const forward = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollImpulse(forward, 'chest', 0, 0.02, 0.06);
  settle(forward);
  const back = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollImpulse(back, 'chest', 0, 0.02, -0.06);
  settle(back);
  assert.ok(forward.nodes.pelvis.z > 0.2, 'pushed +z, fell +z');
  assert.ok(back.nodes.pelvis.z < -0.2, 'pushed -z, fell -z');
  const side = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollImpulse(side, 'chest', 0.06, 0.02, 0);
  settle(side);
  assert.ok(side.nodes.pelvis.x > 0.2, 'pushed +x, fell +x');
});


test('box ragdoll contact and settled pose agree at 30, 60 and 144 FPS', () => {
  function simulate(fps) {
    const rag = CORE.makeRagdoll(0, 0, 0, 0);
    CORE.ragdollImpulse(rag, 'chest', 0.03, 0.02, 0.08);
    const chest = rag.nodes.chest;
    let contact = Infinity;
    for (let frame = 1; frame <= 2 * fps; frame++) {
      CORE.ragdollAdvance(rag, 1 / fps, [], 0);
      if (chest.y <= chest.r + 1e-9) contact = Math.min(contact, frame / fps);
    }
    assert.ok(Number.isFinite(contact) && rag.settled, `${fps} FPS must hit the floor and settle`);
    return { contact, pose: rag.order };
  }
  const runs = [30, 60, 144].map(simulate);
  for (const [i, a] of runs.entries()) {
    for (const b of runs.slice(i + 1)) {
      assert.ok(Math.abs(a.contact - b.contact) <= 0.05);
      for (const [j, p] of a.pose.entries()) assert.ok(CORE.dist3(p, b.pose[j]) <= 0.1);
    }
  }
});

test('box ragdoll accumulates short frames and bounds catch-up after a stall', () => {
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollAdvance(rag, 1 / 120, [], 0);
  assert.equal(rag.t, 0);
  CORE.ragdollAdvance(rag, 1 / 120, [], 0);
  assert.equal(rag.t, 1 / 60);
  CORE.ragdollAdvance(rag, 10, [], 0);
  assert.ok(Math.abs(rag.t - 7 / 60) < 1e-9);
});

test('a harder hit throws the body further', () => {
  const light = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollImpulse(light, 'chest', 0, 0.01, 0.02);
  settle(light);
  const heavy = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollImpulse(heavy, 'chest', 0, 0.01, 0.08);
  settle(heavy);
  assert.ok(Math.abs(heavy.nodes.pelvis.z) > Math.abs(light.nodes.pelvis.z),
    'impulse magnitude has to matter or every death looks the same again');
});


test('the impulse is weighted by inverse mass', () => {
  // A headshot should whip the head harder than the pelvis. Equal treatment would
  // make the body translate rigidly, which is a shove, not a ragdoll.
  // Compare two nodes that are BOTH unstruck, so the only thing separating them is
  // mass. Comparing the struck node against an unstruck one proves nothing: the
  // spread factor already differentiates those.
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  const h0 = rag.nodes.head.z, p0 = rag.nodes.pelvis.z;
  CORE.ragdollImpulse(rag, 'chest', 0, 0, 0.05, 0.5);
  CORE.ragdollStep(rag, 1 / 60, [], -50);   // no ground, isolate the impulse
  const head = rag.nodes.head.z - h0, pelvis = rag.nodes.pelvis.z - p0;
  assert.ok(head > pelvis * 1.2,
    'a light head must take more of the same impulse than a heavy pelvis: ' +
    head.toFixed(5) + ' vs ' + pelvis.toFixed(5));
});


test('the rest pose rotates with the agent facing', () => {
  const a = CORE.makeRagdoll(0, 0, 0, 0);
  const b = CORE.makeRagdoll(0, 0, 0, Math.PI / 2);
  // armL sits to one side; a quarter turn must move it to a different axis.
  assert.ok(Math.abs(a.nodes.armL.x) > 0.1 && Math.abs(a.nodes.armL.z) < 0.1);
  assert.ok(Math.abs(b.nodes.armL.z) > 0.1 && Math.abs(b.nodes.armL.x) < 0.1);
  assert.ok(Math.abs(a.nodes.head.y - b.nodes.head.y) < 1e-9, 'height is unchanged');
});


test('a ragdoll rests on top of a box instead of inside it', () => {
  const crate = { min: { x: -1.5, y: 0, z: -1.5 }, max: { x: 1.5, y: 1.5, z: 1.5 } };
  const rag = CORE.makeRagdoll(0, 1.5, 0, 0);
  settle(rag, [crate], 6);
  for (const p of rag.order) {
    const inside = p.x > crate.min.x && p.x < crate.max.x &&
                   p.z > crate.min.z && p.z < crate.max.z &&
                   p.y < crate.max.y - 0.05 && p.y > crate.min.y;
    assert.strictEqual(inside, false, p.key + ' ended up inside the crate');
  }
});


test('a ragdoll keeps its skeleton roughly intact', () => {
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollImpulse(rag, 'chest', 0.05, 0.03, 0.05);
  settle(rag, [], 6);
  for (const L of rag.links) {
    const d = CORE.dist3(L.a, L.b);
    assert.ok(d < L.rest * 2.0 + 0.2,
      L.a.key + '-' + L.b.key + ' stretched to ' + d.toFixed(2) + ' from ' + L.rest.toFixed(2));
  }
  // And it must not collapse to a point either.
  const xs = rag.order.map((p) => p.x), zs = rag.order.map((p) => p.z);
  const spread = Math.max(Math.max.apply(null, xs) - Math.min.apply(null, xs),
                          Math.max.apply(null, zs) - Math.min.apply(null, zs));
  assert.ok(spread > 0.6, 'a body lying down is longer than it is wide: ' + spread.toFixed(2));
});


test('a ragdoll with no impulse still falls over', () => {
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  settle(rag);
  assert.ok(rag.nodes.head.y < 0.5, 'gravity alone must be enough');
});


test('narrowing the collider list does not change where a body ends up', () => {
  // The broad phase is an optimisation, so it has to be invisible in the result.
  const near = ragBox(0, 0.75, 0, 3, 1.5, 3);
  const far = [];
  for (let i = 0; i < 200; i++) far.push(ragBox(200 + i * 5, 2, 200, 4, 4, 4));
  const withFar = CORE.makeRagdoll(0, 1.5, 0, 0);
  const withoutFar = CORE.makeRagdoll(0, 1.5, 0, 0);
  for (let i = 0; i < 400; i++) {
    CORE.ragdollStep(withFar, 1 / 60, [near].concat(far), 0);
    CORE.ragdollStep(withoutFar, 1 / 60, [near], 0);
  }
  for (const k in withFar.nodes) {
    assert.ok(Math.abs(withFar.nodes[k].y - withoutFar.nodes[k].y) < 1e-9,
      k + ' moved differently once distant boxes were in the list');
  }
});


test('a body still lands on the box under it after narrowing', () => {
  const crate = ragBox(0, 0.75, 0, 3, 1.5, 3);
  const rag = CORE.makeRagdoll(0, 1.5, 0, 0);
  for (let i = 0; i < 500; i++) CORE.ragdollStep(rag, 1 / 60, [crate], 0);
  for (const p of rag.order) {
    const inside = p.x > crate.min.x && p.x < crate.max.x &&
                   p.z > crate.min.z && p.z < crate.max.z &&
                   p.y < crate.max.y - 0.05 && p.y > crate.min.y;
    assert.strictEqual(inside, false, p.key + ' sank into the crate');
  }
});


test('a body thrown at a wall does not pass through it', () => {
  const wall = ragBox(0, 2, 3, 10, 4, 0.8);
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  CORE.ragdollImpulse(rag, 'chest', 0, 0.02, 0.12);   // hurled at the wall
  for (let i = 0; i < 500; i++) CORE.ragdollStep(rag, 1 / 60, [wall], 0);
  for (const p of rag.order) {
    assert.ok(p.z <= wall.max.z + 0.01,
      p.key + ' ended past the wall at z=' + p.z.toFixed(2));
  }
});


test('collision runs on the iterations that matter', () => {
  // Constraint solving is what pushes nodes into geometry, so resolving has to come
  // after it. Running on zero iterations would let bodies settle inside walls.
  assert.ok(CORE.RAGDOLL_ITERATIONS >= 3, 'too few iterations and the skeleton folds');
  const floor = ragBox(0, -0.5, 0, 40, 1, 40);
  const rag = CORE.makeRagdoll(0, 0, 0, 0);
  for (let i = 0; i < 400; i++) CORE.ragdollStep(rag, 1 / 60, [floor], -99);
  for (const p of rag.order) {
    assert.ok(p.y >= floor.max.y - 0.01,
      p.key + ' at y=' + p.y.toFixed(2) + ' sank into a floor box with no ground plane');
  }
});


test('a box standing on the ground never pushes a corpse under the world', () => {
  // The bottom face of a ground-level crate is usually the SHALLOWEST exit for a
  // node resting inside it, so the push-out chose it and drove legs to
  // b.min.y - radius. Measured at y = -0.11 on the crates at z = 30, and the ground
  // clamp cannot save it because that runs earlier in the same call.
  const crate = ragBox(0, 0.75, 0, 3, 1.5, 3);   // sits ON the ground, y 0..1.5
  const rag = CORE.makeRagdoll(0, 0, 0, 0);      // spawned standing inside it
  for (let i = 0; i < 600; i++) {
    CORE.ragdollStep(rag, 1 / 60, [crate], 0);
    for (const p of rag.order) {
      assert.ok(p.y >= -1e-6, p.key + ' went under the world at y=' + p.y.toFixed(3));
    }
  }
});


test('a box floating above the ground can still push downward', () => {
  // The fix must only block the downward exit when it would breach the ground, not
  // disable it outright - a node under an overhang has to be pushed clear.
  const shelf = ragBox(0, 3, 0, 4, 1, 4);        // y 2.5..3.5, well clear
  // Sitting below the shelf's mid-height, so DOWN is the shallower exit: 0.55 m out
  // versus 0.75 m up. Accepting either direction would not notice the downward exit
  // being disabled outright, which is the mutation this pins.
  const p = { x: 0, y: 2.9, z: 0, px: 0, py: 2.9, pz: 0, r: 0.15, key: 'test' };
  CORE.ragdollCollide(p, [shelf], 0);
  assert.ok(Math.abs(p.y - (shelf.min.y - p.r)) < 1e-9,
    'it must take the shallower downward exit, not be forced up: y=' + p.y.toFixed(3));
  assert.ok(p.y > 0, 'and it must still be above the ground');
});


// The damage vignette used to be an animated inset box-shadow on a full-viewport
// layer: every hit repainted the whole screen for 200 ms, and on a phone that hitch
// is audible in the audio thread. The overlay now only moves opacity (composited)
// and switches a colour variant class.
test('damageVignetteOverlay animates opacity only, with armor as a variant', () => {
  const hit = CORE.damageVignetteOverlay(CORE.damageVignetteAlpha(30), false);
  assert.ok(hit && typeof hit.opacity === 'number', 'overlay must expose a numeric opacity');
  assert.ok(hit.opacity > 0 && hit.opacity <= 1, `opacity must be a usable fraction, got ${hit.opacity}`);
  assert.strictEqual(hit.variant, 'health');
  const armor = CORE.damageVignetteOverlay(0.5, true);
  assert.strictEqual(armor.opacity, 0.5);
  assert.strictEqual(armor.variant, 'armor');
  // Cleared/zero/junk alpha renders nothing rather than a stray tint.
  assert.strictEqual(CORE.damageVignetteOverlay(0, false).opacity, 0);
  assert.strictEqual(CORE.damageVignetteOverlay(-1, true).opacity, 0);
  assert.strictEqual(CORE.damageVignetteOverlay(NaN, true).opacity, 0);
  assert.strictEqual(CORE.damageVignetteOverlay(2, false).opacity, 1);
});


test('hitmarkerTier resolves kill, shield block, cover penetration, and standard hit feedback tiers', () => {
  // Lethal kill hits always resolve to 'kill' regardless of shield or cover
  assert.strictEqual(CORE.hitmarkerTier(1.0, false, true), 'kill');
  assert.strictEqual(CORE.hitmarkerTier(0.15, false, true), 'kill');
  assert.strictEqual(CORE.hitmarkerTier(1.0, true, true), 'kill');
  assert.strictEqual(CORE.hitmarkerTier(0.15, true, true), 'kill');

  // Non-lethal hits prioritize shield deflection over cover penetration
  assert.strictEqual(CORE.hitmarkerTier(0.15, false, false), 'block');
  assert.strictEqual(CORE.hitmarkerTier(0.85, false, false), 'block');
  assert.strictEqual(CORE.hitmarkerTier(0.15, true, false), 'block');

  // Through-cover penetration without shield deflection
  assert.strictEqual(CORE.hitmarkerTier(1.0, true, false), 'cover');

  // Standard impact
  assert.strictEqual(CORE.hitmarkerTier(1.0, false, false), 'hit');
  assert.strictEqual(CORE.hitmarkerTier(), 'hit');
});


test('hitmarkerParams returns visual feedback scale, color, duration, and tier parameters', () => {
  assert.strictEqual(CORE.HITMARK_COLOR.kill, '#ff2a1a');
  assert.strictEqual(CORE.HITMARK_COLOR.block, '#6fa8ff');
  assert.strictEqual(CORE.HITMARK_COLOR.cover, '#ffd24a');
  assert.strictEqual(CORE.HITMARK_COLOR.hit, '#ff4a3d');

  // Kill confirmation: high-impact crimson indicator with expanded scale and persistence
  const bodyKill = CORE.hitmarkerParams(false, 'kill');
  assert.strictEqual(bodyKill.tier, 'kill');
  assert.strictEqual(bodyKill.scale, 1.45);
  assert.strictEqual(bodyKill.color, '#ff2a1a');
  assert.strictEqual(bodyKill.duration, 130);

  const headKill = CORE.hitmarkerParams(true, 'kill');
  assert.strictEqual(headKill.tier, 'kill');
  assert.strictEqual(headKill.scale, 1.9);
  assert.strictEqual(headKill.color, '#ff2a1a');
  assert.strictEqual(headKill.duration, 130);

  // Shield block: contracted scale and distinct tactical blue
  const bodyBlock = CORE.hitmarkerParams(false, 'block');
  assert.strictEqual(bodyBlock.tier, 'block');
  assert.strictEqual(bodyBlock.scale, 0.75);
  assert.strictEqual(bodyBlock.color, '#6fa8ff');
  assert.strictEqual(bodyBlock.duration, 80);

  // Surface penetration: amber caution indicator
  const bodyCover = CORE.hitmarkerParams(false, 'cover');
  assert.strictEqual(bodyCover.tier, 'cover');
  assert.strictEqual(bodyCover.scale, 1.0);
  assert.strictEqual(bodyCover.color, '#ffd24a');
  assert.strictEqual(bodyCover.duration, 90);

  const headCover = CORE.hitmarkerParams(true, 'cover');
  assert.strictEqual(headCover.scale, 1.6);
  assert.strictEqual(headCover.color, '#ffd24a');

  // Standard body and headshot hits
  const bodyHit = CORE.hitmarkerParams(false, 'hit');
  assert.strictEqual(bodyHit.tier, 'hit');
  assert.strictEqual(bodyHit.scale, 1.0);
  assert.strictEqual(bodyHit.color, '#ff4a3d');
  assert.strictEqual(bodyHit.duration, 90);

  const headHit = CORE.hitmarkerParams(true, 'hit');
  assert.strictEqual(headHit.tier, 'hit');
  assert.strictEqual(headHit.scale, 1.6);
  assert.strictEqual(headHit.color, '#ff4a3d');
  assert.strictEqual(headHit.duration, 110);

  // Safe defaults
  const fallback = CORE.hitmarkerParams();
  assert.strictEqual(fallback.tier, 'hit');
  assert.strictEqual(fallback.scale, 1.0);
  assert.strictEqual(fallback.color, '#ff4a3d');
});


// ---------------------------------------------------------------- DIRECTIONAL DAMAGE & VIGNETTE FEEDBACK RULES
test('damageVignetteAlpha calculates clamped damage vignette pulse intensity', () => {
  // Amount 0 or negative -> 0
  assert.strictEqual(CORE.damageVignetteAlpha(0), 0);
  assert.strictEqual(CORE.damageVignetteAlpha(-10), 0);
  assert.strictEqual(CORE.damageVignetteAlpha(NaN), 0);
  assert.strictEqual(CORE.damageVignetteAlpha(null), 0);

  // Nominal scaling: 0.25 + amount / 30
  // Amount = 15 -> 0.25 + 0.5 = 0.75
  assert.ok(Math.abs(CORE.damageVignetteAlpha(15) - 0.75) < 1e-6);
  // Amount = 7.5 -> 0.25 + 0.25 = 0.50
  assert.ok(Math.abs(CORE.damageVignetteAlpha(7.5) - 0.50) < 1e-6);

  // Large damage caps at maxAlpha (0.85)
  assert.strictEqual(CORE.damageVignetteAlpha(60), 0.85);
  assert.strictEqual(CORE.damageVignetteAlpha(120), 0.85);
});


test('damageVignetteStyle produces box-shadow styling with flesh and armor differentiation', () => {
  // 0 or negative alpha produces invisible vignette
  assert.strictEqual(CORE.damageVignetteStyle(0, false), 'inset 0 0 120px 40px rgba(180,0,0,0)');
  assert.strictEqual(CORE.damageVignetteStyle(-1, true), 'inset 0 0 120px 40px rgba(180,0,0,0)');
  assert.strictEqual(CORE.damageVignetteStyle(NaN, false), 'inset 0 0 120px 40px rgba(180,0,0,0)');

  // Flesh hit produces crimson blood vignette
  assert.strictEqual(CORE.damageVignetteStyle(0.75, false), 'inset 0 0 120px 40px rgba(180,0,0,0.750)');

  // Armor absorption produces tactical blue/cyan vignette
  assert.strictEqual(CORE.damageVignetteStyle(0.75, true), 'inset 0 0 120px 40px rgba(79,163,216,0.750)');
});


test('worldBearing computes compass bearing from source to target coordinates', () => {
  // (0,0) to south (0, 10): 0 deg
  assert.strictEqual(CORE.worldBearing(0, 0, 0, 10), 0);
  // (0,0) to east (10, 0): 90 deg
  assert.strictEqual(CORE.worldBearing(0, 0, 10, 0), 90);
  // (0,0) to north (0, -10): 180 deg
  assert.strictEqual(CORE.worldBearing(0, 0, 0, -10), 180);
  // (0,0) to west (-10, 0): 270 deg
  assert.strictEqual(CORE.worldBearing(0, 0, -10, 0), 270);

  // Coincident points or non-finite inputs return 0
  assert.strictEqual(CORE.worldBearing(5, 5, 5, 5), 0);
  assert.strictEqual(CORE.worldBearing(NaN, 0, 10, 0), 0);
});


test('screenHitAngle maps world bearing and player yaw to on-screen indicator rotation', () => {
  // Player yaw 0 (facing north, -Z)
  // Attacker at north (world bearing 180) -> straight ahead (0 deg)
  assert.strictEqual(CORE.screenHitAngle(180, 0), 0);
  // Attacker at east (world bearing 90) -> right (90 deg)
  assert.strictEqual(CORE.screenHitAngle(90, 0), 90);
  // Attacker at south (world bearing 0) -> behind (180 deg)
  assert.strictEqual(CORE.screenHitAngle(0, 0), 180);
  // Attacker at west (world bearing 270) -> left (270 deg)
  assert.strictEqual(CORE.screenHitAngle(270, 0), 270);

  // Player yaw PI/2 (facing west, -X)
  // Attacker at west (world bearing 270) -> straight ahead (0 deg)
  assert.strictEqual(CORE.screenHitAngle(270, Math.PI / 2), 0);

  // Non-finite fallbacks
  assert.strictEqual(CORE.screenHitAngle(NaN, 0), 0);
  assert.strictEqual(CORE.screenHitAngle(0, NaN), 0);
});


test('hitArcOpacity computes linear fade curve for directional hit indicators', () => {
  // At creation (age 0), full opacity (0.9)
  assert.strictEqual(CORE.hitArcOpacity(0), 0.9);
  // Within fade start window (age <= 0.7 * 0.6 = 0.42), still full opacity
  assert.strictEqual(CORE.hitArcOpacity(0.2), 0.9);
  assert.strictEqual(CORE.hitArcOpacity(0.42), 0.9);

  // Mid-fade (age 0.56): 0.9 * (1 - 0.14 / 0.28) = 0.45
  assert.ok(Math.abs(CORE.hitArcOpacity(0.56) - 0.45) < 1e-6);

  // Expired at or past lifetime (0.7s) -> 0
  assert.strictEqual(CORE.hitArcOpacity(0.7), 0);
  assert.strictEqual(CORE.hitArcOpacity(1.0), 0);

  // Negative age or invalid -> 0
  assert.strictEqual(CORE.hitArcOpacity(-0.1), 0);
  assert.strictEqual(CORE.hitArcOpacity(NaN), 0);
});


test('stepParticlePhysics integrates ballistic motion and clamps to ground with zero allocations', () => {
  const out = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grounded: false };

  // Free flight step in mid-air: y = 1.0, vy = 2.0, grav = 9.8, dt = 0.1
  // nvy = 2.0 - 0.98 = 1.02, ny = 1.0 + 1.02 * 0.1 = 1.102
  const step1 = CORE.stepParticlePhysics(0, 1.0, 0, 1.0, 2.0, 0, 9.8, 0.1, 0.02, out);
  assert.strictEqual(step1, out, 'must mutate and return the passed out object');
  assert.ok(Math.abs(out.x - 0.1) < 1e-6);
  assert.ok(Math.abs(out.y - 1.102) < 1e-6);
  assert.ok(Math.abs(out.vy - 1.02) < 1e-6);
  assert.strictEqual(out.grounded, false);

  // Landing step: particle descending below floor (y = 0.03, vy = -2.0, dt = 0.1 -> ny < 0.02)
  CORE.stepParticlePhysics(out.x, 0.03, 0, 1.0, -2.0, 0, 9.8, 0.1, 0.02, out);
  assert.strictEqual(out.y, 0.02, 'must clamp to ground level 0.02');
  assert.strictEqual(out.vx, 0, 'landing must zero horizontal velocity');
  assert.strictEqual(out.vy, 0, 'landing must zero vertical velocity');
  assert.strictEqual(out.vz, 0);
  assert.strictEqual(out.grounded, true);

  // Default parameters and allocation when out is omitted
  const fresh = CORE.stepParticlePhysics(5, 2, 5, 0, 0, 0, 9.8, 0.05);
  assert.ok(fresh.y < 2.0);
  assert.strictEqual(fresh.grounded, false);
});


test('ammoHudChanged and syncAmmoHudState track HUD state and eliminate redundant DOM updates', () => {
  const cache = {
    ammo: 30, reserve: 90, reloading: false, isLow: false, isEmpty: false,
    prompt: '', weaponName: 'M4A1', lethalCount: 2, tacCount: 1, isCharging: false
  };

  // Identical state reports no change
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, false, false, '', 'M4A1', 2, 1, false), false);

  // Any state modification triggers change detection
  assert.strictEqual(CORE.ammoHudChanged(cache, 29, 90, false, false, false, '', 'M4A1', 2, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 60, false, false, false, '', 'M4A1', 2, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, true, false, false, '', 'M4A1', 2, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, true, false, '', 'M4A1', 2, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, false, true, '', 'M4A1', 2, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, false, false, 'RELOAD [R]', 'M4A1', 2, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, false, false, '', 'MP5', 2, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, false, false, '', 'M4A1', 1, 1, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, false, false, '', 'M4A1', 2, 0, false), true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 30, 90, false, false, false, '', 'M4A1', 2, 1, true), true);

  // Missing cache always reports change
  assert.strictEqual(CORE.ammoHudChanged(null, 30, 90, false, false, false, '', 'M4A1', 2, 1, false), true);

  // syncAmmoHudState synchronizes the cache object
  const synced = CORE.syncAmmoHudState(cache, 25, 80, true, false, false, 'RELOADING', 'MP5', 1, 0, true);
  assert.strictEqual(synced, cache);
  assert.strictEqual(cache.ammo, 25);
  assert.strictEqual(cache.reserve, 80);
  assert.strictEqual(cache.reloading, true);
  assert.strictEqual(cache.prompt, 'RELOADING');
  assert.strictEqual(cache.weaponName, 'MP5');
  assert.strictEqual(cache.lethalCount, 1);
  assert.strictEqual(cache.tacCount, 0);
  assert.strictEqual(cache.isCharging, true);
  assert.strictEqual(CORE.ammoHudChanged(cache, 25, 80, true, false, false, 'RELOADING', 'MP5', 1, 0, true), false);
});


test('filterMinimapColliders and isMinimapBlockVisible extract static obstacles and cull off-screen blocks', () => {
  const colliders = [
    { min: { x: -10, y: 0, z: -10 }, max: { x: 10, y: 0.4, z: 10 } }, // ground/curb (max.y 0.4 < 0.6) -> excluded
    { min: { x: 4, y: 0, z: 8 }, max: { x: 8, y: 3.5, z: 15 } },      // building (max.y 3.5 >= 0.6) -> included
    { min: { x: -20, y: 0, z: -30 }, max: { x: -15, y: 2.0, z: -25 } }, // obstacle -> included
    null,
    { min: null, max: null }
  ];

  const filtered = CORE.filterMinimapColliders(colliders, 0.6);
  assert.strictEqual(filtered.length, 2);
  assert.deepStrictEqual(filtered[0], { minX: 4, minZ: 8, w: 4, d: 7 });
  assert.deepStrictEqual(filtered[1], { minX: -20, minZ: -30, w: 5, d: 5 });

  // Empty or invalid input handling
  assert.deepStrictEqual(CORE.filterMinimapColliders([], 0.6), []);
  assert.deepStrictEqual(CORE.filterMinimapColliders(null, 0.6), []);

  // Minimap block visibility culling
  const scale = 75 / 53; // typical minimap scale
  const maxDistSq = 75 * 75 * 2.4; // R * R * 2.4

  // Block near player (px = 4, pz = 8) -> visible
  assert.strictEqual(CORE.isMinimapBlockVisible(4, 8, 4, 7, 4, 8, scale, maxDistSq), true);

  // Block far outside minimap range (px = 4, pz = 8, block at minX = 200, minZ = 200) -> culled
  assert.strictEqual(CORE.isMinimapBlockVisible(200, 200, 4, 7, 4, 8, scale, maxDistSq), false);

  // Invalid parameters return false safely
  assert.strictEqual(CORE.isMinimapBlockVisible(NaN, 0, 1, 1, 0, 0, 1, 100), false);
});


test('compassHeading, compassTickOffset, and compassCardinalLabel resolve heading and tick labels accurately', () => {
  // Compass heading from yaw radians
  assert.strictEqual(CORE.compassHeading(0), 0);
  assert.strictEqual(CORE.compassHeading(Math.PI), 180);
  assert.strictEqual(CORE.compassHeading(Math.PI / 2), 270);
  assert.strictEqual(CORE.compassHeading(-Math.PI / 2), 90);
  assert.strictEqual(CORE.compassHeading(2 * Math.PI), 0);
  assert.strictEqual(CORE.compassHeading(null), 0);

  // Tick angular offsets
  assert.strictEqual(CORE.compassTickOffset(0, 0), 0);
  assert.strictEqual(CORE.compassTickOffset(15, 0), 15);
  assert.strictEqual(CORE.compassTickOffset(350, 0), -10); // wrapped delta
  assert.strictEqual(CORE.compassTickOffset(0, 350), 10);
  assert.strictEqual(CORE.compassTickOffset(180, 0), -180);

  // Cardinal point labels
  assert.strictEqual(CORE.compassCardinalLabel(0), 'N');
  assert.strictEqual(CORE.compassCardinalLabel(45), 'NE');
  assert.strictEqual(CORE.compassCardinalLabel(90), 'E');
  assert.strictEqual(CORE.compassCardinalLabel(135), 'SE');
  assert.strictEqual(CORE.compassCardinalLabel(180), 'S');
  assert.strictEqual(CORE.compassCardinalLabel(225), 'SW');
  assert.strictEqual(CORE.compassCardinalLabel(270), 'W');
  assert.strictEqual(CORE.compassCardinalLabel(315), 'NW');
  assert.strictEqual(CORE.compassCardinalLabel(360), 'N');
  assert.strictEqual(CORE.compassCardinalLabel(-90), 'W');
  assert.strictEqual(CORE.compassCardinalLabel(15), null);
  assert.strictEqual(CORE.compassCardinalLabel(60), null);
  assert.strictEqual(CORE.compassCardinalLabel(NaN), null);
});


test('healthHudChanged and syncHealthHudState govern change-driven health HUD updates', () => {
  // null / non-object lastState always triggers a redraw (fresh init)
  assert.strictEqual(CORE.healthHudChanged(null, 100, 100, 100, 0, false), true);
  assert.strictEqual(CORE.healthHudChanged(undefined, 100, 100, 100, 0, false), true);
  assert.strictEqual(CORE.healthHudChanged('stale', 100, 100, 100, 0, false), true);

  // syncHealthHudState initialises a fresh cache object when given null
  const state = CORE.syncHealthHudState(null, 80, 100, 60, 2, false);
  assert.strictEqual(state.hp, 80);
  assert.strictEqual(state.maxHp, 100);
  assert.strictEqual(state.armor, 60);
  assert.strictEqual(state.plates, 2);
  assert.strictEqual(state.plateInserting, false);

  // identical values: no change
  assert.strictEqual(CORE.healthHudChanged(state, 80, 100, 60, 2, false), false);

  // each field individually triggers a change
  assert.strictEqual(CORE.healthHudChanged(state, 79, 100, 60, 2, false), true);   // hp changed
  assert.strictEqual(CORE.healthHudChanged(state, 80, 120, 60, 2, false), true);   // maxHp changed
  assert.strictEqual(CORE.healthHudChanged(state, 80, 100, 59, 2, false), true);   // armor changed
  assert.strictEqual(CORE.healthHudChanged(state, 80, 100, 60, 1, false), true);   // plates changed
  assert.strictEqual(CORE.healthHudChanged(state, 80, 100, 60, 2, true), true);    // plateInserting changed

  // sync mutates the same object in place and returns it
  const same = CORE.syncHealthHudState(state, 50, 100, 0, 0, true);
  assert.strictEqual(same, state);  // mutates in place
  assert.strictEqual(state.hp, 50);
  assert.strictEqual(state.armor, 0);
  assert.strictEqual(state.plates, 0);
  assert.strictEqual(state.plateInserting, true);

  // after sync, same values produce no change
  assert.strictEqual(CORE.healthHudChanged(state, 50, 100, 0, 0, true), false);

  // zero health (dead player) is valid and detected
  CORE.syncHealthHudState(state, 0, 100, 0, 0, false);
  assert.strictEqual(CORE.healthHudChanged(state, 0, 100, 0, 0, false), false);
  assert.strictEqual(CORE.healthHudChanged(state, 1, 100, 0, 0, false), true);

  // plateInserting false → true is a state change (plate animation started)
  CORE.syncHealthHudState(state, 100, 100, 50, 3, false);
  assert.strictEqual(CORE.healthHudChanged(state, 100, 100, 50, 3, true), true);
});


test('stepSlideVignette, slideVignetteStyle, objectiveHud, isScopeOverlayActive, and steadyIndicator govern overlay churn and performance', () => {
  assert.strictEqual(CORE.SLIDE_VIGNETTE_RATE, 14);
  assert.strictEqual(CORE.SLIDE_VIGNETTE_MAX_ALPHA, 0.55);

  // stepSlideVignette:
  // Want slide transitions toward 1.0
  const steppedUp = CORE.stepSlideVignette(0, true, 0.05);
  assert.ok(steppedUp > 0 && steppedUp <= 1);
  assert.ok(Math.abs(steppedUp - (14 * 0.05)) < 1e-4);
  // Snaps to 1 when near ceiling
  assert.strictEqual(CORE.stepSlideVignette(0.998, true, 0.05), 1);
  // Want slide false transitions toward 0
  const steppedDown = CORE.stepSlideVignette(0.5, false, 0.05);
  assert.ok(steppedDown < 0.5 && steppedDown >= 0);
  // Snaps to 0 when near floor
  assert.strictEqual(CORE.stepSlideVignette(0.003, false, 0.05), 0);
  // Clamps out-of-range inputs
  assert.strictEqual(CORE.stepSlideVignette(-0.5, false, 0.05), 0);
  assert.strictEqual(CORE.stepSlideVignette(1.5, true, 0.05), 1);

  // slideVignetteStyle:
  assert.strictEqual(CORE.slideVignetteStyle(0), 'inset 0 0 90px 30px rgba(0,0,0,0)');
  assert.strictEqual(CORE.slideVignetteStyle(1), 'inset 0 0 90px 30px rgba(0,0,0,0.55)');
  assert.strictEqual(CORE.slideVignetteStyle(0.5), 'inset 0 0 90px 30px rgba(0,0,0,0.275)');
  assert.strictEqual(CORE.slideVignetteStyle(1, 0.8), 'inset 0 0 90px 30px rgba(0,0,0,0.8)');

  // objectiveLabel:
  assert.strictEqual(CORE.objectiveLabel(true, 42), 'HOLDING — 42%');
  assert.strictEqual(CORE.objectiveLabel(false, 42), 'RETURN TO THE ZONE — 42%');
  assert.strictEqual(CORE.objectiveLabel(true, 105), 'HOLDING — 100%');
  assert.strictEqual(CORE.objectiveLabel(false, -5), 'RETURN TO THE ZONE — 0%');

  // objectiveHudChanged & syncObjectiveHudState:
  const objState = { visible: false, inside: false, pct: -1 };
  assert.strictEqual(CORE.objectiveHudChanged(objState, true, true, 0), true);
  CORE.syncObjectiveHudState(objState, true, true, 0);
  assert.strictEqual(objState.visible, true);
  assert.strictEqual(objState.inside, true);
  assert.strictEqual(objState.pct, 0);
  // Identical frame returns false
  assert.strictEqual(CORE.objectiveHudChanged(objState, true, true, 0), false);
  // Pct advance returns true
  assert.strictEqual(CORE.objectiveHudChanged(objState, true, true, 1), true);
  CORE.syncObjectiveHudState(objState, true, true, 1);
  assert.strictEqual(objState.pct, 1);
  // Inside change returns true
  assert.strictEqual(CORE.objectiveHudChanged(objState, true, false, 1), true);
  CORE.syncObjectiveHudState(objState, true, false, 1);
  // Both hidden returns false
  assert.strictEqual(CORE.objectiveHudChanged(objState, false, false, 1), true);
  CORE.syncObjectiveHudState(objState, false, false, -1);
  assert.strictEqual(CORE.objectiveHudChanged(objState, false, false, -1), false);

  // isScopeOverlayActive:
  assert.strictEqual(CORE.isScopeOverlayActive(0.8, 'SR'), true);
  assert.strictEqual(CORE.isScopeOverlayActive(0.8, 'BR'), true);
  assert.strictEqual(CORE.isScopeOverlayActive(0.7, 'SR'), false);
  assert.strictEqual(CORE.isScopeOverlayActive(0.85, 'AR'), false);
  assert.strictEqual(CORE.isScopeOverlayActive(0.85, 'SMG'), false);

  // scopeOverlayChanged & syncScopeOverlayState:
  const scopeState = { active: false, isSniper: false };
  assert.strictEqual(CORE.scopeOverlayChanged(scopeState, true, true), true);
  CORE.syncScopeOverlayState(scopeState, true, true);
  assert.strictEqual(scopeState.active, true);
  assert.strictEqual(scopeState.isSniper, true);
  // Identical returns false
  assert.strictEqual(CORE.scopeOverlayChanged(scopeState, true, true), false);
  // Class change returns true
  assert.strictEqual(CORE.scopeOverlayChanged(scopeState, true, false), true);
  CORE.syncScopeOverlayState(scopeState, true, false);
  // Both inactive returns false
  assert.strictEqual(CORE.scopeOverlayChanged(scopeState, false, false), true);
  CORE.syncScopeOverlayState(scopeState, false, false);
  assert.strictEqual(CORE.scopeOverlayChanged(scopeState, false, false), false);

  // isSteadyIndicatorVisible:
  assert.strictEqual(CORE.isSteadyIndicatorVisible('SR', 0.85), true);
  assert.strictEqual(CORE.isSteadyIndicatorVisible('SR', 0.75), false);
  assert.strictEqual(CORE.isSteadyIndicatorVisible('AR', 0.9), false);

  // steadyIndicatorLabel:
  assert.strictEqual(CORE.steadyIndicatorLabel(true, 1.8), 'STEADY · 1.8s');
  assert.strictEqual(CORE.steadyIndicatorLabel(true, 2.0), 'STEADY · 2s');
  assert.strictEqual(CORE.steadyIndicatorLabel(false, 1.5), 'HOLD SHIFT TO STEADY');
  assert.strictEqual(CORE.steadyIndicatorLabel(false, 0.1), 'CATCH YOUR BREATH');

  // steadyIndicatorChanged & syncSteadyIndicatorState:
  const steadyState = { visible: false, steadyActive: false, label: '' };
  assert.strictEqual(CORE.steadyIndicatorChanged(steadyState, true, false, 'HOLD SHIFT TO STEADY'), true);
  CORE.syncSteadyIndicatorState(steadyState, true, false, 'HOLD SHIFT TO STEADY');
  assert.strictEqual(steadyState.visible, true);
  assert.strictEqual(steadyState.label, 'HOLD SHIFT TO STEADY');
  // Identical returns false
  assert.strictEqual(CORE.steadyIndicatorChanged(steadyState, true, false, 'HOLD SHIFT TO STEADY'), false);
  // Activation returns true
  assert.strictEqual(CORE.steadyIndicatorChanged(steadyState, true, true, 'STEADY · 2.0s'), true);
  CORE.syncSteadyIndicatorState(steadyState, true, true, 'STEADY · 2.0s');
  // Inactive returns false when both hidden
  assert.strictEqual(CORE.steadyIndicatorChanged(steadyState, false, false, ''), true);
  CORE.syncSteadyIndicatorState(steadyState, false, false, '');
  assert.strictEqual(CORE.steadyIndicatorChanged(steadyState, false, false, ''), false);
});


test('pfxNeedsUpload, scopeParallaxOffset, scopeParallaxChanged, rangefinderLabel, isHostileTarget, stepRangefinderTimer, stepSpring, vmSmooth, vmBump, wrapAngle, stepPostKick, postFringe, and isPostfxWanted govern particle performance, marksman scope dynamics, and spring physics', () => {
  // 1) pfxNeedsUpload
  assert.strictEqual(CORE.pfxNeedsUpload(0, 0), false);
  assert.strictEqual(CORE.pfxNeedsUpload(1, 0), true);
  assert.strictEqual(CORE.pfxNeedsUpload(0, 1), true);
  assert.strictEqual(CORE.pfxNeedsUpload(10, 5), true);
  assert.strictEqual(CORE.pfxNeedsUpload('invalid', NaN), false);

  // 2) scopeParallaxOffset & scopeParallaxChanged
  assert.strictEqual(CORE.SCOPE_PARALLAX_MAX, 40);
  assert.strictEqual(CORE.SCOPE_PARALLAX_SCALE, 900);
  assert.strictEqual(CORE.SCOPE_RANGE_MAX, 400);
  assert.strictEqual(CORE.SCOPE_RANGE_INTERVAL, 0.1);
  assert.strictEqual(CORE.POST_KICK_DECAY_RATE, 1.6);

  const pOut = { x: 0, y: 0, sx: '', sy: '' };
  CORE.scopeParallaxOffset(0.02, -0.01, false, 40, 900, pOut);
  assert.strictEqual(pOut.x, -18);
  assert.strictEqual(pOut.y, -9);
  assert.strictEqual(pOut.sx, '-18.0px');
  assert.strictEqual(pOut.sy, '-9.0px');

  // Clamping to bounds
  CORE.scopeParallaxOffset(0.2, 0.2, false, 40, 900, pOut);
  assert.strictEqual(pOut.x, -40);
  assert.strictEqual(pOut.y, 40);
  assert.strictEqual(pOut.sx, '-40.0px');
  assert.strictEqual(pOut.sy, '40.0px');

  // Reduced motion zeroes parallax
  CORE.scopeParallaxOffset(0.02, -0.01, true, 40, 900, pOut);
  assert.strictEqual(pOut.x, 0);
  assert.strictEqual(pOut.y, 0);
  assert.strictEqual(pOut.sx, '0.0px');
  assert.strictEqual(pOut.sy, '0.0px');

  assert.strictEqual(CORE.scopeParallaxChanged(null, null, '0.0px', '0.0px'), true);
  assert.strictEqual(CORE.scopeParallaxChanged('0.0px', '0.0px', '0.0px', '0.0px'), false);
  assert.strictEqual(CORE.scopeParallaxChanged('0.0px', '0.0px', '1.0px', '0.0px'), true);
  assert.strictEqual(CORE.scopeParallaxChanged('0.0px', '0.0px', '0.0px', '-1.0px'), true);

  // 3) rangefinderLabel & isHostileTarget
  assert.strictEqual(CORE.rangefinderLabel(Infinity, false), 'RNG ---');
  assert.strictEqual(CORE.rangefinderLabel(NaN, false), 'RNG ---');
  assert.strictEqual(CORE.rangefinderLabel(12.3, false), 'RNG 12m');
  assert.strictEqual(CORE.rangefinderLabel(12.3, true), 'TGT 12m');
  assert.strictEqual(CORE.rangefinderLabel(45.8, true), 'TGT 46m');

  assert.strictEqual(CORE.isHostileTarget(10, 15, 0.5), true);
  assert.strictEqual(CORE.isHostileTarget(15.2, 15, 0.5), true);
  assert.strictEqual(CORE.isHostileTarget(15.8, 15, 0.5), false);
  assert.strictEqual(CORE.isHostileTarget(Infinity, 15, 0.5), false);

  // 4) stepRangefinderTimer
  const t1 = CORE.stepRangefinderTimer(0.1, 0.04, 0.1);
  assert.strictEqual(t1.ready, false);
  assert.ok(Math.abs(t1.timer - 0.06) < 1e-4);
  const t2 = CORE.stepRangefinderTimer(0.02, 0.04, 0.1);
  assert.strictEqual(t2.ready, true);
  assert.strictEqual(t2.timer, 0.1);

  // 5) stepSpring
  const sOut = [0, 0];
  CORE.stepSpring(0, 0, 1, 90, 11, 0.05, sOut);
  assert.ok(sOut[0] > 0 && sOut[0] < 1, 'displaces toward target');
  assert.ok(sOut[1] > 0, 'velocity increases toward target');
  // Equilibrium test: at target with 0 vel, stays at target
  CORE.stepSpring(1, 0, 1, 90, 11, 0.05, sOut);
  assert.ok(Math.abs(sOut[0] - 1) < 1e-4);
  assert.ok(Math.abs(sOut[1]) < 1e-4);
  // Stiff stability: zero dt or NaN fallback
  CORE.stepSpring(NaN, NaN, 2, 90, 11, 0.05, sOut);
  assert.strictEqual(sOut[0], 2);
  assert.strictEqual(sOut[1], 0);

  // 6) vmSmooth & vmBump
  assert.strictEqual(CORE.vmSmooth(0, 1, 0), 0);
  assert.strictEqual(CORE.vmSmooth(0, 1, 1), 1);
  assert.strictEqual(CORE.vmSmooth(0, 1, 0.5), 0.5);
  assert.strictEqual(CORE.vmSmooth(0, 1, -1), 0);
  assert.strictEqual(CORE.vmSmooth(0, 1, 2), 1);
  assert.strictEqual(CORE.vmSmooth(1, 1, 1), 1);

  assert.strictEqual(CORE.vmBump(0, 1, 0), 0);
  assert.strictEqual(CORE.vmBump(0, 1, 1), 0);
  assert.strictEqual(CORE.vmBump(0, 1, 0.5), 1);
  assert.strictEqual(CORE.vmBump(0, 1, -0.2), 0);
  assert.strictEqual(CORE.vmBump(0, 1, 1.2), 0);
  assert.strictEqual(CORE.vmBump(1, 1, 1), 0);

  // 7) wrapAngle
  assert.strictEqual(CORE.wrapAngle(0), 0);
  assert.ok(Math.abs(CORE.wrapAngle(Math.PI * 3) - Math.PI) < 1e-4);
  assert.ok(Math.abs(CORE.wrapAngle(-Math.PI * 3) + Math.PI) < 1e-4);
  assert.ok(Math.abs(CORE.wrapAngle(Math.PI * 0.5) - Math.PI * 0.5) < 1e-4);

  // 8) stepPostKick & postFringe
  assert.ok(Math.abs(CORE.stepPostKick(1.0, 0.05, 1.6) - (1.0 - 0.05 * 1.6)) < 1e-4);
  assert.strictEqual(CORE.stepPostKick(0.05, 0.1, 1.6), 0);
  assert.strictEqual(CORE.postFringe(0.8, false), 0.8);
  assert.strictEqual(CORE.postFringe(0.8, true), 0);

  // 9) isPostfxWanted
  assert.strictEqual(CORE.isPostfxWanted('low', false), false);
  assert.strictEqual(CORE.isPostfxWanted('low', true), false);
  assert.strictEqual(CORE.isPostfxWanted('medium', false), true);
  assert.strictEqual(CORE.isPostfxWanted('high', false), true);
  assert.strictEqual(CORE.isPostfxWanted('medium', true), false);
  assert.strictEqual(CORE.isPostfxWanted('high', true), true);
});


test('buy prompt change gating, minimap/compass canvas rules, ragdoll sink lifecycle, and procedural enemy pose kinematics govern frame performance', () => {
  // 1) Buy prompt helpers
  assert.strictEqual(CORE.BUY_PROMPT_DEFAULT_COLOR, '#ffd24a');
  assert.strictEqual(CORE.BUY_PROMPT_DIM_COLOR, 'rgba(255,255,255,.55)');
  assert.strictEqual(CORE.buyPromptColor(false), '#ffd24a');
  assert.strictEqual(CORE.buyPromptColor(true), 'rgba(255,255,255,.55)');
  assert.strictEqual(CORE.buyPromptLabel('M4', 500, '[F] '), '[F] M4  ·  500 CR');
  assert.strictEqual(CORE.buyPromptLabel('PLATES — FULL', 0, ''), 'PLATES — FULL');
  assert.strictEqual(CORE.buyPromptFillPct(0.5, 2.0), 25);
  assert.strictEqual(CORE.buyPromptFillPct(2.5, 2.0), 100);
  assert.strictEqual(CORE.buyPromptFillPct(-0.5, 2.0), 0);

  const bpState = { visible: false, text: '', fillPct: 0, dim: false };
  assert.strictEqual(CORE.buyPromptChanged(bpState, false, '', 0, false), false);
  assert.strictEqual(CORE.buyPromptChanged(bpState, true, 'TEST', 0, false), true);
  CORE.syncBuyPromptState(bpState, true, 'TEST', 50, true);
  assert.strictEqual(bpState.visible, true);
  assert.strictEqual(bpState.text, 'TEST');
  assert.strictEqual(bpState.fillPct, 50);
  assert.strictEqual(bpState.dim, true);
  assert.strictEqual(CORE.buyPromptChanged(bpState, true, 'TEST', 50, true), false);
  assert.strictEqual(CORE.buyPromptChanged(bpState, true, 'TEST', 60, true), true);

  // 2) Minimap and compass gating & projection
  assert.strictEqual(CORE.COMPASS_YAW_THRESHOLD, 0.002);
  assert.strictEqual(CORE.compassNeedsRedraw(null, 1.0), true);
  assert.strictEqual(CORE.compassNeedsRedraw(1.0, 1.0), false);
  assert.strictEqual(CORE.compassNeedsRedraw(1.0, 1.001), false);
  assert.strictEqual(CORE.compassNeedsRedraw(1.0, 1.003), true);

  const scale = CORE.minimapScale(75, 90, 8);
  assert.ok(Math.abs(scale - (75 / 53)) < 1e-4);

  const detectNorm = CORE.minimapDetectRadiusSq(false, 75, 26, scale);
  const detectUav = CORE.minimapDetectRadiusSq(true, 75, 26, scale);
  assert.strictEqual(detectUav, 75 * 75);
  assert.ok(detectNorm < detectUav);

  const blip = CORE.minimapBlipOffset(10, 20, 5, 10, 2);
  assert.strictEqual(blip.x, 10);
  assert.strictEqual(blip.z, 20);
  assert.strictEqual(CORE.isMinimapBlipVisible(10, 20, 500), true);
  assert.strictEqual(CORE.isMinimapBlipVisible(10, 20, 400), false);

  assert.strictEqual(CORE.minimapEnemyRadius(0), 3);
  assert.strictEqual(CORE.minimapEnemyRadius(1), 3);
  assert.strictEqual(CORE.minimapEnemyRadius(2), 4);
  assert.strictEqual(CORE.minimapEnemyRadius(3), 4);
  assert.strictEqual(CORE.minimapEnemyRadius(4), 2.5);

  assert.strictEqual(CORE.compassTickAngle(350, 20), 10);
  assert.strictEqual(CORE.compassSnapAngle(12, 5), 10);
  assert.strictEqual(CORE.compassSnapAngle(13, 5), 15);
  assert.strictEqual(CORE.compassTickVisible(40, 45), true);
  assert.strictEqual(CORE.compassTickVisible(50, 45), false);
  assert.strictEqual(CORE.compassTickStyle(true), 'rgba(255,255,255,0.9)');
  assert.strictEqual(CORE.compassTickStyle(false), 'rgba(255,255,255,0.45)');

  // 3) Ragdoll sink & disposal lifecycle
  assert.strictEqual(CORE.RAGDOLL_SINK_DELAY, 3.5);
  assert.strictEqual(CORE.RAGDOLL_SINK_RATE, 0.6);
  assert.strictEqual(CORE.RAGDOLL_SINK_MAX, 1.6);
  assert.strictEqual(CORE.RAGDOLL_DROP_SCALE, 0.02);

  assert.strictEqual(CORE.isRagdollSinkReady(false, 5.0), false);
  assert.strictEqual(CORE.isRagdollSinkReady(true, 3.0), false);
  assert.strictEqual(CORE.isRagdollSinkReady(true, 3.6), true);

  const sunk1 = CORE.stepRagdollSink(0, 0.5);
  assert.ok(Math.abs(sunk1 - 0.3) < 1e-4);
  assert.ok(Math.abs(CORE.ragdollDropOffsetY(sunk1) - 0.006) < 1e-4);
  assert.strictEqual(CORE.isRagdollExpired(sunk1), false);
  assert.strictEqual(CORE.isRagdollExpired(1.7), true);

  // 4) Procedural enemy animation kinematics
  assert.strictEqual(CORE.ENEMY_PROC_WALK_THRESHOLD, 0.3);
  assert.strictEqual(CORE.ENEMY_PROC_BASE_FREQ, 9);
  assert.strictEqual(CORE.enemyProcWalkSpeed(0.2, 0), 0);
  const runnerSpd = CORE.enemyProcWalkSpeed(3.2, 0);
  const gruntSpd = CORE.enemyProcWalkSpeed(3.2, 1);
  assert.ok(Math.abs(runnerSpd - 13.5) < 1e-4);
  assert.ok(Math.abs(gruntSpd - 9.0) < 1e-4);

  const phaseNext = CORE.stepEnemyProcWalkPhase(1.0, 10, 0.05);
  assert.ok(Math.abs(phaseNext - 1.5) < 1e-4);

  const idleSwing = CORE.enemyProcLimbSwing(Math.PI / 2, false);
  const walkSwing = CORE.enemyProcLimbSwing(Math.PI / 2, true);
  assert.ok(Math.abs(idleSwing - 0.06) < 1e-4);
  assert.ok(Math.abs(walkSwing - 0.55) < 1e-4);

  const pitch = CORE.enemyProcPitchTrack(2.0, 0.0, 5.0);
  assert.ok(pitch > 0);

  const poseOut = { legLRotX: 0, legRRotX: 0, armLRotX: 0, armRRotX: 0, bodyRotX: 0, bodyPosY: 0, moving: false };
  const poseRes = CORE.enemyProcPose(Math.PI / 2, 3.2, 1, 5.0, 1.5, 0.0, poseOut);
  assert.strictEqual(poseRes, poseOut);
  assert.strictEqual(poseOut.moving, true);
  assert.ok(poseOut.legLRotX > 0);
  assert.ok(poseOut.legRRotX < 0);
  assert.ok(poseOut.armLRotX < 0);
});


test('ballistic decal scaling and lifecycle, viewmodel muzzle flash dynamics, and tracer kinematics visual rules', () => {
  // 1) Decal constants & bounds
  assert.strictEqual(CORE.DECAL_MAX, 48);
  assert.strictEqual(CORE.DECAL_LIFETIME, 25);
  assert.strictEqual(CORE.DECAL_FADE_DURATION, 3.5);
  assert.strictEqual(CORE.DECAL_BASE_RADIUS, 0.075);
  assert.strictEqual(CORE.DECAL_STANDOFF, 0.012);
  assert.strictEqual(CORE.MUZZLE_FLASH_SUPPRESSED_SCALE, 0.22);
  assert.strictEqual(CORE.TRACER_LIFETIME, 0.065);

  // 2) Decal caliber scaling
  assert.strictEqual(CORE.decalCaliberScale('SMG'), 0.72);
  assert.strictEqual(CORE.decalCaliberScale('AR'), 1.0);
  assert.strictEqual(CORE.decalCaliberScale('BR'), 1.25);
  assert.strictEqual(CORE.decalCaliberScale('SR'), 1.5);
  assert.strictEqual(CORE.decalCaliberScale('UNKNOWN'), 1.0);

  // 3) Decal surface multipliers
  assert.strictEqual(CORE.decalSurfaceMultiplier('glass'), 1.25);
  assert.strictEqual(CORE.decalSurfaceMultiplier('wood'), 1.1);
  assert.strictEqual(CORE.decalSurfaceMultiplier('metal'), 0.82);
  assert.strictEqual(CORE.decalSurfaceMultiplier('concrete'), 1.0);
  assert.strictEqual(CORE.decalSurfaceMultiplier('brick'), 1.0);

  // 4) Decal scale combining caliber, surface, and despawn decay
  const arConcreteFull = CORE.decalScale('AR', 'concrete', 25, 25, 3.5);
  assert.strictEqual(arConcreteFull, 1.0);

  const smgGlassFull = CORE.decalScale('SMG', 'glass', 25, 25, 3.5);
  assert.ok(Math.abs(smgGlassFull - (0.72 * 1.25)) < 1e-4);

  const srMetalFull = CORE.decalScale('SR', 'metal', 25, 25, 3.5);
  assert.ok(Math.abs(srMetalFull - (1.5 * 0.82)) < 1e-4);

  // Fade decay during final 3.5s
  const arFadeHalf = CORE.decalScale('AR', 'concrete', 1.75, 25, 3.5);
  assert.ok(arFadeHalf < 1.0 && arFadeHalf > 0.001);

  const arZeroLife = CORE.decalScale('AR', 'concrete', 0, 25, 3.5);
  assert.strictEqual(arZeroLife, 0.001);

  // 5) Decal rotation angle & lifecycle stepping
  assert.strictEqual(CORE.decalRotationAngle(0), 0);
  assert.ok(Math.abs(CORE.decalRotationAngle(0.5) - Math.PI) < 1e-4);
  assert.ok(Math.abs(CORE.decalRotationAngle(1.5) - Math.PI) < 1e-4);

  assert.strictEqual(CORE.stepDecalLife(25, 1.0), 24.0);
  assert.strictEqual(CORE.stepDecalLife(0.5, 1.0), 0);
  assert.strictEqual(CORE.isDecalExpired(24), false);
  assert.strictEqual(CORE.isDecalExpired(0), true);
  assert.strictEqual(CORE.isDecalExpired(-1), true);

  // 6) Muzzle flash rotation and archetype base scale
  assert.strictEqual(CORE.muzzleFlashRotation(0), 0);
  assert.ok(Math.abs(CORE.muzzleFlashRotation(0.5) - Math.PI * 0.5) < 1e-4);

  const smgFlash = CORE.muzzleFlashBaseScale('SMG', false, 0.5, 0.5);
  assert.ok(Math.abs(smgFlash.k - (0.65 + 0.5 * 0.25)) < 1e-4);
  assert.ok(Math.abs(smgFlash.z - (0.60 + 0.5 * 0.30)) < 1e-4);

  const srFlash = CORE.muzzleFlashBaseScale('SR', false, 0, 0);
  assert.strictEqual(srFlash.k, 1.50);
  assert.strictEqual(srFlash.z, 1.40);

  const suppFlash = CORE.muzzleFlashBaseScale('AR', true, 0.5, 0.5);
  assert.ok(suppFlash.k < 0.3 && suppFlash.z < 0.3);

  // 7) Dynamic muzzle flash collapse during decay
  const msPeak = CORE.stepMuzzleFlashScale(1.0, 1.0, 1.0);
  assert.strictEqual(msPeak.x, 1.0);
  assert.strictEqual(msPeak.z, 1.0);

  const msMid = CORE.stepMuzzleFlashScale(1.0, 1.0, 0.5);
  assert.ok(Math.abs(msMid.x - 0.625) < 1e-4);
  assert.ok(Math.abs(msMid.z - 0.55) < 1e-4);

  const msZero = CORE.stepMuzzleFlashScale(1.0, 1.0, 0);
  assert.strictEqual(msZero.x, 0);
  assert.strictEqual(msZero.z, 0);

  // 8) Ballistic tracer thickness taper and palette
  assert.strictEqual(CORE.tracerThicknessScale(0.065, 0.065), 1.0);
  assert.ok(Math.abs(CORE.tracerThicknessScale(0.0325, 0.065) - 0.5) < 1e-4);
  assert.strictEqual(CORE.tracerThicknessScale(0, 0.065), 0.1);
  assert.strictEqual(CORE.tracerColor(false), 0xffe9a0);
  assert.strictEqual(CORE.tracerColor(true), 0xff8844);
});


test('zero-alloc recoil absorption and patterns, collision relevance pruning, movement velocity synthesis, and HUD canvas throttling rules', () => {
  // 1) Horizontal collision relevance pruning
  // Feet at 0, head at 1.8, step height 0.60
  // Slabs above head (> 2.0) are irrelevant
  assert.strictEqual(CORE.isColliderRelevantXZ(2.1, 4.0, 0, 1.8, 0.6), false);
  // Curbs below step height (<= 0.60) are stepped over vertically
  assert.strictEqual(CORE.isColliderRelevantXZ(0, 0.5, 0, 1.8, 0.6), false);
  // Standing above slab (feet >= max.y - 0.001)
  assert.strictEqual(CORE.isColliderRelevantXZ(-2.0, 0.0, 0, 1.8, 0.6), false);
  // Obstacle intersecting player torso/legs is relevant
  assert.strictEqual(CORE.isColliderRelevantXZ(0, 2.5, 0, 1.8, 0.6), true);
  assert.strictEqual(CORE.isColliderRelevantXZ(0.5, 1.5, 0, 1.8, 0.6), true);
  // Graceful handling of invalid inputs
  assert.strictEqual(CORE.isColliderRelevantXZ(NaN, 1.0, 0, 1.8, 0.6), false);
  assert.strictEqual(CORE.isColliderRelevantXZ(0, NaN, 0, 1.8, 0.6), false);

  // 2) Zero-alloc recoil pattern lookup
  const outRk = { x: 0, y: 0 };
  const retRk = CORE.recoilAt('ar', 0, 0, 0, outRk);
  assert.strictEqual(retRk, outRk, 'mutates and returns provided out object');
  assert.ok(typeof retRk.x === 'number' && typeof retRk.y === 'number');
  const allocRk = CORE.recoilAt('ar', 0, 0, 0);
  assert.strictEqual(allocRk.x, retRk.x);
  assert.strictEqual(allocRk.y, retRk.y);

  // 3) Zero-alloc recoil absorption
  const outAbs = { offset: 0, delta: 0 };
  // Counter-input against recoil offset
  const retAbs = CORE.absorbRecoil(0.05, -0.02, outAbs);
  assert.strictEqual(retAbs, outAbs, 'mutates and returns out object');
  assert.strictEqual(Math.round(outAbs.offset * 1000) / 1000, 0.03);
  assert.strictEqual(outAbs.delta, 0);
  // Full counter-input overshoot passes remaining delta
  CORE.absorbRecoil(0.02, -0.05, outAbs);
  assert.strictEqual(outAbs.offset, 0);
  assert.strictEqual(Math.round(outAbs.delta * 1000) / 1000, -0.03);
  // Backward compatibility when out omitted
  const noOutAbs = CORE.absorbRecoil(0.05, -0.02);
  assert.strictEqual(Math.round(noOutAbs.offset * 1000) / 1000, 0.03);
  assert.strictEqual(noOutAbs.delta, 0);

  // 4) Locomotion movement target velocity synthesis
  const outVel = { x: 0, z: 0 };
  // Forward along yaw=0 (toward -Z in three.js coordinate system)
  const retVel = CORE.movementTargetVelocity(0, 1, 0, 6.0, outVel);
  assert.strictEqual(retVel, outVel, 'mutates and returns out object');
  assert.ok(Math.abs(outVel.x) < 1e-4);
  assert.ok(Math.abs(outVel.z - (-6.0)) < 1e-4);
  // Strafe right along yaw=0 (toward +X)
  CORE.movementTargetVelocity(1, 0, 0, 6.0, outVel);
  assert.ok(Math.abs(outVel.x - 6.0) < 1e-4);
  assert.ok(Math.abs(outVel.z) < 1e-4);

  // 5) HUD canvas redraw throttling and quick-flick responsiveness
  assert.strictEqual(CORE.HUD_REDRAW_INTERVAL, 0.05);
  assert.strictEqual(CORE.HUD_FLICK_YAW_THRESHOLD, 0.15);
  assert.strictEqual(CORE.HUD_FLICK_COOLDOWN, 0.12);
  // Redraw when base interval elapsed (20 Hz)
  assert.strictEqual(CORE.shouldRedrawHudCanvas(0.051, 0.01, 1.0), true);
  // Suppress redraw when not enough time has elapsed and no flick
  assert.strictEqual(CORE.shouldRedrawHudCanvas(0.02, 0.05, 1.0), false);
  // Quick flick (yaw delta > 0.15 rads) forces redraw if flick cooldown elapsed
  assert.strictEqual(CORE.shouldRedrawHudCanvas(0.01, 0.20, 0.15), true);
  // Quick flick throttled if recent flick already triggered within cooldown
  assert.strictEqual(CORE.shouldRedrawHudCanvas(0.01, 0.20, 0.05), false);

  // 6) Alive enemy counting and hostile labels
  const testEnemies = [
    { dead: false },
    { dead: true },
    { dead: false },
    null,
    { dead: false }
  ];
  assert.strictEqual(CORE.countAliveEnemies(testEnemies), 3);
  assert.strictEqual(CORE.countAliveEnemies([]), 0);
  assert.strictEqual(CORE.countAliveEnemies(null), 0);
  assert.strictEqual(CORE.hostilesRemainingLabel(0), '0 HOSTILES');
  assert.strictEqual(CORE.hostilesRemainingLabel(1), '1 HOSTILE');
  assert.strictEqual(CORE.hostilesRemainingLabel(5), '5 HOSTILES');
  assert.strictEqual(CORE.hostilesRemainingLabel(8, true), 'NEXT WAVE · 8');
  assert.strictEqual(CORE.hostilesRemainingLabel(8, false), '8 HOSTILES');

  // 7) Optics FOV and narrow screen viewmodel offset
  assert.strictEqual(CORE.gunCameraFov(0, 'AR'), 58);
  assert.strictEqual(CORE.gunCameraFov(1, 'AR'), 46);
  assert.strictEqual(CORE.gunCameraFov(1, 'SR'), 40);
  // Narrow aspect ratio adjustment
  const wideOffset = CORE.viewmodelNarrowOffset(1.77, 0.2, 1.0);
  assert.strictEqual(wideOffset, 0);
  const narrowOffset = CORE.viewmodelNarrowOffset(0.75, 0.2, 1.0);
  assert.ok(narrowOffset > 0, 'pulls viewmodel toward center on narrow aspect');
  assert.strictEqual(CORE.viewmodelNarrowOffset(0.75, 0.2, 0), 0, 'hipK=0 gives zero offset');
});


test('ballistic tracer & impact lifecycle, sentry kinematics, and thermite burn rules govern battlefield VFX and scorestreak performance', () => {
  // 1) Constants
  assert.strictEqual(CORE.SENTRY_AIM_Y_OFFSET, 1.1);
  assert.strictEqual(CORE.BURN_TICK_INTERVAL, 0.25);

  // 2) Tracer lifecycle stepping and expiration
  assert.strictEqual(CORE.stepTracerLife(0.065, 0.02), 0.045);
  assert.strictEqual(CORE.stepTracerLife(0.01, 0.02), 0);
  assert.strictEqual(CORE.stepTracerLife(0, 0.01), 0);
  assert.strictEqual(CORE.stepTracerLife(-0.5, 0.01), 0);
  assert.strictEqual(CORE.stepTracerLife(NaN, 0.01), 0);
  assert.strictEqual(CORE.isTracerExpired(0.045), false);
  assert.strictEqual(CORE.isTracerExpired(0), true);
  assert.strictEqual(CORE.isTracerExpired(-0.01), true);
  assert.strictEqual(CORE.isTracerExpired(NaN), true);

  // 3) Impact lifecycle stepping and expiration
  assert.strictEqual(CORE.stepImpactLife(0.25, 0.05), 0.20);
  assert.strictEqual(CORE.stepImpactLife(0.02, 0.05), 0);
  assert.strictEqual(CORE.stepImpactLife(0, 0.05), 0);
  assert.strictEqual(CORE.stepImpactLife(NaN, 0.05), 0);
  assert.strictEqual(CORE.isImpactExpired(0.15), false);
  assert.strictEqual(CORE.isImpactExpired(0), true);
  assert.strictEqual(CORE.isImpactExpired(-0.05), true);
  assert.strictEqual(CORE.isImpactExpired(NaN), true);

  // 4) Sentry kinematics: target yaw, timer stepping, and aim target elevation
  assert.ok(Math.abs(CORE.sentryTargetYaw(0, 10) - (0 + Math.PI)) < 1e-4);
  assert.ok(Math.abs(CORE.sentryTargetYaw(10, 0) - (Math.PI / 2 + Math.PI)) < 1e-4);
  assert.ok(Math.abs(CORE.sentryTargetYaw(0, -10) - Math.PI * 2) < 1e-4);
  assert.strictEqual(CORE.wrapAngle(CORE.sentryTargetYaw(0, -10)), 0);
  assert.strictEqual(CORE.sentryTargetYaw(NaN, 0), Math.PI);

  const sentryTimerOut = { t: 0, cd: 0, expired: false, readyToFire: false };
  const sRes = CORE.stepSentryTimers(15.0, 0.08, 0.05, sentryTimerOut);
  assert.strictEqual(sRes, sentryTimerOut, 'stepSentryTimers mutates out object');
  assert.ok(Math.abs(sentryTimerOut.t - 14.95) < 1e-4);
  assert.ok(Math.abs(sentryTimerOut.cd - 0.03) < 1e-4);
  assert.strictEqual(sentryTimerOut.expired, false);
  assert.strictEqual(sentryTimerOut.readyToFire, false);

  CORE.stepSentryTimers(14.95, 0.03, 0.05, sentryTimerOut);
  assert.ok(Math.abs(sentryTimerOut.t - 14.90) < 1e-4);
  assert.ok(Math.abs(sentryTimerOut.cd - (-0.02)) < 1e-4);
  assert.strictEqual(sentryTimerOut.expired, false);
  assert.strictEqual(sentryTimerOut.readyToFire, true, 'ready to fire when cooldown <= 0');

  CORE.stepSentryTimers(0.02, 0.1, 0.05, sentryTimerOut);
  assert.strictEqual(sentryTimerOut.expired, true, 'expired when t <= 0');

  assert.strictEqual(CORE.sentryAimTargetY(0), 1.1);
  assert.strictEqual(CORE.sentryAimTargetY(1.5), 2.6);
  assert.strictEqual(CORE.sentryAimTargetY(0, 1.4), 1.4);
  assert.strictEqual(CORE.sentryAimTargetY(NaN), 1.1);

  // 5) Thermite burn tick damage and radius detection
  assert.strictEqual(CORE.burnTickDamage(40, 0.25), 10);
  assert.strictEqual(CORE.burnTickDamage(60, 0.25), 15);
  assert.strictEqual(CORE.burnTickDamage(40), 10, 'defaults to BURN_TICK_INTERVAL');
  assert.strictEqual(CORE.burnTickDamage(0, 0.25), 0);
  assert.strictEqual(CORE.burnTickDamage(NaN, 0.25), 0);

  assert.strictEqual(CORE.isPointInBurnRadius(0, 0, 1, 1, 3.2), true);
  assert.strictEqual(CORE.isPointInBurnRadius(0, 0, 4, 4, 3.2), false);
  assert.strictEqual(CORE.isPointInBurnRadius(0, 0, 0, 0, 3.2), true);
  assert.strictEqual(CORE.isPointInBurnRadius(0, 0, 1, 1, 0), false);
  assert.strictEqual(CORE.isPointInBurnRadius(0, 0, 1, 1, -1), false);
  assert.strictEqual(CORE.isPointInBurnRadius(NaN, 0, 1, 1, 3.2), false);
});


test('tactical minimap deployables, grenade danger ring, and thermite burn VFX visual rules (v112 visual polish)', () => {
  // 1) Grenade danger ring opacity: steady at base opacity early, then accelerates pulsing with higher opacity
  assert.strictEqual(CORE.grenadeDangerRingOpacity(0, 3.0), 0);
  assert.strictEqual(CORE.grenadeDangerRingOpacity(-1, 3.0), 0);
  assert.strictEqual(CORE.grenadeDangerRingOpacity('invalid', 3.0), 0);
  assert.strictEqual(CORE.grenadeDangerRingOpacity(2.5, 3.0), CORE.GRENADE_RING_BASE_OPACITY);

  const op1 = CORE.grenadeDangerRingOpacity(1.2, 3.0);
  const op2 = CORE.grenadeDangerRingOpacity(0.4, 3.0);
  const op3 = CORE.grenadeDangerRingOpacity(0.05, 3.0);
  assert.ok(op1 >= 0.12 && op1 <= CORE.GRENADE_RING_MAX_OPACITY, 'fuse 1.2 opacity in valid range');
  assert.ok(op2 >= 0.12 && op2 <= CORE.GRENADE_RING_MAX_OPACITY, 'fuse 0.4 opacity in valid range');
  assert.ok(op3 >= 0.12 && op3 <= CORE.GRENADE_RING_MAX_OPACITY, 'fuse 0.05 opacity in valid range');

  // 2) Thermite burn patch pulsing opacity & flame strength
  assert.strictEqual(CORE.burnPatchPulsingOpacity(0, 6.0, 0.5), 0);
  assert.strictEqual(CORE.burnPatchPulsingOpacity(-1, 6.0, 0.5), 0);
  const burnOp = CORE.burnPatchPulsingOpacity(5.0, 6.0, 0.5);
  assert.ok(burnOp > 0 && burnOp <= 0.6, 'burn patch opacity shimmers within range');

  assert.strictEqual(CORE.burnPatchFlameStrength(0, 6.0), 0);
  assert.strictEqual(CORE.burnPatchFlameStrength(6.0, 6.0), 1.0);
  assert.strictEqual(CORE.burnPatchFlameStrength(3.0, 6.0), 0.5);

  // 3) Minimap pickup color mapping
  assert.strictEqual(CORE.minimapPickupColor('ammo'), CORE.MINIMAP_PICKUP_AMMO_COLOR);
  assert.strictEqual(CORE.minimapPickupColor('med'), CORE.MINIMAP_PICKUP_MED_COLOR);
  assert.strictEqual(CORE.minimapPickupColor('power'), CORE.MINIMAP_PICKUP_POWER_COLOR);
  assert.strictEqual(CORE.minimapPickupColor('unknown'), CORE.MINIMAP_PICKUP_AMMO_COLOR);

  // 4) Pickup minimap pulse animation
  assert.strictEqual(CORE.pickupMinimapPulse(15.0, 9.0, 14.0, 2.2), 0, 'expired pickup has 0 radius');
  assert.strictEqual(CORE.pickupMinimapPulse(5.0, 9.0, 14.0, 2.2), 2.2, 'stable pickup before blinkStart has base radius');
  const pulsingR = CORE.pickupMinimapPulse(11.0, 9.0, 14.0, 2.2);
  assert.ok(pulsingR >= 2.2 * 0.5 && pulsingR <= 2.2 * 1.5, 'pulsing pickup radius within expected range');

  // 5) Sentry minimap pointer needle calculation
  const sOut = { x: 0, z: 0 };
  const sRes = CORE.sentryMinimapPointer(50, 40, 0, 5.5, sOut);
  assert.strictEqual(sRes, sOut, 'sentryMinimapPointer mutates out parameter');
  assert.ok(Math.abs(sOut.x - 50) < 1e-4);
  assert.ok(Math.abs(sOut.z - 34.5) < 1e-4, 'yaw 0 points upward (negative z)');

  CORE.sentryMinimapPointer(50, 40, Math.PI / 2, 5.5, sOut);
  assert.ok(Math.abs(sOut.x - 44.5) < 1e-4, 'yaw PI/2 points leftward (negative x)');
  assert.ok(Math.abs(sOut.z - 40) < 1e-4);
});


test('zero-alloc raycast hit pooling, medkit output mutation, GPU particle update throttling, and ammo relief counting (v115 perf win)', () => {
  // 1) GPU particle layer update throttling
  assert.strictEqual(CORE.shouldUpdatePfxLayer(5, 0, false), true, 'active particles require update');
  assert.strictEqual(CORE.shouldUpdatePfxLayer(0, 5, false), true, 'previous alive particles require decay update');
  assert.strictEqual(CORE.shouldUpdatePfxLayer(0, 0, true), true, 'newly emitted particles require first update');
  assert.strictEqual(CORE.shouldUpdatePfxLayer(0, 0, false), false, 'no active particles bypasses 2600 loop iterations');
  assert.strictEqual(CORE.shouldUpdatePfxLayer(undefined, null, false), false, 'defensive input fallback');

  // 2) Grenade LOS obstacle filter predicate
  assert.strictEqual(CORE.isGrenadeLosBlocker(false, false, false, false, false), true, 'physical obstacle blocks LOS');
  assert.strictEqual(CORE.isGrenadeLosBlocker(true, false, false, false, false), false, 'ground does not block');
  assert.strictEqual(CORE.isGrenadeLosBlocker(false, true, false, false, false), false, 'vfx does not block');
  assert.strictEqual(CORE.isGrenadeLosBlocker(false, false, true, false, false), false, 'gun does not block');
  assert.strictEqual(CORE.isGrenadeLosBlocker(false, false, false, true, false), false, 'sky does not block');
  assert.strictEqual(CORE.isGrenadeLosBlocker(false, false, false, false, true), false, 'pickup does not block');

  // 3) Enemy to player normalized horizontal direction
  const dirOut = { x: 0, z: 0 };
  const res = CORE.enemyToPlayerDir(6, 8, 10, dirOut);
  assert.strictEqual(res, dirOut, 'mutates provided out object');
  assert.ok(Math.abs(dirOut.x - 0.6) < 1e-6);
  assert.ok(Math.abs(dirOut.z - 0.8) < 1e-6);

  CORE.enemyToPlayerDir(0, 0, 0, dirOut);
  assert.strictEqual(dirOut.x, 0);
  assert.strictEqual(dirOut.z, 0);

  // Without passing dist, calculates hypot internally
  const resAuto = CORE.enemyToPlayerDir(3, 4, undefined, dirOut);
  assert.ok(Math.abs(resAuto.x - 0.6) < 1e-6);
  assert.ok(Math.abs(resAuto.z - 0.8) < 1e-6);

  // 4) Medkit pickup restore with zero-alloc out object
  const medOut = { health: 0, armor: 0 };
  const medRes = CORE.medkitPickupRestore(40, 100, 10, 50, 1.0, medOut);
  assert.strictEqual(medRes, medOut, 'medkitPickupRestore mutates out parameter');
  assert.strictEqual(medOut.health, 75, 'heals 35 base health (40 + 35 = 75)');
  assert.strictEqual(medOut.armor, 25, 'heals 15 base armor (10 + 15 = 25)');

  // Backward compatibility: calling without out returns fresh object
  const legacyRes = CORE.medkitPickupRestore(40, 100, 10, 50, 1.0);
  assert.deepStrictEqual(legacyRes, { health: 75, armor: 25 });

  // 5) Total player rounds and hasPlayerRounds
  const wState = [
    { ammo: 30, reserve: 90 },
    { ammo: 10, reserve: 20 },
    null
  ];
  const weaponsOwned = [0, 1, -1];
  assert.strictEqual(CORE.totalPlayerRounds(wState, weaponsOwned), 150);
  assert.strictEqual(CORE.hasPlayerRounds(wState, weaponsOwned), true);

  const dryState = [
    { ammo: 0, reserve: 0 },
    { ammo: 0, reserve: 0 }
  ];
  assert.strictEqual(CORE.totalPlayerRounds(dryState, [0, 1]), 0);
  assert.strictEqual(CORE.hasPlayerRounds(dryState, [0, 1]), false);

  // Defensive input handling
  assert.strictEqual(CORE.totalPlayerRounds(null, null), 0);
  assert.strictEqual(CORE.hasPlayerRounds(null, null), false);
});


test('persistent blast scorch decals, shockwave expansion, and enemy muzzle light visual polish rules (v117 visual polish)', () => {
  // Scorch constants
  assert.strictEqual(CORE.SCORCH_MAX, 16);
  assert.strictEqual(CORE.SCORCH_LIFETIME, 24.0);
  assert.strictEqual(CORE.SCORCH_FADE_DURATION, 4.0);
  assert.strictEqual(CORE.SCORCH_BASE_RADIUS, 2.5);
  assert.strictEqual(CORE.SCORCH_BASE_OPACITY, 0.88);
  assert.strictEqual(CORE.SCORCH_STANDOFF, 0.016);
  assert.strictEqual(CORE.SCORCH_EXPANSION_DURATION, 0.10);

  // Scorch scaling: base, damage scaling, and bounds
  const standardScale = CORE.scorchScale(1.0, 0.5);
  assert.strictEqual(standardScale, 2.5);
  const thermiteScale = CORE.scorchScale(0.45, 0.5);
  assert.strictEqual(thermiteScale, 2.5 * 0.65);
  const airstrikeScale = CORE.scorchScale(1.4, 0.5);
  assert.strictEqual(airstrikeScale, 2.5 * 1.4);
  const clampedMaxScale = CORE.scorchScale(2.5, 0.5);
  assert.strictEqual(clampedMaxScale, 2.5 * 1.6);
  assert.strictEqual(CORE.scorchScale(1.0, 0.0), 2.5 * 0.9);
  assert.strictEqual(CORE.scorchScale(1.0, 1.0), 2.5 * 1.1);
  assert.strictEqual(CORE.scorchScale(null, null), 2.5);
  assert.strictEqual(CORE.scorchScale(NaN, NaN), 2.5);

  // Dynamic shockwave expansion: from 45% at t=0 to 100% at t=duration
  const initExp = CORE.scorchScaleProgress(2.5, 0, 0.10);
  assert.strictEqual(initExp, 2.5 * 0.45);
  const midExp = CORE.scorchScaleProgress(2.5, 0.05, 0.10);
  assert.ok(Math.abs(midExp - 2.5 * 0.8625) < 1e-5);
  const endExp = CORE.scorchScaleProgress(2.5, 0.10, 0.10);
  assert.strictEqual(endExp, 2.5);
  const postExp = CORE.scorchScaleProgress(2.5, 0.25, 0.10);
  assert.strictEqual(postExp, 2.5);
  assert.strictEqual(CORE.scorchScaleProgress(2.5, -1, 0.10), 2.5 * 0.45);
  assert.strictEqual(CORE.scorchScaleProgress(null, null, null), 2.5);

  // Scorch opacity: full opacity before fade window, smooth ease-out decay during fade
  assert.strictEqual(CORE.scorchOpacity(24.0, 4.0, 0.88), 0.88);
  assert.strictEqual(CORE.scorchOpacity(4.0, 4.0, 0.88), 0.88);
  assert.ok(Math.abs(CORE.scorchOpacity(2.0, 4.0, 0.88) - 0.22) < 1e-5);
  assert.ok(Math.abs(CORE.scorchOpacity(1.0, 4.0, 0.88) - 0.055) < 1e-5);
  assert.strictEqual(CORE.scorchOpacity(0, 4.0, 0.88), 0);
  assert.strictEqual(CORE.scorchOpacity(-0.5, 4.0, 0.88), 0);
  assert.strictEqual(CORE.scorchOpacity(NaN, 4.0, 0.88), 0);

  // Scorch lifecycle stepping & expiration
  assert.strictEqual(CORE.stepScorchLife(24.0, 0.5), 23.5);
  assert.strictEqual(CORE.stepScorchLife(0.2, 0.5), 0);
  assert.strictEqual(CORE.stepScorchLife(null, 0.5), 0);
  assert.strictEqual(CORE.isScorchExpired(24.0), false);
  assert.strictEqual(CORE.isScorchExpired(0.01), false);
  assert.strictEqual(CORE.isScorchExpired(0), true);
  assert.strictEqual(CORE.isScorchExpired(-0.1), true);
  assert.strictEqual(CORE.isScorchExpired(NaN), true);

  // Scorch rotation & elevation
  assert.strictEqual(CORE.scorchRotation(0), 0);
  assert.strictEqual(CORE.scorchRotation(0.5), Math.PI);
  assert.strictEqual(CORE.scorchRotation(1.0), 0);
  assert.strictEqual(CORE.scorchElevation(0.5, 0, 0.016), 0.016);
  assert.strictEqual(CORE.scorchElevation(3.5, 3.2, 0.016), 3.216);
  assert.strictEqual(CORE.scorchElevation(0.2, null, 0.016), 0.016);

  // Enemy muzzle flash lighting constants & parameters
  assert.strictEqual(CORE.ENEMY_MUZZLE_LIGHT_COLOR, 0xff9944);
  assert.strictEqual(CORE.ENEMY_MUZZLE_LIGHT_INTENSITY, 3.2);
  assert.strictEqual(CORE.ENEMY_MUZZLE_LIGHT_ELITE_INTENSITY, 4.5);
  assert.strictEqual(CORE.ENEMY_MUZZLE_LIGHT_DIST, 9.0);
  assert.strictEqual(CORE.ENEMY_MUZZLE_LIGHT_DUR, 0.08);

  const stdLight = CORE.enemyMuzzleLightParams(false);
  assert.strictEqual(stdLight.color, 0xff9944);
  assert.strictEqual(stdLight.intensity, 3.2);
  assert.strictEqual(stdLight.distance, 9.0);
  assert.strictEqual(stdLight.duration, 0.08);

  const eliteLight = CORE.enemyMuzzleLightParams(true);
  assert.strictEqual(eliteLight.color, 0xff9944);
  assert.strictEqual(eliteLight.intensity, 4.5);
  assert.strictEqual(eliteLight.distance, 11.0);
  assert.strictEqual(eliteLight.duration, 0.08);
});


test('flashlight falloff, particle perspective, sentry rangefinding, shadow caster pooling & pickup opacity perf rules (v120 perf win)', () => {
  // 1. Constants
  assert.strictEqual(CORE.FLASH_LIGHT_DECAY_EXPONENT, 2);
  assert.strictEqual(CORE.SENTRY_TARGET_ACQUIRE_EPSILON, 1e-4);

  // 2. stepFlashLightLife
  assert.strictEqual(CORE.stepFlashLightLife(1.0, 0.25), 0.75);
  assert.strictEqual(CORE.stepFlashLightLife(0.1, 0.5), 0);
  assert.strictEqual(CORE.stepFlashLightLife(0, 0.1), 0);
  assert.strictEqual(CORE.stepFlashLightLife(null, 0.1), 0);

  // 3. flashLightIntensity
  assert.strictEqual(CORE.flashLightIntensity(1.0, 1.0, 10.0), 10.0);
  assert.ok(Math.abs(CORE.flashLightIntensity(0.5, 1.0, 10.0) - 2.5) < 1e-6);
  assert.strictEqual(CORE.flashLightIntensity(0, 1.0, 10.0), 0);
  assert.strictEqual(CORE.flashLightIntensity(-1, 1.0, 10.0), 0);
  assert.strictEqual(CORE.flashLightIntensity(1.0, 0, 10.0), 0);
  assert.strictEqual(CORE.flashLightIntensity(1.5, 1.0, 10.0), 10.0); // clamped to peak

  // 4. particlePerspectiveScale
  const pScale60 = CORE.particlePerspectiveScale(720, 60);
  const pScale90 = CORE.particlePerspectiveScale(720, 90);
  assert.ok(Math.abs(pScale60 - (720 / (2 * Math.tan(Math.PI / 6)))) < 1e-4);
  assert.ok(Math.abs(pScale90 - (720 / (2 * Math.tan(Math.PI / 4)))) < 1e-4);
  assert.ok(CORE.particlePerspectiveScale(0, 60) > 0); // fallback height

  // 5. isSentryTargetInRange
  assert.strictEqual(CORE.isSentryTargetInRange(3, 4, 26), true);  // 9+16=25 < 26
  assert.strictEqual(CORE.isSentryTargetInRange(3, 4, 25), false); // 25 not < 25
  assert.strictEqual(CORE.isSentryTargetInRange(5, 5, 40), false); // 50 not < 40

  // 6. shadowCasters zero-alloc reuse & buildShadowCasterMask
  const shadowPos = [{ x: 40, z: 0 }, { x: 2, z: 0 }, { x: 10, z: 0 }];
  const shadowOut = [];
  const shadowDists = [];
  const shadowKeep = CORE.shadowCasters(shadowPos, 0, 0, 2, shadowOut, shadowDists);
  assert.strictEqual(shadowKeep, shadowOut);
  assert.strictEqual(shadowKeep.length, 2);
  assert.strictEqual(shadowKeep[0], 1); // nearest is index 1 (dist 2)
  assert.strictEqual(shadowKeep[1], 2); // next is index 2 (dist 10)

  const maskOut = [];
  const shadowMask = CORE.buildShadowCasterMask(shadowKeep, 3, maskOut);
  assert.strictEqual(shadowMask, maskOut);
  assert.strictEqual(shadowMask.length, 3);
  assert.strictEqual(shadowMask[0], false);
  assert.strictEqual(shadowMask[1], true);
  assert.strictEqual(shadowMask[2], true);

  // 7. planarFacingDirection
  const facingOut = { x: 0, z: 0 };
  const facingRes = CORE.planarFacingDirection(3, 4, facingOut);
  assert.strictEqual(facingRes, facingOut);
  assert.ok(Math.abs(facingOut.x - 0.6) < 1e-6);
  assert.ok(Math.abs(facingOut.z - 0.8) < 1e-6);
  // Default zero vector handling
  const zeroFacing = CORE.planarFacingDirection(0, 0);
  assert.strictEqual(zeroFacing.x, 0);
  assert.strictEqual(zeroFacing.z, 0);

  // 8. shouldUpdatePickupOpacity
  assert.strictEqual(CORE.shouldUpdatePickupOpacity(0, 20, undefined, 1.0), true); // initial frame
  assert.strictEqual(CORE.shouldUpdatePickupOpacity(5, 20, 1.0, 1.0), false);      // before blink window & unchanged
  assert.strictEqual(CORE.shouldUpdatePickupOpacity(19.9, 20, 1.0, 1.0), false);   // before blink window
  assert.strictEqual(CORE.shouldUpdatePickupOpacity(22, 20, 1.0, 0.8), true);      // blink window significant delta
  assert.strictEqual(CORE.shouldUpdatePickupOpacity(22, 20, 0.80, 0.802), false);  // blink window negligible delta
});


test('blood pool seep expansion, settled corpse gore pooling, and textured bullet hole decal visual polish rules (v122 visual polish)', () => {
  // 1. Constants
  assert.strictEqual(CORE.BLOOD_POOL_MAX, 16);
  assert.strictEqual(CORE.BLOOD_POOL_LIFETIME, 24.0);
  assert.strictEqual(CORE.BLOOD_POOL_FADE_DURATION, 4.0);
  assert.strictEqual(CORE.BLOOD_POOL_BASE_SIZE, 1.35);
  assert.strictEqual(CORE.BLOOD_POOL_HEAD_MUL, 1.35);
  assert.strictEqual(CORE.BLOOD_POOL_BASE_OPACITY, 0.88);
  assert.strictEqual(CORE.BLOOD_POOL_STANDOFF, 0.012);
  assert.strictEqual(CORE.BLOOD_POOL_EXPANSION_DURATION, 1.2);
  assert.strictEqual(CORE.BLOOD_POOL_SPAWN_MAX_DIST, 60.0);

  // 2. Scale & headshot multiplier
  const baseStandard = CORE.bloodPoolScale(false, 0.5);
  const baseHeadshot = CORE.bloodPoolScale(true, 0.5);
  assert.ok(Math.abs(baseStandard - 1.35) < 1e-4);
  assert.ok(Math.abs(baseHeadshot - (1.35 * 1.35)) < 1e-4);

  // Jitter bounds
  const lowScale = CORE.bloodPoolScale(false, 0.0);
  const highScale = CORE.bloodPoolScale(false, 1.0);
  assert.ok(lowScale >= 1.35 * 0.85);
  assert.ok(highScale <= 1.35 * 1.15);

  // 3. Seep expansion progress (ease-out cubic growth)
  const initProgress = CORE.bloodPoolScaleProgress(2.0, 0, 1.2);
  assert.ok(Math.abs(initProgress - 0.5) < 1e-4); // 25% of 2.0 = 0.5

  const midProgress = CORE.bloodPoolScaleProgress(2.0, 0.6, 1.2);
  assert.ok(midProgress > 0.5 && midProgress < 2.0);

  const fullProgress = CORE.bloodPoolScaleProgress(2.0, 1.2, 1.2);
  assert.strictEqual(fullProgress, 2.0);

  const overProgress = CORE.bloodPoolScaleProgress(2.0, 2.5, 1.2);
  assert.strictEqual(overProgress, 2.0);

  // 4. Opacity fade decay
  assert.strictEqual(CORE.bloodPoolOpacity(24.0, 4.0, 0.88), 0.88);
  assert.strictEqual(CORE.bloodPoolOpacity(4.0, 4.0, 0.88), 0.88);
  assert.ok(Math.abs(CORE.bloodPoolOpacity(2.0, 4.0, 0.88) - (0.88 * 0.25)) < 1e-4);
  assert.strictEqual(CORE.bloodPoolOpacity(0, 4.0, 0.88), 0);
  assert.strictEqual(CORE.bloodPoolOpacity(-1, 4.0, 0.88), 0);

  // 5. Lifecycle stepping & expiration
  assert.strictEqual(CORE.stepBloodPoolLife(24.0, 1.0), 23.0);
  assert.strictEqual(CORE.stepBloodPoolLife(0.5, 1.0), 0);
  assert.strictEqual(CORE.isBloodPoolExpired(23.0), false);
  assert.strictEqual(CORE.isBloodPoolExpired(0), true);
  assert.strictEqual(CORE.isBloodPoolExpired(-0.5), true);

  // 6. Rotation and elevation
  assert.strictEqual(CORE.bloodPoolRotation(0), 0);
  assert.ok(Math.abs(CORE.bloodPoolRotation(0.5) - Math.PI) < 1e-4);
  assert.strictEqual(CORE.bloodPoolElevation(0, 0.012), 0.012);
  assert.strictEqual(CORE.bloodPoolElevation(3.2, 0.012), 3.212);

  // 7. Spawn gating
  assert.strictEqual(CORE.canSpawnBloodPool(true, false, 25.0, 60.0), true);
  assert.strictEqual(CORE.canSpawnBloodPool(false, false, 25.0, 60.0), false); // not settled
  assert.strictEqual(CORE.canSpawnBloodPool(true, true, 25.0, 60.0), false);  // already spawned
  assert.strictEqual(CORE.canSpawnBloodPool(true, false, 80.0, 60.0), false); // too far
});


// ============================================================================
// Phase 125 — Performance optimization rules (v125 perf win)
// ============================================================================
test('v125 performance optimization rules: spatial audio range culling, forward sector gating, enemy overlap check, grenade pooling, and wall buy offer pooling', () => {
  // 1. Spatial audio range culling and output pooling
  assert.strictEqual(CORE.isSpatialAudioInRange(0, 0, 50), true);
  assert.strictEqual(CORE.isSpatialAudioInRange(30, 40, 50), true); // 30^2 + 40^2 = 2500 <= 2500
  assert.strictEqual(CORE.isSpatialAudioInRange(31, 40, 50), false); // 31^2 + 40^2 = 2561 > 2500
  assert.strictEqual(CORE.isSpatialAudioInRange(0, 50.1, 50), false);

  const audioOut = {};
  const inRange = CORE.spatialAudioParams(10, 0, 0, 50, audioOut);
  assert.strictEqual(inRange, audioOut);
  assert.strictEqual(audioOut.audible, true);
  assert.strictEqual(audioOut.dist, 10);

  const outOfRange = CORE.spatialAudioParams(60, 0, 0, 50, audioOut);
  assert.strictEqual(outOfRange, audioOut);
  assert.strictEqual(audioOut.audible, false);
  assert.strictEqual(audioOut.dist, 60);

  // 2. Aim assist forward sector gating and angle thresholding
  assert.strictEqual(CORE.AIM_ASSIST_FORWARD_MIN_DOT, 0.0);
  // Forward target (dir=(0, 1), target at (0, 10))
  assert.strictEqual(CORE.isAimCandidateInForwardSector(0, 1, 0, 10), true);
  // Behind target (dir=(0, 1), target at (0, -10))
  assert.strictEqual(CORE.isAimCandidateInForwardSector(0, 1, 0, -10), false);
  // 90-degree perpendicular target (dir=(0, 1), target at (10, 0))
  assert.strictEqual(CORE.isAimCandidateInForwardSector(0, 1, 10, 0), false);

  assert.strictEqual(CORE.isAngleWithinThreshold(0.8, 0.5), true);
  assert.strictEqual(CORE.isAngleWithinThreshold(0.3, 0.5), false);

  // 3. Enemy separation AABB overlap pre-check
  // Radii 0.85 each: sum of radii = 1.70
  assert.strictEqual(CORE.canEnemiesOverlap(0, 0, 0.85, 1.0, 0, 0.85), true);
  assert.strictEqual(CORE.canEnemiesOverlap(0, 0, 0.85, 2.0, 0, 0.85), false);
  assert.strictEqual(CORE.canEnemiesOverlap(0, 0, 0.85, 0, 1.6, 0.85), true);
  assert.strictEqual(CORE.canEnemiesOverlap(0, 0, 0.85, 0, 1.8, 0.85), false);

  // 4. Grenade pool constants and recycling predicate
  assert.strictEqual(CORE.GRENADE_POOL_MAX, 12);
  // Fuse/rest state semantics
  assert.strictEqual(CORE.canRecycleGrenade(0, false), true);
  assert.strictEqual(CORE.canRecycleGrenade(-0.1, false), true);
  assert.strictEqual(CORE.canRecycleGrenade(1.5, false), false);
  assert.strictEqual(CORE.canRecycleGrenade(1.5, true), true);
  // Pool capacity semantics
  assert.strictEqual(CORE.canRecycleGrenade(5, 12), true);
  assert.strictEqual(CORE.canRecycleGrenade(12, 12), false);
  assert.strictEqual(CORE.canRecycleGrenade(13, 12), false);

  // 5. Wall buy offer with pre-allocated output object
  const offerOut = {};
  const buyOffer = CORE.wallBuyOffer([0, 1], 2, 'ar', 0, 120, offerOut);
  assert.strictEqual(buyOffer, offerOut);
  assert.strictEqual(offerOut.action, 'buy');
  assert.strictEqual(offerOut.price, CORE.wallBuyPrice('ar'));

  const ammoOffer = CORE.wallBuyOffer([0, 1], 1, 'smg', 60, 120, offerOut);
  assert.strictEqual(ammoOffer, offerOut);
  assert.strictEqual(offerOut.action, 'ammo');
  assert.strictEqual(offerOut.price, CORE.ammoRefillPrice('smg'));

  const fullOffer = CORE.wallBuyOffer([0, 1], 1, 'smg', 120, 120, offerOut);
  assert.strictEqual(fullOffer, offerOut);
  assert.strictEqual(offerOut.action, 'full');
  assert.strictEqual(offerOut.price, 0);
});


test('v130 performance optimization: countdown and downed timer change-gating, blast distance-squared culling, and ragdoll momentum rules', () => {
  // 1. Between-wave countdown change detection & state sync
  const cdState = { waveNum: -1, displaySec: -1 };
  assert.strictEqual(CORE.waveCountdownChanged(cdState, 1, 4.0), true);
  CORE.syncWaveCountdownState(cdState, 1, 4.0);
  assert.strictEqual(cdState.waveNum, 1);
  assert.strictEqual(cdState.displaySec, 4);

  // Minor tick within the same ceiling second (3.9s -> 3.1s both ceil to 4) skips DOM write
  assert.strictEqual(CORE.waveCountdownChanged(cdState, 1, 3.9), false);
  assert.strictEqual(CORE.waveCountdownChanged(cdState, 1, 3.2), false);

  // Transition to next second (ceil to 3) detects change
  assert.strictEqual(CORE.waveCountdownChanged(cdState, 1, 2.8), true);
  CORE.syncWaveCountdownState(cdState, 1, 2.8);
  assert.strictEqual(cdState.displaySec, 3);

  // New wave number triggers change
  assert.strictEqual(CORE.waveCountdownChanged(cdState, 2, 2.8), true);

  // Dual-signature compatibility: boolean active + remainingSec (used by probe acceptance and HUD status)
  const cdInit = { active: false, sec: -1 };
  const cdChg1 = CORE.waveCountdownChanged(cdInit, true, 5);
  const cdSync1 = CORE.syncWaveCountdownState(cdInit, true, 5);
  const cdChg2 = CORE.waveCountdownChanged(cdInit, true, 5);
  const cdChg3 = CORE.waveCountdownChanged(cdInit, true, 4);
  assert.strictEqual(cdChg1, true);
  assert.strictEqual(cdSync1.active, true);
  assert.strictEqual(cdSync1.sec, 5);
  assert.strictEqual(cdChg2, false);
  assert.strictEqual(cdChg3, true);

  // 2. Downed bleedout timer change detection & state sync
  const downState = { downed: false, tenths: -1 };
  assert.strictEqual(CORE.downedTimerChanged(downState, true, 15.0), true);
  CORE.syncDownedTimerState(downState, true, 15.0);
  assert.strictEqual(downState.downed, true);
  assert.strictEqual(downState.tenths, 150);

  // Sub-tenth progress (14.98 -> 14.96 both round to 150) skips DOM write
  assert.strictEqual(CORE.downedTimerChanged(downState, true, 14.98), false);
  assert.strictEqual(CORE.downedTimerChanged(downState, true, 14.96), false);

  // Tenth decrement (rounds to 149) detects change
  assert.strictEqual(CORE.downedTimerChanged(downState, true, 14.92), true);
  CORE.syncDownedTimerState(downState, true, 14.92);
  assert.strictEqual(downState.tenths, 149);

  // Clear / revive resets state
  assert.strictEqual(CORE.downedTimerChanged(downState, false, 0), true);
  CORE.syncDownedTimerState(downState, false, 0);
  assert.strictEqual(downState.downed, false);
  assert.strictEqual(CORE.downedTimerChanged(downState, false, 0), false);

  // 3. Flash overlay change detection
  assert.strictEqual(CORE.flashOverlayChanged(undefined, 0.6), true);
  assert.strictEqual(CORE.flashOverlayChanged(0.6, 0.602, 0.008), false);
  assert.strictEqual(CORE.flashOverlayChanged(0.6, 0.612, 0.008), true);
  assert.strictEqual(CORE.flashOverlayChanged(0.01, 0.0, 0.008), true);

  // 4. Explosive blast radial spatial culling
  const rSq = 7.5 * 7.5;
  assert.strictEqual(CORE.isTargetInBlastRadius(3, 0, 4, rSq), true);   // 9 + 16 = 25 < 56.25
  assert.strictEqual(CORE.isTargetInBlastRadius(6, 1, 6, rSq), false);  // 36 + 1 + 36 = 73 >= 56.25
  assert.strictEqual(CORE.isTargetInBlastRadius(0, 0, 0, -1), false);

  // 5. Thermite burn patch distance-squared optimization
  assert.strictEqual(CORE.isPointInBurnRadius(1, 1, 0, 0, 2), true);   // 1 + 1 = 2 < 4
  assert.strictEqual(CORE.isPointInBurnRadius(2, 2, 0, 0, 2), false);  // 4 + 4 = 8 >= 4
  assert.strictEqual(CORE.isPointInBurnRadius(0, 0, 0, 0, 0), false);

  // 6. Soldier ragdoll knockback & momentum pooling
  assert.strictEqual(CORE.SOLDIER_RAGDOLL_MOMENTUM_SCALE, 0.55);
  assert.strictEqual(CORE.SOLDIER_RAGDOLL_KNOCK_BASE, 9.0);
  assert.strictEqual(CORE.SOLDIER_RAGDOLL_KNOCK_MIN, 2.0);

  const kOut = { x: 0, z: 0 };
  const kRes = CORE.soldierRagdollKnockback(5, 5, 2, 1, kOut);
  assert.strictEqual(kRes, kOut);
  // dx = 3, dz = 4, len = 5, kf = max(2, 9 - 5) = 4, x = 3/5*4 = 2.4, z = 4/5*4 = 3.2
  assert.ok(Math.abs(kRes.x - 2.4) < 1e-4);
  assert.ok(Math.abs(kRes.z - 3.2) < 1e-4);

  const mOut = { x: 0, y: 0, z: 0 };
  const mRes = CORE.soldierRagdollMomentum(2.0, 4.0, 1.0, 2.0, 0.55, mOut);
  assert.strictEqual(mRes, mOut);
  assert.ok(Math.abs(mRes.x - (2.0 * 0.55 + 1.0)) < 1e-4);
  assert.strictEqual(mRes.y, 0);
  assert.ok(Math.abs(mRes.z - (4.0 * 0.55 + 2.0)) < 1e-4);
});


// ============================================================================
// Phase 132 — Visual Polish (v132 visual polish)
// ============================================================================
test('v132 visual polish: tactical equipment detonation VFX & headshot ballistic impact rules', () => {
  // 1. Tactical flash light constants & parameters
  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_BLIND_COLOR, 0xffffff);
  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_BLIND_INTENSITY, 18.0);
  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_BLIND_DIST, 24.0);
  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_BLIND_DUR, 0.30);

  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_STUN_COLOR, 0x60b0ff);
  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_STUN_INTENSITY, 12.0);
  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_STUN_DIST, 18.0);
  assert.strictEqual(CORE.TACTICAL_FLASH_LIGHT_STUN_DUR, 0.20);

  const blindLight = CORE.tacticalFlashLightParams('blind');
  assert.strictEqual(blindLight.color, 0xffffff);
  assert.strictEqual(blindLight.intensity, 18.0);
  assert.strictEqual(blindLight.distance, 24.0);
  assert.strictEqual(blindLight.duration, 0.30);

  const stunLight = CORE.tacticalFlashLightParams('stun');
  assert.strictEqual(stunLight.color, 0x60b0ff);
  assert.strictEqual(stunLight.intensity, 12.0);
  assert.strictEqual(stunLight.distance, 18.0);
  assert.strictEqual(stunLight.duration, 0.20);

  const smokeLight = CORE.tacticalFlashLightParams('smoke');
  assert.strictEqual(smokeLight.intensity, 0);

  // 2. Tactical particle burst parameters
  const blindPfx = CORE.tacticalParticleParams('blind');
  assert.strictEqual(blindPfx.flashCount, 16);
  assert.strictEqual(blindPfx.sparkCount, 22);
  assert.strictEqual(blindPfx.smokeCount, 14);
  assert.strictEqual(blindPfx.coreColor0, 0xffffff);

  const stunPfx = CORE.tacticalParticleParams('stun');
  assert.strictEqual(stunPfx.flashCount, 10);
  assert.strictEqual(stunPfx.sparkCount, 18);
  assert.strictEqual(stunPfx.smokeCount, 10);
  assert.strictEqual(stunPfx.coreColor0, 0x80d8ff);

  assert.strictEqual(CORE.tacticalParticleParams('smoke'), null);
  assert.strictEqual(CORE.tacticalParticleParams('unknown'), null);

  // 3. Enemy helmet identification
  assert.strictEqual(CORE.enemyHasHelmet('rifleman'), true);
  assert.strictEqual(CORE.enemyHasHelmet('tank'), true);
  assert.strictEqual(CORE.enemyHasHelmet('shielded'), true);
  assert.strictEqual(CORE.enemyHasHelmet('grenadier'), true);
  assert.strictEqual(CORE.enemyHasHelmet('runner'), false);
  assert.strictEqual(CORE.enemyHasHelmet('scout'), false);
  assert.strictEqual(CORE.enemyHasHelmet('civilian'), false);
  assert.strictEqual(CORE.enemyHasHelmet(''), false);
  assert.strictEqual(CORE.enemyHasHelmet(undefined), false);

  // 4. Headshot ballistic impact constants & parameters
  assert.strictEqual(CORE.HEADSHOT_SPARK_COUNT_HELMET, 6);
  assert.strictEqual(CORE.HEADSHOT_SPARK_COUNT_BARE, 0);
  assert.strictEqual(CORE.HEADSHOT_BLOOD_MIST_HELMET, 8);
  assert.strictEqual(CORE.HEADSHOT_BLOOD_MIST_BARE, 14);

  const helmetVfx = CORE.headshotVfxParams(true);
  assert.strictEqual(helmetVfx.sparks, 6);
  assert.strictEqual(helmetVfx.blood, 8);
  assert.strictEqual(helmetVfx.sparkColor, 0xffe080);

  const bareVfx = CORE.headshotVfxParams(false);
  assert.strictEqual(bareVfx.sparks, 0);
  assert.strictEqual(bareVfx.blood, 14);
  assert.strictEqual(bareVfx.sparkColor, 0xffe080);
});


test('v135 performance optimization rules: grenade charge HUD change-gating, tactical radial distance-squared culling, bullet magnetism dot-product selection, and cone range pre-check', () => {
  // 1. Grenade charge HUD change-gating and label
  const st = { visible: false, pct: -1, speed: -1 };
  assert.strictEqual(CORE.grenadeChargeHudChanged(st, false, 0, 0), false);
  assert.strictEqual(CORE.grenadeChargeHudChanged(st, true, 50, 14), true);
  CORE.syncGrenadeChargeHudState(st, true, 50, 14);
  assert.strictEqual(st.visible, true);
  assert.strictEqual(st.pct, 50);
  assert.strictEqual(st.speed, 14);
  assert.strictEqual(CORE.grenadeChargeHudChanged(st, true, 50, 14.2), false);
  assert.strictEqual(CORE.grenadeChargeHudChanged(st, true, 52, 14), true);
  assert.strictEqual(CORE.grenadeChargeHudChanged(st, false, 0, 0), true);
  CORE.syncGrenadeChargeHudState(st, false, 0, 0);
  assert.strictEqual(st.visible, false);
  assert.strictEqual(CORE.grenadeChargeHudChanged(st, false, 0, 0), false);
  assert.strictEqual(CORE.grenadeChargeLabel(14, 50), 'GRENADE 14 M/S (50%)');

  // 2. Tactical equipment radial distance-squared culling
  assert.strictEqual(CORE.isTargetInTacticalRadius(3, 4, 36), true);  // 9+16=25 < 36
  assert.strictEqual(CORE.isTargetInTacticalRadius(6, 0, 36), false); // 36 >= 36
  assert.strictEqual(CORE.isTargetInTacticalRadius(1, 1, 0), false);

  // 3. Fast bullet magnetism unit-vector dot product selection
  const maxAng = 0.08;
  const minCos = CORE.bulletMagnetMinCos(maxAng);
  assert.ok(Math.abs(minCos - Math.cos(maxAng)) < 1e-6);
  assert.strictEqual(CORE.isMagnetCandidateCloser(0.999, minCos), true);
  assert.strictEqual(CORE.isMagnetCandidateCloser(0.990, minCos), false);

  // 4. Proximity ordnance cone range pre-check
  assert.strictEqual(CORE.isTargetInConeRange(2, 2, 9), true);   // 4+4=8 <= 9
  assert.strictEqual(CORE.isTargetInConeRange(3, 3, 9), false);  // 9+9=18 > 9
  assert.strictEqual(CORE.isTargetInConeRange(0, 0, 9), false);  // degenerate dist
});


test('v137 visual polish: ballistic shield deflection kinematics & VFX, helmet headshot dual-signature detection, and heavy landing dust puff rules', () => {
  // 1. Enemy helmet headshot dual-signature detection (numeric kinds & string names)
  assert.strictEqual(CORE.enemyHasHelmet(1), true);          // rifleman
  assert.strictEqual(CORE.enemyHasHelmet(2), true);          // tank
  assert.strictEqual(CORE.enemyHasHelmet(3), true);          // shielded
  assert.strictEqual(CORE.enemyHasHelmet(5), true);          // grenadier
  assert.strictEqual(CORE.enemyHasHelmet(0), false);         // runner (bare/cap)
  assert.strictEqual(CORE.enemyHasHelmet(4), false);         // scout (bare/cap)
  assert.strictEqual(CORE.enemyHasHelmet('rifleman'), true);
  assert.strictEqual(CORE.enemyHasHelmet('tank'), true);
  assert.strictEqual(CORE.enemyHasHelmet('shielded'), true);
  assert.strictEqual(CORE.enemyHasHelmet('grenadier'), true);
  assert.strictEqual(CORE.enemyHasHelmet('runner'), false);
  assert.strictEqual(CORE.enemyHasHelmet('scout'), false);
  assert.strictEqual(CORE.enemyHasHelmet('unknown'), false);

  // 2. Ballistic shield deflection normal & VFX parameters
  const outNorm = { x: 0, y: 0, z: 0 };
  const n0 = CORE.shieldDeflectNormal(0, outNorm);
  assert.strictEqual(n0, outNorm);
  assert.ok(Math.abs(n0.x - 0) < 1e-6);
  assert.strictEqual(n0.y, 0);
  assert.ok(Math.abs(n0.z - 1.0) < 1e-6);

  CORE.shieldDeflectNormal(Math.PI / 2, outNorm);
  assert.ok(Math.abs(outNorm.x - 1.0) < 1e-6);
  assert.strictEqual(outNorm.y, 0);
  assert.ok(Math.abs(outNorm.z - 0) < 1e-6);

  assert.strictEqual(CORE.SHIELD_DEFLECT_SPARK_COUNT, 12);
  assert.strictEqual(CORE.SHIELD_DEFLECT_SPARK_COLOR0, 0x90e0ff);
  assert.strictEqual(CORE.SHIELD_DEFLECT_SPARK_COLOR1, 0xffa040);
  assert.strictEqual(CORE.SHIELD_DEFLECT_LIGHT_COLOR, 0x60b0ff);
  assert.strictEqual(CORE.SHIELD_DEFLECT_LIGHT_INTENSITY, 2.4);
  assert.strictEqual(CORE.SHIELD_DEFLECT_LIGHT_DIST, 4.5);
  assert.strictEqual(CORE.SHIELD_DEFLECT_LIGHT_DUR, 0.05);

  const shieldVfx = CORE.shieldDeflectVfxParams(0.3);
  assert.strictEqual(shieldVfx.sparks, 12);
  assert.strictEqual(shieldVfx.sparkColor0, 0x90e0ff);
  assert.strictEqual(shieldVfx.sparkColor1, 0xffa040);
  assert.strictEqual(shieldVfx.lightColor, 0x60b0ff);
  assert.strictEqual(shieldVfx.lightIntensity, 2.4);
  assert.strictEqual(shieldVfx.lightDist, 4.5);
  assert.strictEqual(shieldVfx.lightDur, 0.05);

  // 3. Heavy landing concussive ground impact dust puff rules
  assert.strictEqual(CORE.LANDING_DUST_HEAVY_COUNT, 12);
  assert.strictEqual(CORE.LANDING_DUST_LIGHT_COUNT, 5);
  assert.strictEqual(CORE.LANDING_DUST_COLOR, 0x8a8076);

  const heavyDust = CORE.landingDustParams(14.0);
  assert.notStrictEqual(heavyDust, null);
  assert.strictEqual(heavyDust.count, 12);
  assert.strictEqual(heavyDust.spread, 2.0);
  assert.strictEqual(heavyDust.color, 0x8a8076);

  const lightDust = CORE.landingDustParams(8.0);
  assert.notStrictEqual(lightDust, null);
  assert.strictEqual(lightDust.count, 5);
  assert.strictEqual(lightDust.spread, 1.0);
  assert.strictEqual(lightDust.color, 0x8a8076);

  assert.strictEqual(CORE.landingDustParams(4.0), null);
  assert.strictEqual(CORE.landingDustParams(0), null);
  assert.strictEqual(CORE.landingDustParams(-5), null);
  assert.strictEqual(CORE.landingDustParams(undefined), null);
});


test('v142 visual polish: tactical melee strike execution VFX, blade slash kinematics, and weapon muzzle light suppressor visual attenuation rules', () => {
  // 1. Tactical melee strike execution VFX & kinematics
  assert.strictEqual(CORE.MELEE_SLASH_SPARK_COUNT, 4);
  assert.strictEqual(CORE.MELEE_SLASH_BACKSTAB_SPARKS, 10);
  assert.strictEqual(CORE.MELEE_SLASH_MIST_COUNT, 6);
  assert.strictEqual(CORE.MELEE_SLASH_BACKSTAB_MIST, 14);
  assert.strictEqual(CORE.MELEE_SLASH_LIGHT_COLOR, 0xff2010);
  assert.strictEqual(CORE.MELEE_SLASH_LIGHT_INTENSITY, 2.4);
  assert.strictEqual(CORE.MELEE_SLASH_LIGHT_DIST, 4.2);
  assert.strictEqual(CORE.MELEE_SLASH_LIGHT_DUR, 0.05);

  const backstabParams = CORE.meleeSlashVfxParams(true);
  assert.strictEqual(backstabParams.sparks, 10);
  assert.strictEqual(backstabParams.mist, 14);
  assert.strictEqual(backstabParams.lightColor, 0xff2010);
  assert.strictEqual(backstabParams.lightIntensity, 2.4);
  assert.strictEqual(backstabParams.lightDist, 4.2);
  assert.strictEqual(backstabParams.lightDur, 0.05);

  const standardParams = CORE.meleeSlashVfxParams(false);
  assert.strictEqual(standardParams.sparks, 4);
  assert.strictEqual(standardParams.mist, 6);
  assert.strictEqual(standardParams.lightColor, 0);
  assert.strictEqual(standardParams.lightIntensity, 0);

  const outSlash = { x: 0, y: 0, z: 0 };
  CORE.meleeSlashNormal(0, outSlash);
  assert.ok(Math.abs(outSlash.x - 1) < 1e-6);
  assert.strictEqual(outSlash.y, 0);
  assert.ok(Math.abs(outSlash.z - 0) < 1e-6);

  CORE.meleeSlashNormal(Math.PI / 2, outSlash);
  assert.ok(Math.abs(outSlash.x - 0) < 1e-6);
  assert.strictEqual(outSlash.y, 0);
  assert.ok(Math.abs(outSlash.z - (-1)) < 1e-6);

  // 2. Weapon muzzle light & suppressor visual attenuation
  assert.strictEqual(CORE.MUZZLE_LIGHT_COLOR_STANDARD, 0xffcc88);
  assert.strictEqual(CORE.MUZZLE_LIGHT_COLOR_SUPPRESSED, 0xffaa55);
  assert.strictEqual(CORE.MUZZLE_LIGHT_DIST_STANDARD, 9.0);
  assert.strictEqual(CORE.MUZZLE_LIGHT_DIST_SUPPRESSED, 4.0);
  assert.strictEqual(CORE.MUZZLE_LIGHT_DIST_HEAVY, 12.0);
  assert.strictEqual(CORE.MUZZLE_LIGHT_DIST_SMG, 7.5);

  const pSupp = CORE.muzzleFlashLightParams('AR', true);
  assert.strictEqual(pSupp.color, 0xffaa55);
  assert.strictEqual(pSupp.distance, 4.0);
  assert.ok(Math.abs(pSupp.intensityMul - 0.3) < 1e-6);

  const pSr = CORE.muzzleFlashLightParams('SR', false);
  assert.strictEqual(pSr.color, 0xffcc88);
  assert.strictEqual(pSr.distance, 12.0);
  assert.ok(Math.abs(pSr.intensityMul - 1.45) < 1e-6);

  const pBr = CORE.muzzleFlashLightParams('BR', false);
  assert.strictEqual(pBr.color, 0xffcc88);
  assert.strictEqual(pBr.distance, 10.5);
  assert.ok(Math.abs(pBr.intensityMul - 1.25) < 1e-6);

  const pSmg = CORE.muzzleFlashLightParams('SMG', false);
  assert.strictEqual(pSmg.color, 0xffcc88);
  assert.strictEqual(pSmg.distance, 7.5);
  assert.ok(Math.abs(pSmg.intensityMul - 0.8) < 1e-6);

  const pAr = CORE.muzzleFlashLightParams('AR', false);
  assert.strictEqual(pAr.color, 0xffcc88);
  assert.strictEqual(pAr.distance, 9.0);
  assert.ok(Math.abs(pAr.intensityMul - 1.0) < 1e-6);

  // 3. Muzzle smoke/spark particle parameters
  const vSupp = CORE.muzzleVfxParams('AR', true);
  assert.strictEqual(vSupp.smokeCount, 1);
  assert.strictEqual(vSupp.sparkCount, 0);
  assert.strictEqual(vSupp.smokeScale, 0.4);

  const vSr = CORE.muzzleVfxParams('SR', false);
  assert.strictEqual(vSr.smokeCount, 5);
  assert.strictEqual(vSr.sparkCount, 7);
  assert.strictEqual(vSr.smokeScale, 1.0);

  const vAr = CORE.muzzleVfxParams('AR', false);
  assert.strictEqual(vAr.smokeCount, 3);
  assert.strictEqual(vAr.sparkCount, 4);
  assert.strictEqual(vAr.smokeScale, 0.75);
});


test('v145 performance optimization: bullet magnetism distance-squared culling, munitions box timers & spatial culling, and tactical objective zone culling & ring opacity gating', () => {
  // 1. Bullet magnetism spatial range culling
  assert.strictEqual(CORE.BULLET_MAGNET_MAX_DIST, 45.0);
  const magnetDistSq = CORE.BULLET_MAGNET_MAX_DIST * CORE.BULLET_MAGNET_MAX_DIST;
  assert.strictEqual(CORE.isTargetInMagnetRange(20, 20, magnetDistSq), true);
  assert.strictEqual(CORE.isTargetInMagnetRange(35, 35, magnetDistSq), false);
  assert.strictEqual(CORE.isTargetInMagnetRange(45, 0), true);
  assert.strictEqual(CORE.isTargetInMagnetRange(46, 0), false);
  assert.strictEqual(CORE.isTargetInMagnetRange(NaN, 0), false);
  assert.strictEqual(CORE.isTargetInMagnetRange(0, NaN), false);

  // 2. Munitions box resupply timers & spatial distance-squared culling
  const munRadSq = 4 * 4;
  assert.strictEqual(CORE.isTargetInMunitionsRadius(10, 10, 12, 12, munRadSq), true);
  assert.strictEqual(CORE.isTargetInMunitionsRadius(10, 10, 14, 14, munRadSq), false);
  assert.strictEqual(CORE.isTargetInMunitionsRadius(NaN, 10, 10, 10), false);
  assert.strictEqual(CORE.isTargetInMunitionsRadius(10, NaN, 10, 10), false);

  const mTimerOut = { t: 0, tick: 0, expired: false, readyToResupply: false };
  CORE.stepMunitionsTimers(25.0, 0.8, 0.1, mTimerOut);
  assert.ok(Math.abs(mTimerOut.t - 24.9) < 1e-6);
  assert.ok(Math.abs(mTimerOut.tick - 0.7) < 1e-6);
  assert.strictEqual(mTimerOut.expired, false);
  assert.strictEqual(mTimerOut.readyToResupply, false);

  // Ready to resupply when tick expires (resets tick to 1.0)
  CORE.stepMunitionsTimers(20.0, 0.05, 0.1, mTimerOut);
  assert.ok(Math.abs(mTimerOut.t - 19.9) < 1e-6);
  assert.strictEqual(mTimerOut.tick, 1.0);
  assert.strictEqual(mTimerOut.readyToResupply, true);
  assert.strictEqual(mTimerOut.expired, false);

  // Box expiration
  CORE.stepMunitionsTimers(0.05, 0.5, 0.1, mTimerOut);
  assert.strictEqual(mTimerOut.t, 0);
  assert.strictEqual(mTimerOut.expired, true);

  // Default out object creation
  const createdOut = CORE.stepMunitionsTimers(10.0, 0.5, 0.2);
  assert.ok(Math.abs(createdOut.t - 9.8) < 1e-6);
  assert.ok(Math.abs(createdOut.tick - 0.3) < 1e-6);
  assert.strictEqual(createdOut.expired, false);
  assert.strictEqual(createdOut.readyToResupply, false);

  // 3. Tactical Zone Objective spatial culling and ring opacity gating
  const objRadSq = 6 * 6;
  assert.strictEqual(CORE.isPlayerInObjectiveZone(0, 0, 4, 4, objRadSq), true);
  assert.strictEqual(CORE.isPlayerInObjectiveZone(0, 0, 5, 5, objRadSq), false);
  assert.strictEqual(CORE.isPlayerInObjectiveZone(NaN, 0, 0, 0), false);
  assert.strictEqual(CORE.isPlayerInObjectiveZone(0, NaN, 0, 0), false);

  assert.strictEqual(CORE.OBJECTIVE_RING_OPACITY_INSIDE, 0.85);
  assert.strictEqual(CORE.OBJECTIVE_RING_OPACITY_OUTSIDE, 0.40);
  assert.strictEqual(CORE.objectiveRingOpacity(true), 0.85);
  assert.strictEqual(CORE.objectiveRingOpacity(false), 0.40);

  assert.strictEqual(CORE.objectiveRingOpacityChanged(null, true), true);
  assert.strictEqual(CORE.objectiveRingOpacityChanged(false, true), true);
  assert.strictEqual(CORE.objectiveRingOpacityChanged(true, true), false);
  assert.strictEqual(CORE.objectiveRingOpacityChanged(true, false), true);
  assert.strictEqual(CORE.objectiveRingOpacityChanged(false, false), false);
});


test('v147 visual polish: ordnance explosion VFX, marksman sniper vapor trail, and enemy muzzle flash rules', () => {
  // 1. Ordnance explosion VFX particle counts & dynamic point light scaling
  assert.strictEqual(CORE.EXPLOSION_FIREBALL_BASE_COUNT, 18);
  assert.strictEqual(CORE.EXPLOSION_SPARK_BASE_COUNT, 40);
  assert.strictEqual(CORE.EXPLOSION_SMOKE_BASE_COUNT, 22);
  assert.strictEqual(CORE.EXPLOSION_DUST_BASE_COUNT, 16);
  assert.strictEqual(CORE.EXPLOSION_DEBRIS_BASE_COUNT, 14);
  assert.strictEqual(CORE.EXPLOSION_LIGHT_COLOR, 0xff9040);
  assert.strictEqual(CORE.EXPLOSION_LIGHT_BASE_INTENSITY, 14.0);
  assert.strictEqual(CORE.EXPLOSION_LIGHT_BASE_DIST, 22.0);
  assert.strictEqual(CORE.EXPLOSION_LIGHT_DUR, 0.45);

  const exp1 = CORE.explosionVfxParams(1.0);
  assert.strictEqual(exp1.fireballCount, 18);
  assert.strictEqual(exp1.sparkCount, 40);
  assert.strictEqual(exp1.smokeCount, 22);
  assert.strictEqual(exp1.dustCount, 16);
  assert.strictEqual(exp1.debrisCount, 14);
  assert.strictEqual(exp1.fireballColor0, 0xfff0c0);
  assert.strictEqual(exp1.fireballColor1, 0xff3808);
  assert.strictEqual(exp1.sparkColor0, 0xffe0a0);
  assert.strictEqual(exp1.sparkColor1, 0xff4010);
  assert.strictEqual(exp1.smokeColor0, 0x3a3230);
  assert.strictEqual(exp1.smokeColor1, 0x1c1a1a);
  assert.strictEqual(exp1.dustColor0, 0x7a6e62);
  assert.strictEqual(exp1.dustColor1, 0x4a443e);
  assert.strictEqual(exp1.debrisColor0, 0x2a2624);
  assert.strictEqual(exp1.debrisColor1, 0x1a1816);

  const expScaled = CORE.explosionVfxParams(1.4);
  assert.strictEqual(expScaled.fireballCount, 25);
  assert.strictEqual(expScaled.sparkCount, 56);
  assert.strictEqual(expScaled.smokeCount, 31);
  assert.strictEqual(expScaled.dustCount, 22);
  assert.strictEqual(expScaled.debrisCount, 20);

  const light1 = CORE.explosionLightParams(1.0);
  assert.strictEqual(light1.color, 0xff9040);
  assert.strictEqual(light1.intensity, 14.0);
  assert.strictEqual(light1.distance, 22.0);
  assert.strictEqual(light1.duration, 0.45);

  const lightScaled = CORE.explosionLightParams(1.4);
  assert.ok(Math.abs(lightScaled.intensity - (14.0 * 1.4)) < 1e-4);
  assert.ok(Math.abs(lightScaled.distance - (22.0 * 1.4)) < 1e-4);

  // 2. Marksman sniper vapor trail kinematics & aesthetics
  assert.strictEqual(CORE.SNIPER_TRAIL_STEP, 1.4);
  assert.strictEqual(CORE.SNIPER_TRAIL_MAX_PUFFS, 45);
  assert.strictEqual(CORE.SNIPER_TRAIL_COLOR0, 0xc8ccd0);
  assert.strictEqual(CORE.SNIPER_TRAIL_COLOR1, 0x8a8e94);
  assert.strictEqual(CORE.SNIPER_TRAIL_BASE_SIZE, 0.05);
  assert.strictEqual(CORE.SNIPER_TRAIL_END_SIZE, 0.35);
  assert.strictEqual(CORE.SNIPER_TRAIL_ALPHA, 0.16);

  assert.strictEqual(CORE.sniperTrailPuffCount(28.0), 20);
  assert.strictEqual(CORE.sniperTrailPuffCount(0), 0);
  assert.strictEqual(CORE.sniperTrailPuffCount(100.0), 45);

  const trailParams = CORE.sniperTrailParams(28.0);
  assert.strictEqual(trailParams.count, 20);
  assert.strictEqual(trailParams.color0, 0xc8ccd0);
  assert.strictEqual(trailParams.color1, 0x8a8e94);
  assert.strictEqual(trailParams.baseSize, 0.05);
  assert.strictEqual(trailParams.endSize, 0.35);
  assert.strictEqual(trailParams.alpha, 0.16);

  // 3. Enemy archetype weapon muzzle flash & tracer dispatch
  assert.strictEqual(CORE.enemyWeaponType(1, false), 'AR');
  assert.strictEqual(CORE.enemyWeaponType(2, false), 'BR');
  assert.strictEqual(CORE.enemyWeaponType(3, false), 'SMG');
  assert.strictEqual(CORE.enemyWeaponType(5, false), 'AR');
  assert.strictEqual(CORE.enemyWeaponType(1, true), 'BR');
  assert.strictEqual(CORE.tracerColor(true), 0xff8844);
  assert.strictEqual(CORE.tracerColor(false), 0xffe9a0);
});


test('v152 visual polish: ballistic surface impact VFX, dynamic light, and blood spatter kinematics rules', () => {
  // 1. Surface impact constants & defaults
  assert.strictEqual(CORE.SURFACE_IMPACT_DUST_BASE, 3);
  assert.strictEqual(CORE.SURFACE_IMPACT_CHIP_BASE, 5);
  assert.strictEqual(CORE.SURFACE_IMPACT_SPARK_METAL, 8);
  assert.strictEqual(CORE.SURFACE_IMPACT_SPARK_CONCRETE, 1);
  assert.strictEqual(CORE.SURFACE_IMPACT_LIGHT_COLOR_METAL, 0xffb060);
  assert.strictEqual(CORE.SURFACE_IMPACT_LIGHT_COLOR_HEAVY, 0xffd090);

  // 2. Ballistic surface impact VFX params
  const srfSR = CORE.surfaceImpactVfxParams('concrete', 'SR');
  assert.strictEqual(srfSR.dustCount, 5);
  assert.strictEqual(srfSR.dustScale, 1.4);
  assert.strictEqual(srfSR.chipCount, 7);
  assert.strictEqual(srfSR.sparkCount, 2);

  const srfSMG = CORE.surfaceImpactVfxParams('concrete', 'SMG');
  assert.strictEqual(srfSMG.dustCount, 2);
  assert.strictEqual(srfSMG.dustScale, 0.8);
  assert.strictEqual(srfSMG.chipCount, 4);
  assert.strictEqual(srfSMG.sparkCount, 1);

  const srfMetalSR = CORE.surfaceImpactVfxParams('metal', 'SR');
  assert.strictEqual(srfMetalSR.sparkCount, 14);
  assert.strictEqual(srfMetalSR.chipCount, 0);

  // 3. Surface impact dynamic point light parameters
  const lMetalSR = CORE.surfaceImpactLightParams('metal', 'SR');
  assert.strictEqual(lMetalSR.intensity, 2.2);
  assert.strictEqual(lMetalSR.distance, 5.5);

  const lMetalAR = CORE.surfaceImpactLightParams('metal', 'AR');
  assert.strictEqual(lMetalAR.intensity, 1.2);
  assert.strictEqual(lMetalAR.distance, 4.0);

  const lConcSR = CORE.surfaceImpactLightParams('concrete', 'SR');
  assert.strictEqual(lConcSR.intensity, 1.0);
  assert.strictEqual(lConcSR.distance, 4.0);

  const lConcAR = CORE.surfaceImpactLightParams('concrete', 'AR');
  assert.strictEqual(lConcAR.intensity, 0);

  // 4. Ballistic blood impact VFX params
  const bHeadSR = CORE.bloodImpactVfxParams(true, 'SR');
  assert.strictEqual(bHeadSR.dropletCount, 16);
  assert.strictEqual(bHeadSR.mistCount, 6);
  assert.strictEqual(bHeadSR.mistScale, 1.1);

  const bBodySMG = CORE.bloodImpactVfxParams(false, 'SMG');
  assert.strictEqual(bBodySMG.dropletCount, 4);
  assert.strictEqual(bBodySMG.mistCount, 1);
  assert.strictEqual(bBodySMG.mistScale, 0.4);
});


test('v155 performance optimization: ragdoll blast spatial culling, particle squared-distance gating, impulse scaling, and aim assist cosine selection rules', () => {
  // 1. Soldier ragdoll bounding radius & blast spatial distance-squared culling
  assert.strictEqual(CORE.RAGDOLL_BLAST_BOUNDING_RADIUS, 2.4);
  const blastRad = 7.0;
  // Within reach (pelvis at 5m from blast at 0,0,0)
  assert.strictEqual(CORE.isRagdollInBlastRadius(3, 0, 4, 0, 0, 0, blastRad), true);
  // Out of reach (pelvis at 10m from blast at 0,0,0)
  assert.strictEqual(CORE.isRagdollInBlastRadius(6, 0, 8, 0, 0, 0, blastRad), false);
  assert.strictEqual(CORE.isRagdollInBlastRadius(NaN, 0, 0, 0, 0, 0), false);

  // 2. Individual particle distance-squared culling
  const radSq = blastRad * blastRad; // 49
  assert.strictEqual(CORE.isRagdollParticleInBlast(3, 2, 4, radSq), true);
  assert.strictEqual(CORE.isRagdollParticleInBlast(5, 1, 5, radSq), false);
  assert.strictEqual(CORE.isRagdollParticleInBlast(NaN, 0, 0, radSq), false);

  // 3. Ragdoll blast impulse scaling rule
  const h = 1 / 60;
  // At center (d = 0)
  const impCenter = CORE.ragdollBlastImpulse(0, blastRad, 40, h);
  assert.ok(Math.abs(impCenter - (40 * 1 * h / 1)) < 1e-4);
  // At 3.5m (halfway in 7m radius: 1 - 3.5/7 = 0.5)
  const impMid = CORE.ragdollBlastImpulse(3.5, blastRad, 40, h);
  assert.ok(Math.abs(impMid - (40 * 0.5 * h / 3.5)) < 1e-4);
  // Beyond radius (d = 8m > 7m)
  assert.strictEqual(CORE.ragdollBlastImpulse(8.0, blastRad, 40, h), 0);
  assert.strictEqual(CORE.ragdollBlastImpulse(NaN, blastRad, 40, h), 0);

  // 4. Nearest ragdoll particle squared-distance search
  const P = new Float32Array(45);
  P[0] = 0; P[1] = 0; P[2] = 0;
  P[6] = 10; P[7] = 0; P[8] = 0;
  P[15] = 2; P[16] = 0; P[17] = 0;
  assert.strictEqual(CORE.nearestRagdollParticle(P, 2.1, 0, 0), 5);
  assert.strictEqual(CORE.nearestRagdollParticle(P, 9.8, 0, 0), 2);
  assert.strictEqual(CORE.nearestRagdollParticle(P, 0.1, 0, 0), 0);

  // 5. Aim assist cosine candidate selection & head priority
  assert.strictEqual(CORE.isAimAssistHeadCandidateCos(0.998, 0.995, 0.99, 0.85), true);
  assert.strictEqual(CORE.isAimAssistHeadCandidateCos(0.992, 0.995, 0.99, 0.85), true);
  assert.strictEqual(CORE.isAimAssistHeadCandidateCos(0.970, 0.995, 0.99, 0.85), false);
  assert.strictEqual(CORE.isAimAssistHeadCandidateCos(NaN, 0.995, 0.99, 0.85), false);
});


test('v157 visual polish: ballistic casing caliber dimensions, eject kinematics, and tactical slide dust puff scaling', () => {
  // 1. Casing caliber scale
  assert.strictEqual(CORE.casingCaliberScale('SMG'), 0.75);
  assert.strictEqual(CORE.casingCaliberScale('AR'), 1.0);
  assert.strictEqual(CORE.casingCaliberScale('BR'), 1.25);
  assert.strictEqual(CORE.casingCaliberScale('SR'), 1.60);
  assert.strictEqual(CORE.casingCaliberScale(''), 1.0);
  assert.strictEqual(CORE.casingCaliberScale(null), 1.0);

  // 2. Casing eject impulse multiplier
  assert.strictEqual(CORE.casingEjectImpulse('SMG'), 1.15);
  assert.strictEqual(CORE.casingEjectImpulse('AR'), 1.0);
  assert.strictEqual(CORE.casingEjectImpulse('BR'), 0.90);
  assert.strictEqual(CORE.casingEjectImpulse('SR'), 0.75);
  assert.strictEqual(CORE.casingEjectImpulse(''), 1.0);
  assert.strictEqual(CORE.casingEjectImpulse(null), 1.0);

  // 3. Casing scale during fadeout with caliber scaling
  const dur = CORE.CASING_FADE_DURATION;
  assert.strictEqual(CORE.casingScale(10.0, 20.0, dur, 1.0), 1.0);
  assert.strictEqual(CORE.casingScale(10.0, 20.0, dur, 1.6), 1.6);
  assert.strictEqual(CORE.casingScale(10.0, 20.0, dur, 0.75), 0.75);
  assert.strictEqual(CORE.casingScale(0, 20.0, dur, 1.6), 0.0016);
  const halfFade = dur * 0.5;
  const t = 0.5;
  const smooth = t * t * (3 - 2 * t);
  assert.ok(Math.abs(CORE.casingScale(halfFade, 20.0, dur, 1.0) - smooth) < 1e-4);
  assert.ok(Math.abs(CORE.casingScale(halfFade, 20.0, dur, 1.6) - smooth * 1.6) < 1e-4);

  // 4. Casing eject velocity with weapon impulse multiplier
  const baseVel = CORE.casingEjectVelocity(1, 0, 0, 0, 0);
  assert.strictEqual(baseVel.x, 1.6);
  assert.strictEqual(baseVel.y, 1.4);
  assert.strictEqual(baseVel.z, 0);

  const smgVel = CORE.casingEjectVelocity(1, 0, 0, 0, 0, 1.15);
  assert.ok(Math.abs(smgVel.x - 1.6 * 1.15) < 1e-4);
  assert.strictEqual(smgVel.y, 1.4);

  const srVel = CORE.casingEjectVelocity(1, 0, 0, 0, 0, 0.75);
  assert.ok(Math.abs(srVel.x - 1.6 * 0.75) < 1e-4);

  // 5. Tactical slide dust VFX params per action & speed
  const pJump = CORE.slideDustVfxParams('jump', 6.0);
  assert.strictEqual(pJump.count, 9);
  assert.strictEqual(pJump.spread, 1.35);
  assert.strictEqual(pJump.scale, 1.25);
  assert.strictEqual(pJump.color0, 0x8a8076);
  assert.strictEqual(pJump.color1, 0x5a544e);

  const pStart = CORE.slideDustVfxParams('start', 6.0);
  assert.strictEqual(pStart.count, 7);
  assert.strictEqual(pStart.spread, 1.15);
  assert.strictEqual(pStart.scale, 1.05);

  const pCancel = CORE.slideDustVfxParams('cancel', 6.0);
  assert.strictEqual(pCancel.count, 5);
  assert.strictEqual(pCancel.spread, 0.90);
  assert.strictEqual(pCancel.scale, 0.85);

  const pMantle = CORE.slideDustVfxParams('mantle', 6.0);
  assert.strictEqual(pMantle.count, 6);
  assert.strictEqual(pMantle.spread, 1.0);
  assert.strictEqual(pMantle.scale, 0.95);

  const pStop = CORE.slideDustVfxParams('stop', 6.0);
  assert.strictEqual(pStop.count, 4);
  assert.strictEqual(pStop.spread, 0.75);
  assert.strictEqual(pStop.scale, 0.75);

  // Speed scaling: higher speed increases particle density and spread
  const pFast = CORE.slideDustVfxParams('start', 9.0);
  assert.strictEqual(pFast.count, Math.round(7 * 1.5));
  assert.ok(Math.abs(pFast.spread - 1.15 * 1.5) < 1e-4);

  const pSlow = CORE.slideDustVfxParams('start', 3.0);
  assert.strictEqual(pSlow.count, Math.round(7 * 0.6));
  assert.ok(Math.abs(pSlow.spread - 1.15 * 0.6) < 1e-4);
});


test('v162 visual polish: ballistic tracer caliber scaling and impact flash sphere dimensions', () => {
  // 1. Constants
  assert.strictEqual(CORE.TRACER_CALIBER_SCALE_SMG, 0.80);
  assert.strictEqual(CORE.TRACER_CALIBER_SCALE_AR, 1.00);
  assert.strictEqual(CORE.TRACER_CALIBER_SCALE_BR, 1.30);
  assert.strictEqual(CORE.TRACER_CALIBER_SCALE_SR, 1.75);

  // 2. Ballistic tracer caliber scale
  assert.strictEqual(CORE.tracerCaliberScale('SMG'), 0.80);
  assert.strictEqual(CORE.tracerCaliberScale('AR'), 1.00);
  assert.strictEqual(CORE.tracerCaliberScale('BR'), 1.30);
  assert.strictEqual(CORE.tracerCaliberScale('SR'), 1.75);
  assert.strictEqual(CORE.tracerCaliberScale('smg'), 0.80);
  assert.strictEqual(CORE.tracerCaliberScale('br'), 1.30);
  assert.strictEqual(CORE.tracerCaliberScale('unknown'), 1.00);
  assert.strictEqual(CORE.tracerCaliberScale(null), 1.00);

  // 3. Ballistic tracer thickness scaling
  assert.ok(Math.abs(CORE.tracerThicknessScale(0.1, 0.1, 1.0) - 1.0) < 1e-4);
  assert.ok(Math.abs(CORE.tracerThicknessScale(0.1, 0.1, 0.8) - 0.8) < 1e-4);
  assert.ok(Math.abs(CORE.tracerThicknessScale(0.1, 0.1, 1.75) - 1.75) < 1e-4);
  assert.ok(Math.abs(CORE.tracerThicknessScale(0.05, 0.1, 1.30) - 0.65) < 1e-4);
  assert.strictEqual(CORE.tracerThicknessScale(0, 0.1, 1.0), 0.1);
  assert.ok(Math.abs(CORE.tracerThicknessScale(0.1, 0.1) - 1.0) < 1e-4);

  // 4. Impact flash sphere caliber scale & scaling
  assert.strictEqual(CORE.IMPACT_FLASH_SCALE_SMG, 0.75);
  assert.strictEqual(CORE.IMPACT_FLASH_SCALE_AR, 1.00);
  assert.strictEqual(CORE.IMPACT_FLASH_SCALE_BR, 1.25);
  assert.strictEqual(CORE.IMPACT_FLASH_SCALE_SR, 1.60);

  assert.strictEqual(CORE.impactFlashCaliberScale('SMG'), 0.75);
  assert.strictEqual(CORE.impactFlashCaliberScale('AR'), 1.00);
  assert.strictEqual(CORE.impactFlashCaliberScale('BR'), 1.25);
  assert.strictEqual(CORE.impactFlashCaliberScale('SR'), 1.60);
  assert.strictEqual(CORE.impactFlashCaliberScale('smg'), 0.75);
  assert.strictEqual(CORE.impactFlashCaliberScale(null), 1.00);

  assert.ok(Math.abs(CORE.impactVfxScale(0.05, 0.05, 1.0) - 1.0) < 1e-4);
  assert.ok(Math.abs(CORE.impactVfxScale(0.05, 0.05, 0.75) - 0.75) < 1e-4);
  assert.ok(Math.abs(CORE.impactVfxScale(0.05, 0.05, 1.60) - 1.60) < 1e-4);
  assert.ok(Math.abs(CORE.impactVfxScale(0.05, 0.05) - 1.0) < 1e-4);
  assert.strictEqual(CORE.impactVfxScale(0, 0.05), 0.001);
});
