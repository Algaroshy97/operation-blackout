'use strict';
// Core rules: Collision/AABB, occlusion, ray grid, navigation, enemy AI and combat.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/ai_nav.test.js
const { test, assert, path, CORE, ARENA, STEP_H, grenadeBox, box } = require('./_shared');

test('fast grenade sweep catches a thin vertical obstacle between frames', () => {
  const wall = grenadeBox(0, 1, 0, 0.08, 2, 4);
  const hit = CORE.sweepGrenade({ x: -1, y: 1, z: 0 }, { x: 1, y: 1, z: 0 }, 0.11, [wall]);
  assert.ok(hit, 'the grenade must collide even when its endpoint is past the wall');
  assert.ok(hit.t > 0 && hit.t < 1, `expected an in-flight hit, got t=${hit && hit.t}`);
  assert.deepStrictEqual(hit.normal, { x: -1, y: 0, z: 0 });
});


test('grenade sweep ignores obstacles outside the segment', () => {
  const wall = grenadeBox(0, 1, 0, 0.08, 2, 4);
  assert.strictEqual(CORE.sweepGrenade({ x: -1, y: 1, z: 5 }, { x: 1, y: 1, z: 5 }, 0.11, [wall]), null);
});


test('grenade sweep resolves an initial overlap with the outward face normal', () => {
  const collider = grenadeBox(0, 1, 0, 2, 2, 2);
  const hit = CORE.sweepGrenade({ x: 0, y: 1, z: 0 }, { x: 1, y: 1, z: 0 }, 0.11, [collider]);
  assert.ok(hit, 'an overlapped grenade must still produce a collision');
  assert.strictEqual(hit.t, 0, 'initial overlap is resolved immediately');
  assert.deepStrictEqual(hit.normal, { x: 1, y: 0, z: 0 },
    'outward movement must use the exit face, not a fallback Z normal');
  assert.ok(hit.initialOverlap);
  assert.ok(hit.pushOut > 0);
});


// ---------------------------------------------------------------- BUG-09
test('BUG-09: spawn validation rejects points inside solid geometry', () => {
  // Dead centre of the NE warehouse block.
  assert.strictEqual(CORE.isSpawnValid(28, -28, ARENA, STEP_H, 1.8), false);
  // Open ground near the south edge.
  assert.strictEqual(CORE.isSpawnValid(0, 38, ARENA, STEP_H, 1.8), true);
});


test('BUG-09: low cover is steppable, so it never invalidates a spawn', () => {
  const lowCrate = [{ min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 0.4, z: 1 } }];
  assert.strictEqual(CORE.isSpawnValid(0, 0, lowCrate, STEP_H, 1.8), true);
  const tallCrate = [{ min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 1.5, z: 1 } }];
  assert.strictEqual(CORE.isSpawnValid(0, 0, tallCrate, STEP_H, 1.8), false);
});


// ---------------------------------------------------------------- BUG-01
test('BUG-01: nav grid marks walls blocked and open ground walkable', () => {
  const nav = CORE.buildNavGrid(ARENA, { stepH: STEP_H });
  const wall = CORE.worldToCell(nav, 9, 4.5);      // central building east wall
  const open = CORE.worldToCell(nav, 0, 20);       // open courtyard
  assert.strictEqual(CORE.isWalkable(nav, wall), false);
  assert.strictEqual(CORE.isWalkable(nav, open), true);
});


test('BUG-01: the 2nd-floor slab does not block the ground floor beneath it', () => {
  const nav = CORE.buildNavGrid(ARENA, { stepH: STEP_H });
  // (0,0) is inside the building footprint, under the slab at y 3.65-4.15.
  assert.strictEqual(CORE.isWalkable(nav, CORE.worldToCell(nav, 0, 0)), true);
});


test('BUG-01: every ring spawn point can reach a player inside the central building', () => {
  const nav = CORE.buildNavGrid(ARENA, { stepH: STEP_H });
  CORE.computeFlowField(nav, 0, 0);                // player at building centre
  const R = 90 / 2 - 6 - 6;
  const unreachable = [];
  for (let a = 0; a < 12; a++) {
    const ang = a / 12 * Math.PI * 2;
    const x = Math.cos(ang) * R, z = Math.sin(ang) * R;
    if (CORE.navDistanceAt(nav, x, z) === CORE.UNREACHABLE) unreachable.push([+x.toFixed(1), +z.toFixed(1)]);
  }
  assert.deepStrictEqual(unreachable, [],
    'these spawn points cannot path to the player: ' + JSON.stringify(unreachable));
});


test('BUG-01: flow direction always reduces distance-to-goal', () => {
  const nav = CORE.buildNavGrid(ARENA, { stepH: STEP_H });
  CORE.computeFlowField(nav, 0, 0);
  const dir = { x: 0, z: 0 };
  // The corner that used to wedge enemies against the building's outside face.
  let x = 25, z = 25, steps = 0;
  let d = CORE.navDistanceAt(nav, x, z);
  assert.notStrictEqual(d, CORE.UNREACHABLE);
  while (d > 0 && steps < 400) {
    const got = CORE.flowDirAt(nav, x, z, dir);
    assert.ok(got, `flow field gave no direction at (${x.toFixed(1)}, ${z.toFixed(1)})`);
    x += dir.x * 0.5; z += dir.z * 0.5;
    const nd = CORE.navDistanceAt(nav, x, z);
    assert.ok(nd <= d, `distance increased from ${d} to ${nd}`);
    d = nd; steps++;
  }
  assert.ok(d === 0, `never arrived; stalled at distance ${d} after ${steps} steps`);
});


test('BUG-01: an agent walking the flow field reaches the player from every ring point', () => {
  const nav = CORE.buildNavGrid(ARENA, { stepH: STEP_H });
  const goal = { x: 0, z: 0 };
  CORE.computeFlowField(nav, goal.x, goal.z);
  const dir = { x: 0, z: 0 };
  const R = 33;
  const failures = [];
  for (let a = 0; a < 12; a++) {
    const ang = a / 12 * Math.PI * 2;
    let x = Math.cos(ang) * R, z = Math.sin(ang) * R;
    let t = 0;
    // 4.9 m/s chase speed, 60 Hz, 30 s budget.
    while (t < 30 && CORE.horizDist(x, z, goal.x, goal.z) > 2.0) {
      const got = CORE.flowDirAt(nav, x, z, dir);
      if (!got) break;
      x += dir.x * 4.9 / 60; z += dir.z * 4.9 / 60;
      t += 1 / 60;
    }
    if (CORE.horizDist(x, z, goal.x, goal.z) > 2.0) {
      failures.push({ from: [+(Math.cos(ang) * R).toFixed(1), +(Math.sin(ang) * R).toFixed(1)], stalledAt: [+x.toFixed(1), +z.toFixed(1)] });
    }
  }
  assert.deepStrictEqual(failures, [],
    'agents failed to reach the player: ' + JSON.stringify(failures));
});


test('BUG-01: flow field recompute is fast enough to run several times a second', () => {
  const nav = CORE.buildNavGrid(ARENA, { stepH: STEP_H });
  for (let i = 0; i < 5; i++) CORE.computeFlowField(nav, (i % 20) - 10, (i % 14) - 7);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 50; i++) CORE.computeFlowField(nav, (i % 20) - 10, (i % 14) - 7);
  const msPerFlood = Number(process.hrtime.bigint() - t0) / 1e6 / 50;
  assert.ok(msPerFlood < 3, `flood took ${msPerFlood.toFixed(3)} ms, budget is 3 ms`);
});


// ---------------------------------------------------------------- BUG-04
test('BUG-04: the external staircase is not a walkable AI route', () => {
  const nav = CORE.buildNavGrid(ARENA, { stepH: STEP_H });
  // Mid-staircase, where enemies used to climb to y=3.2 and wedge forever.
  assert.strictEqual(CORE.isWalkable(nav, CORE.worldToCell(nav, 0, 9.5)), false);
  // The bottom step is only 0.4 m and stays steppable for the player.
  assert.strictEqual(CORE.blocksWalker({ min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 0.4, z: 1 } }, STEP_H, 1.8), false);
});


// ---------------------------------------------------------------- stuck detector
test('stuck detector escalates repath then teleport, and resets on movement', () => {
  const s = {};
  assert.strictEqual(CORE.updateStuck(s, 0, 0, 0.1), 'ok');       // first call anchors
  let sawRepath = false;
  for (let i = 0; i < 30; i++) {                                   // 3 s pinned
    if (CORE.updateStuck(s, 0, 0, 0.1) === 'repath') sawRepath = true;
  }
  assert.ok(sawRepath, 'should have asked for a repath by 3 s');
  let sawTeleport = false;
  for (let i = 0; i < 60; i++) {
    if (CORE.updateStuck(s, 0, 0, 0.1) === 'teleport') sawTeleport = true;
  }
  assert.ok(sawTeleport, 'should have escalated to teleport by 8 s');
  assert.strictEqual(CORE.updateStuck(s, 5, 5, 0.1), 'ok');        // moved: reset
  assert.strictEqual(s.stuckT, 0);
});


test('stall tracking is gated off once an enemy has arrived', () => {
  // Regression: an enemy holding at its stop distance is stationary ON PURPOSE.
  // Feeding that to the stall detector classed every arrived attacker as stuck and
  // teleported it away, so waves never resolved (observed: 80 relocations in 240 s).
  assert.strictEqual(CORE.isClosingDistance('chase', 25, 1.9), true);
  assert.strictEqual(CORE.isClosingDistance('chase', 1.85, 1.9), false, 'arrived and holding');
  assert.strictEqual(CORE.isClosingDistance('chase', 3.0, 1.9), false, 'inside the slack band');
  assert.strictEqual(CORE.isClosingDistance('strafe', 25, 1.9), false, 'riflemen hold angles on purpose');
  assert.strictEqual(CORE.isClosingDistance('idle', 25, 1.9), false);
  assert.strictEqual(CORE.isClosingDistance('chase', 25, 2.6), true, 'tank stop distance');
});


test('stuck detector does not fire for a moving enemy', () => {
  const s = {};
  let x = 0;
  for (let i = 0; i < 200; i++) {
    x += 4.9 / 60;
    assert.strictEqual(CORE.updateStuck(s, x, 0, 1 / 60), 'ok');
  }
});


// ---------------------------------------------------------------- PERF-02
test('ray grid returns every item the ray actually crosses', () => {
  const grid = CORE.buildRayGrid({ cell: 8, halfExtent: 56 });
  // three boxes strung along +x at z = 0
  CORE.rayGridInsert(grid, 0, 9, -1, 11, 1);
  CORE.rayGridInsert(grid, 1, 29, -1, 31, 1);
  CORE.rayGridInsert(grid, 2, 49, -1, 51, 1);
  CORE.rayGridInsert(grid, 3, 9, 39, 11, 41);      // far off-axis, must NOT be returned
  const out = [];
  CORE.rayGridQuery(grid, -50, 0, 1, 0, 120, out);
  const got = out.slice().sort();
  assert.deepStrictEqual(got, [0, 1, 2], 'on-axis boxes hit, off-axis box excluded');
});


test('ray grid never misses a box a brute-force scan would hit', () => {
  // Randomised cross-check against the ground truth the grid is meant to accelerate.
  let rng = 12345;
  const rand = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const boxes = [];
  const grid = CORE.buildRayGrid({ cell: 8, halfExtent: 56 });
  for (let i = 0; i < 150; i++) {
    const x = rand() * 90 - 45, z = rand() * 90 - 45;
    const w = 1 + rand() * 6, d = 1 + rand() * 6;
    const b = { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 };
    boxes.push(b);
    CORE.rayGridInsert(grid, i, b.minX, b.minZ, b.maxX, b.maxZ);
  }
  // 2-D slab test: does the ray segment cross this box's XZ footprint?
  function segmentHitsBox(ox, oz, dx, dz, maxDist, b) {
    let t0 = 0, t1 = maxDist;
    for (const [o, d, lo, hi] of [[ox, dx, b.minX, b.maxX], [oz, dz, b.minZ, b.maxZ]]) {
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return false; continue; }
      let a = (lo - o) / d, c = (hi - o) / d;
      if (a > c) { const tmp = a; a = c; c = tmp; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, c);
      if (t0 > t1) return false;
    }
    return true;
  }
  const out = [];
  let checked = 0, totalCandidates = 0;
  for (let r = 0; r < 300; r++) {
    const ox = rand() * 90 - 45, oz = rand() * 90 - 45;
    const ang = rand() * Math.PI * 2;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    const maxDist = 120;
    CORE.rayGridQuery(grid, ox, oz, dx, dz, maxDist, out);
    const candidates = new Set(out);
    totalCandidates += out.length; checked++;
    for (let i = 0; i < boxes.length; i++) {
      if (segmentHitsBox(ox, oz, dx, dz, maxDist, boxes[i])) {
        assert.ok(candidates.has(i),
          `ray ${r} truly crosses box ${i} but the grid did not return it`);
      }
    }
  }
  // and it must actually narrow things down, or it is pointless
  const avg = totalCandidates / checked;
  assert.ok(avg < boxes.length * 0.6,
    `grid returned ${avg.toFixed(1)} of ${boxes.length} candidates on average — not narrowing enough`);
});


test('ray grid handles axis-aligned and degenerate rays without hanging', () => {
  const grid = CORE.buildRayGrid({ cell: 8, halfExtent: 56 });
  CORE.rayGridInsert(grid, 0, -1, -1, 1, 1);
  const out = [];
  CORE.rayGridQuery(grid, 0, -50, 0, 1, 120, out);      // straight +z
  assert.ok(out.includes(0));
  CORE.rayGridQuery(grid, -50, 0, 1, 0, 120, out);      // straight +x
  assert.ok(out.includes(0));
  CORE.rayGridQuery(grid, 0, 0, 0, 0, 120, out);        // zero direction: must terminate
  assert.ok(Array.isArray(out));
});


test('progress tracking catches an agent that circles without ever arriving', () => {
  // updateStuck only catches an agent that stops moving. One that orbits the
  // player moves constantly while never closing, and the wave waits on it forever.
  const s = {};
  assert.strictEqual(CORE.updateProgress(s, 30, 0.1), 'ok', 'first sample anchors');
  // closing steadily: never flagged
  for (let d = 29; d > 3; d -= 0.5) {
    assert.strictEqual(CORE.updateProgress(s, d, 0.1), 'ok', `flagged while closing at ${d}`);
  }
  // now orbit at a fixed distance
  const orbit = {};
  CORE.updateProgress(orbit, 12, 0.1);
  let flagged = false;
  for (let i = 0; i < 200; i++) {
    if (CORE.updateProgress(orbit, 12 + Math.sin(i) * 0.4, 0.1) === 'reposition') flagged = true;
  }
  assert.ok(flagged, 'an orbiting agent must eventually be repositioned');
});


test('progress tracking does not fire for slow but real progress', () => {
  const s = {};
  CORE.updateProgress(s, 40, 1 / 60);
  let flagged = false;
  // 0.25 m/s toward the player — slow, but genuinely arriving
  for (let d = 40; d > 2; d -= 0.25 / 60) {
    if (CORE.updateProgress(s, d, 1 / 60) === 'reposition') flagged = true;
  }
  assert.ok(!flagged, 'steady approach must never be treated as a stall');
});


// ---------------------------------------------------------------- LOS occlusion
test('segment occlusion detects a wall between two points', () => {
  const wall = [{ min: { x: -5, y: 0, z: -0.4 }, max: { x: 5, y: 4, z: 0.4 } }];
  // straight through the wall
  assert.strictEqual(CORE.segmentBlocked(0, 1.5, -6, 0, 1.5, 6, wall), true);
  // around the end of it
  assert.strictEqual(CORE.segmentBlocked(9, 1.5, -6, 9, 1.5, 6, wall), false);
  // over the top
  assert.strictEqual(CORE.segmentBlocked(0, 6, -6, 0, 6, 6, wall), false);
  // parallel to it, never crossing
  assert.strictEqual(CORE.segmentBlocked(-6, 1.5, 3, 6, 1.5, 3, wall), false);
});


test('segment occlusion agrees with the real arena geometry', () => {
  // Through the central building from one side to the other: blocked.
  assert.strictEqual(CORE.segmentBlocked(0, 1.5, -25, 0, 1.5, 25, ARENA), true);
  // Open ground well away from anything: clear.
  assert.strictEqual(CORE.segmentBlocked(-40, 1.5, 15, -40, 1.5, 25, ARENA), false);
});


test('segment occlusion ignores geometry beyond the endpoint', () => {
  const farWall = [{ min: { x: -5, y: 0, z: 20 }, max: { x: 5, y: 4, z: 21 } }];
  // target stops short of the wall
  assert.strictEqual(CORE.segmentBlocked(0, 1.5, 0, 0, 1.5, 10, farWall), false);
  // target past it
  assert.strictEqual(CORE.segmentBlocked(0, 1.5, 0, 0, 1.5, 30, farWall), true);
});


test('segment occlusion handles degenerate and axis-aligned rays', () => {
  const box = [{ min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } }];
  assert.strictEqual(CORE.segmentBlocked(0, 1, 0, 0, 1, 0, box), false, 'zero-length segment');
  assert.strictEqual(CORE.segmentBlocked(0, 1, -5, 0, 1, 5, box), true, 'straight +z');
  assert.strictEqual(CORE.segmentBlocked(-5, 1, 0, 5, 1, 0, box), true, 'straight +x');
  assert.strictEqual(CORE.segmentBlocked(0, -5, 0, 0, 5, 0, box), true, 'straight +y');
  assert.strictEqual(CORE.segmentBlocked(0, 9, -5, 0, 9, 5, box), false, 'passes above');
});


// ---- Smoke as a line-of-sight volume ----
test('smoke blocks a sight line that passes through it', () => {
  assert.strictEqual(
    CORE.smokeBlocks(0, 1.5, 0, 0, 1.5, 20, [{ x: 0, y: 1.5, z: 10, r: 6 }]), true);
});


test('smoke does not block a line that misses it', () => {
  assert.strictEqual(
    CORE.smokeBlocks(0, 1.5, 0, 0, 1.5, 20, [{ x: 30, y: 1.5, z: 10, r: 6 }]), false,
    'beside the line');
  assert.strictEqual(
    CORE.smokeBlocks(0, 1.5, 0, 0, 1.5, 20, [{ x: 0, y: 40, z: 10, r: 6 }]), false,
    'far above the line — the test is 3-D, not a floor plan');
});


test('smoke beyond the end of the sight line does not block it', () => {
  // The classic bug in this shape of test: using the infinite line instead of the
  // segment, so a cloud behind the SHOOTER or past the TARGET blocks the shot.
  assert.strictEqual(
    CORE.smokeBlocks(0, 1.5, 0, 0, 1.5, 4, [{ x: 0, y: 1.5, z: 40, r: 6 }]), false,
    'past the target');
  assert.strictEqual(
    CORE.smokeBlocks(0, 1.5, 0, 0, 1.5, 20, [{ x: 0, y: 1.5, z: -40, r: 6 }]), false,
    'behind the shooter');
});


test('a degenerate sight line still answers correctly', () => {
  assert.strictEqual(CORE.smokeBlocks(5, 1, 5, 5, 1, 5, [{ x: 5, y: 1, z: 5, r: 2 }]), true);
  assert.strictEqual(CORE.smokeBlocks(5, 1, 5, 5, 1, 5, [{ x: 50, y: 1, z: 5, r: 2 }]), false);
});


test('no clouds means no blocking, and a missing list is not a crash', () => {
  assert.strictEqual(CORE.smokeBlocks(0, 1, 0, 0, 1, 20, []), false);
  assert.strictEqual(CORE.smokeBlocks(0, 1, 0, 0, 1, 20, null), false);
  assert.strictEqual(CORE.smokeBlocks(0, 1, 0, 0, 1, 20, undefined), false);
});


test('the sphere test uses the closest point on the segment', () => {
  // A cloud beside the midpoint blocks; the same cloud beside an endpoint does not.
  assert.strictEqual(CORE.segmentHitsSphere(0, 0, 0, 0, 0, 10, 3, 0, 5, 3.5), true);
  assert.strictEqual(CORE.segmentHitsSphere(0, 0, 0, 0, 0, 10, 3, 0, 5, 2), false);
});


// ---- Elites (SYS-06) ----
test('elites do not appear before their wave and are capped after it', () => {
  for (let n = 1; n < CORE.ELITE_FROM_WAVE; n++) {
    assert.strictEqual(CORE.eliteChance(n), 0, 'wave ' + n);
    assert.strictEqual(CORE.rollElite(n, 0), false, 'not even on a zero roll');
  }
  assert.ok(CORE.eliteChance(CORE.ELITE_FROM_WAVE) > 0);
  let prev = 0;
  for (let n = CORE.ELITE_FROM_WAVE; n <= 60; n++) {
    const c = CORE.eliteChance(n);
    assert.ok(c >= prev, 'the chance must not fall as waves climb');
    assert.ok(c <= 0.3, 'wave ' + n + ' at ' + c + ' — elites must stay rare');
    prev = c;
  }
});


test('an elite is worth more than it costs to kill', () => {
  assert.ok(CORE.ELITE.hpMul > 1, 'it has to take longer');
  assert.ok(CORE.ELITE.scoreMul > 1 && CORE.ELITE.creditMul > 1,
    'and pay for the time, or it is just a bullet sponge');
  assert.ok(CORE.ELITE.scoreMul >= CORE.ELITE.hpMul * 0.8,
    'the reward must roughly track the extra health');
});


test('the elite roll respects its own chance', () => {
  const c = CORE.eliteChance(20);
  assert.strictEqual(CORE.rollElite(20, c - 0.0001), true);
  assert.strictEqual(CORE.rollElite(20, c), false, 'the boundary is exclusive');
  assert.strictEqual(CORE.rollElite(20, 0.99), false);
});


test('resolveAabbXZ detects overlap, calculates minimum pushout axis and coordinate, and mutates out without allocations', () => {
  const box = { min: { x: -5, y: 0, z: -10 }, max: { x: 5, y: 2, z: 10 } };
  const r = 0.5;

  // Fully outside bounds on each axis
  assert.strictEqual(CORE.resolveAabbXZ(6.0, 0, r, box), null, 'outside +x');
  assert.strictEqual(CORE.resolveAabbXZ(-6.0, 0, r, box), null, 'outside -x');
  assert.strictEqual(CORE.resolveAabbXZ(0, 11.0, r, box), null, 'outside +z');
  assert.strictEqual(CORE.resolveAabbXZ(0, -11.0, r, box), null, 'outside -z');

  // Exact boundary edge is outside / non-colliding
  assert.strictEqual(CORE.resolveAabbXZ(5.5, 0, r, box), null, 'on +x boundary');
  assert.strictEqual(CORE.resolveAabbXZ(-5.5, 0, r, box), null, 'on -x boundary');

  // Penetrating near +x face: center is at x=0, z=0. Point at x=5.2, z=0.
  // x overlap px = 5 + 0.5 - 5.2 = 0.3. z overlap pz = 10 + 0.5 - 0 = 10.5.
  // px < pz, so push along x to +5.5.
  const hitXPlus = CORE.resolveAabbXZ(5.2, 0, r, box);
  assert.ok(hitXPlus !== null);
  assert.strictEqual(hitXPlus.axis, 'x');
  assert.strictEqual(hitXPlus.val, 5.5);

  // Penetrating near -x face: point at x=-5.2, z=0 -> push to -5.5
  const hitXMinus = CORE.resolveAabbXZ(-5.2, 0, r, box);
  assert.ok(hitXMinus !== null);
  assert.strictEqual(hitXMinus.axis, 'x');
  assert.strictEqual(hitXMinus.val, -5.5);

  // Penetrating near +z face: point at x=0, z=10.2 -> push to +10.5
  const hitZPlus = CORE.resolveAabbXZ(0, 10.2, r, box);
  assert.ok(hitZPlus !== null);
  assert.strictEqual(hitZPlus.axis, 'z');
  assert.strictEqual(hitZPlus.val, 10.5);

  // Penetrating near -z face: point at x=0, z=-10.2 -> push to -10.5
  const hitZMinus = CORE.resolveAabbXZ(0, -10.2, r, box);
  assert.ok(hitZMinus !== null);
  assert.strictEqual(hitZMinus.axis, 'z');
  assert.strictEqual(hitZMinus.val, -10.5);

  // Reusing output descriptor object
  const reusable = { axis: '', val: 0 };
  const res = CORE.resolveAabbXZ(5.1, 0, r, box, reusable);
  assert.strictEqual(res, reusable, 'must return the same object reference');
  assert.strictEqual(reusable.axis, 'x');
  assert.strictEqual(reusable.val, 5.5);

  // Tolerates invalid/missing inputs
  assert.strictEqual(CORE.resolveAabbXZ(0, 0, r, null), null);
  assert.strictEqual(CORE.resolveAabbXZ(0, 0, r, {}), null);
  assert.strictEqual(CORE.resolveAabbXZ(0, 0, -1, box).axis, 'x');
});


test('enemyMeleeDamage scales with archetype, wave progression, difficulty, and elite status', () => {
  // Wave 1 standard runner (base 18, diff 1.0, not elite): 18 + 0.4 = 18.4
  const runnerW1 = CORE.enemyMeleeDamage(18, false, 1, 1.0, false);
  assert.ok(Math.abs(runnerW1 - 18.4) < 1e-6);

  // Wave 1 heavy tank (base 18 + 10 tank bonus, diff 1.0): 28 + 0.4 = 28.4
  const tankW1 = CORE.enemyMeleeDamage(18, true, 1, 1.0, false);
  assert.ok(Math.abs(tankW1 - 28.4) < 1e-6);

  // Wave 10 runner with difficulty multiplier 1.25: (18 + 4.0) * 1.25 = 27.5
  const runnerW10 = CORE.enemyMeleeDamage(18, false, 10, 1.25, false);
  assert.ok(Math.abs(runnerW10 - 27.5) < 1e-6);

  // Elite runner at wave 12: (18 + 4.8) * 1.0 * 1.35 = 30.78
  const eliteRunner = CORE.enemyMeleeDamage(18, false, 12, 1.0, true);
  assert.ok(Math.abs(eliteRunner - (22.8 * 1.35)) < 1e-6);

  // Elite tank at wave 12: (18 + 10 + 4.8) * 1.0 * 1.35 = 44.28
  const eliteTank = CORE.enemyMeleeDamage(18, true, 12, 1.0, true);
  assert.ok(Math.abs(eliteTank - (32.8 * 1.35)) < 1e-6);

  // Safe fallbacks for missing/invalid arguments
  const fallback = CORE.enemyMeleeDamage();
  assert.ok(fallback > 0);
});


test('enemyRangedDamage scales with wave progression, difficulty, and elite status', () => {
  // Wave 1 rifleman (base 8, diff 1.0, not elite): 8 + 0.35 = 8.35
  const rifleW1 = CORE.enemyRangedDamage(8, 1, 1.0, false);
  assert.ok(Math.abs(rifleW1 - 8.35) < 1e-6);

  // Wave 10 rifleman with difficulty multiplier 1.3: (8 + 3.5) * 1.3 = 14.95
  const rifleW10 = CORE.enemyRangedDamage(8, 10, 1.3, false);
  assert.ok(Math.abs(rifleW10 - 14.95) < 1e-6);

  // Elite rifleman at wave 12: (8 + 4.2) * 1.0 * 1.35 = 16.47
  const eliteRifle = CORE.enemyRangedDamage(8, 12, 1.0, true);
  assert.ok(Math.abs(eliteRifle - (12.2 * 1.35)) < 1e-6);

  // Safe fallbacks for missing/invalid arguments
  const fallback = CORE.enemyRangedDamage();
  assert.ok(fallback > 0);
});


test('resolveVerticalBounds, findFloorY, and hasCrouchHeadroom resolve vertical collision queries correctly', () => {
  const colliders = [
    { min: { x: -5, y: 0, z: -5 }, max: { x: 5, y: 1.5, z: 5 } },
    { min: { x: -5, y: 4.0, z: -5 }, max: { x: 5, y: 5.0, z: 5 } },
    { min: { x: 20, y: 0, z: 20 }, max: { x: 25, y: 2.0, z: 25 } }
  ];

  // Stand-on candidate within step height (feet = 1.0, stepH = 0.6 -> maxStep = 1.6, box top = 1.5)
  // Ceiling overhead (feet = 1.0, ceiling slab bottom = 4.0)
  const out = { floorY: 0, ceilY: 0 };
  const bounds = CORE.resolveVerticalBounds(0, 0, 0.4, colliders, 1.0, 0.6, 0, out);
  assert.strictEqual(bounds, out, 'mutates and returns provided out reference');
  assert.strictEqual(out.floorY, 1.5, 'detects highest stand-on floor');
  assert.strictEqual(out.ceilY, 4.0, 'detects lowest ceiling slab overhead');

  // Obstacle too high to step onto (feet = 0.5, stepH = 0.6 -> maxStep = 1.1 < 1.5)
  const boundsHigh = CORE.resolveVerticalBounds(0, 0, 0.4, colliders, 0.5, 0.6, 0);
  assert.strictEqual(boundsHigh.floorY, 0, 'floor remains at ground when obstacle exceeds step height');
  assert.strictEqual(boundsHigh.ceilY, 4.0, 'ceiling is still detected');

  // Completely outside any collider
  const boundsOut = CORE.resolveVerticalBounds(50, 50, 0.4, colliders, 0, 0.6, -1);
  assert.strictEqual(boundsOut.floorY, -1, 'preserves custom groundY when no colliders overlap');
  assert.strictEqual(boundsOut.ceilY, Infinity, 'ceiling is Infinity when nothing is overhead');

  // Empty / null colliders fallback
  const emptyBounds = CORE.resolveVerticalBounds(0, 0, 0.4, [], 0, 0.6, 0);
  assert.strictEqual(emptyBounds.floorY, 0);
  assert.strictEqual(emptyBounds.ceilY, Infinity);

  // findFloorY fast-path
  const f1 = CORE.findFloorY(0, 0, 0.4, colliders, 1.0, 0.6, 0);
  assert.strictEqual(f1, 1.5);
  const f2 = CORE.findFloorY(0, 0, 0.4, colliders, 0.5, 0.6, 0);
  assert.strictEqual(f2, 0);
  const fOutside = CORE.findFloorY(50, 50, 0.4, colliders, 0, 0.6, 0);
  assert.strictEqual(fOutside, 0);

  // hasCrouchHeadroom
  const lowSlab = [{ min: { x: -2, y: 1.0, z: -2 }, max: { x: 2, y: 2.0, z: 2 } }];
  // Slab overlaps top (1.35 > min 1.0) and bottom (-0.3 < max 2.0) -> blocked
  assert.strictEqual(CORE.hasCrouchHeadroom(0, 0, 0.4, 1.2, 1.7, lowSlab), false);
  // Clear position outside the slab
  assert.strictEqual(CORE.hasCrouchHeadroom(10, 10, 0.4, 1.2, 1.7, lowSlab), true);
  // High slab entirely above head (min 4.0 > top 1.35)
  const highSlab = [{ min: { x: -2, y: 4.0, z: -2 }, max: { x: 2, y: 5.0, z: 2 } }];
  assert.strictEqual(CORE.hasCrouchHeadroom(0, 0, 0.4, 1.2, 1.7, highSlab), true);
});


test('enemyBaseHealth and enemyMaxHealth scale archetype, wave progression, difficulty, and elite status', () => {
  // Verify scale constants
  assert.strictEqual(CORE.ENEMY_HEALTH_SCALE[0], 1.0, 'runner scale');
  assert.strictEqual(CORE.ENEMY_HEALTH_SCALE[1], 1.35, 'rifleman scale');
  assert.strictEqual(CORE.ENEMY_HEALTH_SCALE[2], 3.2, 'tank scale standardizes 320 HP');
  assert.strictEqual(CORE.ENEMY_HEALTH_SCALE[3], 2.2, 'shielded advancer scale');
  assert.strictEqual(CORE.ENEMY_HEALTH_SCALE[4], 0.55, 'scout scale');
  assert.strictEqual(CORE.ENEMY_HEALTH_SCALE[5], 1.2, 'grenadier scale');

  // Base health resolution
  assert.strictEqual(CORE.enemyBaseHealth(0, 100), 100);
  assert.strictEqual(CORE.enemyBaseHealth(1, 100), 135);
  assert.strictEqual(CORE.enemyBaseHealth(2, 100), 320);
  assert.strictEqual(CORE.enemyBaseHealth(3, 100), 220);
  assert.strictEqual(CORE.enemyBaseHealth(4, 100), 55);
  assert.strictEqual(CORE.enemyBaseHealth(5, 100), 120);
  assert.strictEqual(CORE.enemyBaseHealth(99, 100), 100, 'unrecognized kind falls back to 1.0x');

  // Wave 1 regular difficulty: waveHpMultiplier(1) = 1.0, diffHp = 1.0, not elite
  assert.strictEqual(CORE.enemyMaxHealth(0, 100, 1, 15, 1.0, 1.0, false), 100);
  assert.strictEqual(CORE.enemyMaxHealth(2, 100, 1, 15, 1.0, 1.0, false), 320);

  // Wave 5 scaling: waveHpMultiplier(5) = 1 + 0.06 * 4 = 1.24 -> 100 * 1.24 = 124
  const w5Runner = CORE.enemyMaxHealth(0, 100, 5, 15, 1.0, 1.0, false);
  assert.strictEqual(w5Runner, 124);

  // Veteran difficulty (1.25x HP multiplier)
  const vetTank = CORE.enemyMaxHealth(2, 100, 1, 15, 1.25, 1.0, false);
  assert.strictEqual(vetTank, 400); // 320 * 1.25 = 400

  // Special wave modifier (e.g. Ironclad 1.5x)
  const specialScout = CORE.enemyMaxHealth(4, 100, 1, 15, 1.0, 1.5, false);
  assert.strictEqual(specialScout, Math.round(55 * 1.5)); // 83

  // Elite multiplier (CORE.ELITE.hpMul = 2.2)
  const eliteTank = CORE.enemyMaxHealth(2, 100, 1, 15, 1.0, 1.0, true);
  assert.strictEqual(eliteTank, Math.round(320 * 2.2)); // 704

  // Fallbacks for missing/corrupt values
  assert.ok(CORE.enemyMaxHealth(0) > 0);
  assert.ok(CORE.enemyMaxHealth() > 0);
});


test('enemyAccuracy computes wave-scaled rifleman accuracy and obeys caps and special bonuses', () => {
  // Wave 1 base accuracy: 0.5 + 1 * 0.035 = 0.535
  const w1Acc = CORE.enemyAccuracy(0.5, 0.035, 1, 0.75, 0);
  assert.ok(Math.abs(w1Acc - 0.535) < 1e-6);

  // Wave 5 accuracy: 0.5 + 5 * 0.035 = 0.675
  const w5Acc = CORE.enemyAccuracy(0.5, 0.035, 5, 0.75, 0);
  assert.ok(Math.abs(w5Acc - 0.675) < 1e-6);

  // Wave 10 accuracy: 0.5 + 10 * 0.035 = 0.85 -> capped at 0.75
  const w10Acc = CORE.enemyAccuracy(0.5, 0.035, 10, 0.75, 0);
  assert.strictEqual(w10Acc, 0.75);

  // Special wave accuracy bonus (e.g. Deadeye +0.10) raises cap and accuracy
  const bonusAcc = CORE.enemyAccuracy(0.5, 0.035, 10, 0.75, 0.10);
  assert.strictEqual(bonusAcc, 0.85);

  // Safe defaults and corrupt input handling
  const fallback = CORE.enemyAccuracy();
  assert.ok(fallback >= 0 && fallback <= 1);
});


test('playerBulletDamage computes ballistic damage with headshots, distance falloff, and surface penetration', () => {
  // Point-blank body shot (no falloff, no penetration loss)
  const bodyClose = CORE.playerBulletDamage(26, false, 1.8, 10, 120, 1.0);
  assert.strictEqual(bodyClose, 26);

  // Point-blank headshot: 26 * 1.8 = 46.8
  const headClose = CORE.playerBulletDamage(26, true, 1.8, 10, 120, 1.0);
  assert.ok(Math.abs(headClose - 46.8) < 1e-6);

  // Falloff at max range: minMul = 0.65 -> 26 * 0.65 = 16.9
  const bodyFar = CORE.playerBulletDamage(26, false, 1.8, 120, 120, 1.0);
  assert.ok(Math.abs(bodyFar - 16.9) < 1e-6);

  // Through cover penetration (50% power remaining)
  const bodyPen = CORE.playerBulletDamage(26, false, 1.8, 10, 120, 0.5);
  assert.strictEqual(bodyPen, 13);

  // Safe defaults
  const fallback = CORE.playerBulletDamage();
  assert.ok(fallback > 0);
});


test('shieldMultiplier calculates frontal damage absorption and permits rear or flank hits', () => {
  assert.strictEqual(CORE.SHIELD_ARC_COS, 0.5);
  assert.strictEqual(CORE.SHIELD_ABSORB_RATIO, 0.85);

  // Non-shielded enemies take 100% damage regardless of hit angle
  assert.strictEqual(CORE.shieldMultiplier(0, 0, 0, 0, 0, 5), 1.0);
  assert.strictEqual(CORE.shieldMultiplier(1, 0, 0, 0, 0, 5), 1.0);
  assert.strictEqual(CORE.shieldMultiplier(2, 0, 0, 0, 0, 5), 1.0);

  // Shielded advancer (kind 3) facing +Z (yaw = 0):
  // Facing vector: fx = sin(0) = 0, fz = cos(0) = 1
  // Head-on hit from front (0, 5): dx = 0, dz = 5 -> facing dot = 1.0 > 0.5 -> 0.15
  const frontHit = CORE.shieldMultiplier(3, 0, 0, 0, 0, 5);
  assert.ok(Math.abs(frontHit - 0.15) < 1e-6, 'head-on shot absorbed to 15%');

  // Rear hit from back (0, -5): dx = 0, dz = -5 -> facing dot = -1.0 <= 0.5 -> 1.0
  const rearHit = CORE.shieldMultiplier(3, 0, 0, 0, 0, -5);
  assert.strictEqual(rearHit, 1.0, 'rear shot fully connects');

  // Flank hit from side (5, 0): dx = 5, dz = 0 -> facing dot = 0.0 <= 0.5 -> 1.0
  const flankHit = CORE.shieldMultiplier(3, 0, 0, 0, 5, 0);
  assert.strictEqual(flankHit, 1.0, 'flank shot fully connects');

  // Missing or non-finite parameters safely return 1.0
  assert.strictEqual(CORE.shieldMultiplier(3, 0, 0, 0, undefined, undefined), 1.0);
  assert.strictEqual(CORE.shieldMultiplier(3, NaN, 0, 0, 5, 0), 1.0);
});


// ---------------------------------------------------------------- AGENT SEPARATION & PERFORMANCE RULES
test('enemySeparationRadius returns pre-computed radii for agent archetypes', () => {
  assert.strictEqual(CORE.ENEMY_SEPARATION_RADIUS[0], 0.85);
  assert.strictEqual(CORE.ENEMY_SEPARATION_RADIUS[1], 0.85);
  assert.strictEqual(CORE.ENEMY_SEPARATION_RADIUS[2], 1.1);
  assert.strictEqual(CORE.ENEMY_SEPARATION_RADIUS[3], 0.85);
  assert.strictEqual(CORE.ENEMY_SEPARATION_RADIUS[4], 0.85);
  assert.strictEqual(CORE.ENEMY_SEPARATION_RADIUS[5], 0.85);

  assert.strictEqual(CORE.enemySeparationRadius(0), 0.85);
  assert.strictEqual(CORE.enemySeparationRadius(1), 0.85);
  assert.strictEqual(CORE.enemySeparationRadius(2), 1.1);
  assert.strictEqual(CORE.enemySeparationRadius(3), 0.85);
  assert.strictEqual(CORE.enemySeparationRadius(4), 0.85);
  assert.strictEqual(CORE.enemySeparationRadius(5), 0.85);
  assert.strictEqual(CORE.enemySeparationRadius(99), 0.85);
  assert.strictEqual(CORE.enemySeparationRadius(), 0.85);
});


test('resolveSeparationPush computes zero-allocation push displacement with early rejection', () => {
  const out = { pushX: 0, pushZ: 0, applied: false };

  // 1) Fast axis rejection: separated along X
  const rejectedX = CORE.resolveSeparationPush(0, 0, 0.85, 2.0, 0, 0.85, out);
  assert.strictEqual(rejectedX, false);
  assert.strictEqual(out.applied, false);
  assert.strictEqual(out.pushX, 0);

  // 2) Fast axis rejection: separated along Z
  const rejectedZ = CORE.resolveSeparationPush(0, 0, 0.85, 0, 1.8, 0.85, out);
  assert.strictEqual(rejectedZ, false);
  assert.strictEqual(out.applied, false);

  // 3) Diagonal corner rejection (within AABB box but outside circular radius)
  // dx = 1.3, dz = 1.3 => rr = 1.7. dx < rr, dz < rr, but dx^2 + dz^2 = 3.38 > 2.89
  const rejectedDiag = CORE.resolveSeparationPush(0, 0, 0.85, 1.3, 1.3, 0.85, out);
  assert.strictEqual(rejectedDiag, false);
  assert.strictEqual(out.applied, false);

  // 4) Coincident/near-zero guard (distance <= 1e-4) to prevent NaN/Infinity normal
  const coincident = CORE.resolveSeparationPush(5, 5, 0.85, 5, 5, 0.85, out);
  assert.strictEqual(coincident, false);
  assert.strictEqual(out.applied, false);

  // 5) Pure 1D overlap along X: ax=0, bx=1.0, ar=0.85, br=0.85 => rr=1.7, d=1.0
  // push = (1.7 - 1.0) * 0.5 = 0.35. normal = (1, 0)
  const pushed1D = CORE.resolveSeparationPush(0, 0, 0.85, 1.0, 0, 0.85, out);
  assert.strictEqual(pushed1D, true);
  assert.strictEqual(out.applied, true);
  assert.ok(Math.abs(out.pushX - 0.35) < 1e-6);
  assert.strictEqual(out.pushZ, 0);

  // 6) Diagonal 2D overlap: dx=0.6, dz=0.8 => d=1.0. ar=0.85, br=1.1 (tank) => rr=1.95
  // push = (1.95 - 1.0) * 0.5 = 0.475. nx = 0.6, nz = 0.8
  const pushed2D = CORE.resolveSeparationPush(0, 0, 0.85, 0.6, 0.8, 1.1, out);
  assert.strictEqual(pushed2D, true);
  assert.strictEqual(out.applied, true);
  assert.ok(Math.abs(out.pushX - 0.6 * 0.475) < 1e-6);
  assert.ok(Math.abs(out.pushZ - 0.8 * 0.475) < 1e-6);
});


test('pruneHitTimestamps and canRegisterHit enforce sliding window rate limit without allocations', () => {
  assert.strictEqual(CORE.MELEE_CAP_WINDOW, 0.8);
  assert.strictEqual(CORE.MELEE_CAP_MAX_HITS, 2);

  // In-place pruning of expired timestamps
  const hits = [10.0, 10.3, 10.8];
  // At now = 11.0 with 0.8s window: hits >= 10.2 remain (10.3, 10.8)
  const remaining = CORE.pruneHitTimestamps(hits, 11.0, 0.8);
  assert.strictEqual(remaining, 2);
  assert.strictEqual(hits.length, 2);
  assert.strictEqual(hits[0], 10.3);
  assert.strictEqual(hits[1], 10.8);

  // Pruning when all are expired
  const allExpired = [1.0, 2.0];
  const countZero = CORE.pruneHitTimestamps(allExpired, 10.0, 0.8);
  assert.strictEqual(countZero, 0);
  assert.strictEqual(allExpired.length, 0);

  // Non-array safety
  assert.strictEqual(CORE.pruneHitTimestamps(null, 10.0), 0);

  // canRegisterHit rate gating
  const activeHits = [10.4, 10.7];
  assert.strictEqual(CORE.canRegisterHit(activeHits, 11.0, 0.8, 2), false, '2 active hits reach cap');
  assert.strictEqual(CORE.canRegisterHit([10.7], 11.0, 0.8, 2), true, '1 active hit allows hit');
  assert.strictEqual(CORE.canRegisterHit([], 11.0, 0.8, 2), true, 'empty history allows hit');
});


test('snapToTexel rounds world coordinates to shadow texel increments', () => {
  const texel = 0.037109375; // 76 / 2048
  assert.strictEqual(CORE.snapToTexel(0, texel), 0);
  assert.strictEqual(CORE.snapToTexel(0.037, texel), texel);
  assert.strictEqual(CORE.snapToTexel(0.01, texel), 0);
  assert.strictEqual(CORE.snapToTexel(1.234, 0.05), 1.25);
  assert.strictEqual(CORE.snapToTexel(-1.234, 0.05), -1.25);

  // Non-finite or invalid fallback
  assert.strictEqual(CORE.snapToTexel(NaN, 0.05), 0);
  assert.strictEqual(CORE.snapToTexel(5.5, 0), 5.5);
  assert.strictEqual(CORE.snapToTexel(5.5, -1), 5.5);
});


test('canEnemyMelee, enemyMeleeReach, and enemyAttackCooldown configure archetype melee attributes', () => {
  // Archetypes that can melee: 0 (runner), 2 (tank), 3 (shielded), 4 (scout)
  assert.strictEqual(CORE.canEnemyMelee(0), true, 'runner can melee');
  assert.strictEqual(CORE.canEnemyMelee(2), true, 'tank can melee');
  assert.strictEqual(CORE.canEnemyMelee(3), true, 'shielded can melee');
  assert.strictEqual(CORE.canEnemyMelee(4), true, 'scout can melee');
  assert.strictEqual(CORE.canEnemyMelee(1), false, 'rifleman does not melee');
  assert.strictEqual(CORE.canEnemyMelee(5), false, 'grenadier does not melee');

  // Melee reach: Tank has +0.9m reach, others have +0.4m
  assert.strictEqual(CORE.enemyMeleeReach(2, 2.1), 3.0, 'tank melee reach is extended');
  assert.strictEqual(CORE.enemyMeleeReach(0, 2.1), 2.5, 'standard melee reach');
  assert.strictEqual(CORE.enemyMeleeReach(3, 2.1), 2.5);

  // Melee attack cooldown: Tank has 2.4s recovery, others have 1.6s
  assert.strictEqual(CORE.enemyAttackCooldown(2), 2.4, 'tank has longer melee recovery');
  assert.strictEqual(CORE.enemyAttackCooldown(0), 1.6, 'standard melee recovery');
  assert.strictEqual(CORE.enemyAttackCooldown(4), 1.6);
});


test('evaluateCombatEnemies calculates living hostiles and nearest distance with zero allocations', () => {
  const enemies = [
    { pos: { x: 10, y: 0, z: 0 }, dead: false },
    { pos: { x: 0, y: 0, z: 6 }, dead: false },
    { pos: { x: 1, y: 0, z: 1 }, dead: true }, // dead corpse ignored
    null
  ];

  const result = CORE.evaluateCombatEnemies(enemies, 0, 0);
  assert.strictEqual(result.aliveCount, 2);
  assert.strictEqual(result.nearestEnemy, 6);

  // Reusable output object mutation
  const out = { aliveCount: 0, nearestEnemy: undefined };
  const mutated = CORE.evaluateCombatEnemies(enemies, 0, 0, out);
  assert.strictEqual(mutated, out);
  assert.strictEqual(out.aliveCount, 2);
  assert.strictEqual(out.nearestEnemy, 6);

  // No alive enemies returns nearest undefined
  const noEnemies = [
    { pos: { x: 10, y: 0, z: 0 }, dead: true }
  ];
  const emptyRes = CORE.evaluateCombatEnemies(noEnemies, 0, 0);
  assert.strictEqual(emptyRes.aliveCount, 0);
  assert.strictEqual(emptyRes.nearestEnemy, undefined);
  assert.strictEqual(CORE.evaluateCombatEnemies([], 0, 0).aliveCount, 0);
  assert.strictEqual(CORE.evaluateCombatEnemies(null, 0, 0).aliveCount, 0);
});


test('ballistic spread cone, aim assist dynamics, enemy combat state kinetics, mantle & grenade loft rules govern weapon handling, targeting, and mobility balance (v110 balance tuning)', () => {
  // 1) Constants
  assert.strictEqual(CORE.SPREAD_LONGITUDINAL_SCALE, 0.3);
  assert.strictEqual(CORE.AIM_ASSIST_HEAD_THRESHOLD, 0.55);
  assert.strictEqual(CORE.AIM_ASSIST_HEAD_PRIORITY, 1.8);
  assert.strictEqual(CORE.AIM_ASSIST_PULL_WEIGHT, 0.25);
  assert.strictEqual(CORE.AIM_ASSIST_TRACK_RATE, 3.5);
  assert.strictEqual(CORE.AIM_ASSIST_CHEST_OFFSET, 1.0);
  assert.strictEqual(CORE.AIM_ASSIST_HEAD_OFFSET, 1.68);
  assert.strictEqual(CORE.BULLET_MAGNET_Y_OFFSET, 1.1);
  assert.strictEqual(CORE.ENEMY_SPAWN_DURATION, 0.5);
  assert.strictEqual(CORE.ENEMY_STRAFE_MAX_T, 6.0);
  assert.strictEqual(CORE.GRENADIER_STRAFE_RANGE, 34);
  assert.strictEqual(CORE.GRENADIER_STRAFE_DURATION, 2.5);
  assert.strictEqual(CORE.RIFLEMAN_STRAFE_DURATION, 2.0);
  assert.strictEqual(CORE.RIFLEMAN_LOS_RETRY_DELAY, 0.4);
  assert.strictEqual(CORE.FLANK_STEER_WEIGHT, 0.45);
  assert.strictEqual(CORE.ENEMY_OVERLAP_MIN_DIST, 0.05);
  assert.strictEqual(CORE.ENEMY_SHOT_CHEST_Y_OFFSET, 0.2);
  assert.strictEqual(CORE.MANTLE_DURATION, 0.35);
  assert.strictEqual(CORE.MANTLE_COYOTE_GRACE, 0.12);
  assert.strictEqual(CORE.GRENADE_PITCH_LOFT, 0.45);
  assert.strictEqual(CORE.GRENADE_COOLDOWN, 0.8);
  assert.strictEqual(CORE.TACTICAL_SPEED_MUL, 1.15);
  assert.strictEqual(CORE.PLAYER_FLASH_SELF_MUL, 0.6);

  // 2) Ballistic spread vector & penetration power
  const spOut = { x: 0, y: 0, z: 0 };
  const spRes = CORE.ballisticSpreadVector(0, 0, -1, 0, 0.5, 0.5, 0.5, spOut);
  assert.strictEqual(spRes, spOut, 'ballisticSpreadVector mutates out parameter');
  assert.strictEqual(spOut.x, 0);
  assert.strictEqual(spOut.y, 0);
  assert.strictEqual(spOut.z, -1);

  CORE.ballisticSpreadVector(0, 0, -1, 0.1, 1.0, 0.5, 0.5, spOut);
  const expectedLen = Math.hypot(0.1, 0, -1);
  assert.ok(Math.abs(spOut.x - (0.1 / expectedLen)) < 1e-4);
  assert.ok(Math.abs(spOut.y - 0) < 1e-4);
  assert.ok(Math.abs(spOut.z - (-1 / expectedLen)) < 1e-4);

  // Default allocation when out is omitted
  const spAlloc = CORE.ballisticSpreadVector(0, 0, -1, 0, 0.5, 0.5, 0.5);
  assert.strictEqual(spAlloc.z, -1);

  // Bullet penetration power
  assert.strictEqual(CORE.bulletPenetrationPower('sr', 1.0), 1.6);
  assert.strictEqual(CORE.bulletPenetrationPower('sr', 1.25), 2.0);
  assert.strictEqual(CORE.bulletPenetrationPower('smg', 1.0), 0.4);
  assert.strictEqual(CORE.bulletPenetrationPower('ar', 1.0), 0.75);
  assert.strictEqual(CORE.bulletPenetrationPower('br', 1.0), 1.0);
  assert.strictEqual(CORE.bulletPenetrationPower('unknown', 1.0), 0.75, 'unknown weapons default to AR base');

  // 3) Aim assist: head candidate, angular deltas, and look tracking
  assert.strictEqual(CORE.isAimAssistHeadCandidate(0.2, 0.5), true);
  assert.strictEqual(CORE.isAimAssistHeadCandidate(0.3, 0.5), false);
  assert.strictEqual(CORE.isAimAssistHeadCandidate(0.1, 0.5, 0.4), true);

  const angOut = { yawDelta: 0, pitchDelta: 0 };
  const angRes = CORE.aimAssistAngularDeltas(-1, 0, 0, 0, 0, -1, angOut);
  assert.strictEqual(angRes, angOut, 'aimAssistAngularDeltas mutates out parameter');
  assert.ok(Math.abs(angOut.yawDelta - Math.PI / 2) < 1e-4);
  assert.ok(Math.abs(angOut.pitchDelta) < 1e-4);

  const lookOut = { yaw: 0, pitch: 0 };
  const lookRes = CORE.stepAimAssistLook(0, 0, 0.2, 0.1, 0.05, 3.5, lookOut);
  assert.strictEqual(lookRes, lookOut, 'stepAimAssistLook mutates out parameter');
  assert.ok(Math.abs(lookOut.yaw - 0.035) < 1e-4);
  assert.ok(Math.abs(lookOut.pitch - 0.0175) < 1e-4);

  // 4) Enemy AI state machine & kinematics
  const sOut = { state: '', stateT: 0, strafeT: 0, resetStateT: false };
  CORE.enemyAiNextState(0, 'spawn', 0.4, 10, true, 44, 16, sOut);
  assert.strictEqual(sOut.state, 'spawn');
  assert.strictEqual(sOut.resetStateT, false);

  CORE.enemyAiNextState(0, 'spawn', 0.55, 10, true, 44, 16, sOut);
  assert.strictEqual(sOut.state, 'chase');
  assert.strictEqual(sOut.resetStateT, true);

  // Rifleman (kind 1) strafe transition
  CORE.enemyAiNextState(1, 'chase', 1.0, 20, true, 44, 16, sOut);
  assert.strictEqual(sOut.state, 'strafe');
  assert.strictEqual(sOut.strafeT, CORE.RIFLEMAN_STRAFE_DURATION);

  // Grenadier (kind 5) fallback transition when too close
  CORE.enemyAiNextState(5, 'chase', 1.0, 10, true, 44, 16, sOut);
  assert.strictEqual(sOut.state, 'fallback');

  // Grenadier strafe transition
  CORE.enemyAiNextState(5, 'chase', 1.0, 25, true, 44, 16, sOut);
  assert.strictEqual(sOut.state, 'strafe');
  assert.strictEqual(sOut.strafeT, CORE.GRENADIER_STRAFE_DURATION);

  // Flank steering velocity
  const flOut = { x: 0, z: 0 };
  const flRes = CORE.stepFlankVelocity(0, -1, 1, 1.0, flOut);
  assert.strictEqual(flRes, flOut, 'stepFlankVelocity mutates out parameter');
  assert.ok(flOut.x > 0);
  assert.ok(flOut.z < 0);

  // Zero bias flank velocity returns original
  CORE.stepFlankVelocity(0, -1, 1, 0, flOut);
  assert.strictEqual(flOut.x, 0);
  assert.strictEqual(flOut.z, -1);

  // Player pushout separation
  const pushOut = { pushX: 0, pushZ: 0, applied: false };
  const pushRes = CORE.playerPushoutOffset(0.2, 0, 0, 0, 0, 0.2, 0.5, pushOut);
  assert.strictEqual(pushRes, pushOut, 'playerPushoutOffset mutates out parameter');
  assert.strictEqual(pushOut.applied, true);
  assert.ok(Math.abs(pushOut.pushX - 0.3) < 1e-4);
  assert.strictEqual(pushOut.pushZ, 0);

  // No overlap case
  CORE.playerPushoutOffset(1.0, 0, 0, 0, 0, 1.0, 0.5, pushOut);
  assert.strictEqual(pushOut.applied, false);
  assert.strictEqual(pushOut.pushX, 0);
  assert.strictEqual(pushOut.pushZ, 0);

  // Enemy aim target Y
  assert.strictEqual(CORE.enemyAimTargetY(1.7, 0.2), 1.5);
  assert.strictEqual(CORE.enemyAimTargetY(1.7), 1.5);
  assert.strictEqual(CORE.enemyAimTargetY(2.0, 0.5), 1.5);

  // 5) Mantle kinematics & grenade loft balance rules
  const m1 = CORE.stepMantleProgress(0.35, 0.175, 0.35);
  assert.strictEqual(m1.completed, false);
  assert.ok(Math.abs(m1.progressK - 0.5) < 1e-4);
  assert.ok(Math.abs(m1.remainingT - 0.175) < 1e-4);

  const m2 = CORE.stepMantleProgress(0.1, 0.2, 0.35);
  assert.strictEqual(m2.completed, true);
  assert.strictEqual(m2.progressK, 1.0);
  assert.strictEqual(m2.remainingT, 0);

  // Grenade throw velocity with pitch loft
  const gOut = { x: 0, y: 0, z: 0 };
  const gRes = CORE.grenadeThrowVelocity(0, 0, -1, 10, 0, gOut);
  assert.strictEqual(gRes, gOut, 'grenadeThrowVelocity mutates out parameter');
  assert.strictEqual(gOut.x, 0);
  assert.strictEqual(gOut.y, 0);
  assert.strictEqual(gOut.z, -10);

  CORE.grenadeThrowVelocity(0, 0, -1, 10, 0.45, gOut);
  const loftLen = Math.hypot(0, 0.45, -1);
  assert.strictEqual(gOut.x, 0);
  assert.ok(Math.abs(gOut.y - (0.45 / loftLen * 10)) < 1e-4);
  assert.ok(Math.abs(gOut.z - (-1 / loftLen * 10)) < 1e-4);

  // Self flash duration multiplier
  assert.ok(Math.abs(CORE.playerSelfFlashDuration(1.0, 3.0, 0.6) - CORE.flashDuration(1.0, 1.8)) < 1e-4);
});


test('tactical stance weapon recoil stability and enemy grenade/LOS combat balance rules (v114 balance tuning)', () => {
  // 1) Constants
  assert.strictEqual(CORE.STANCE_RECOIL_CROUCH, 0.80);
  assert.strictEqual(CORE.STANCE_RECOIL_SLIDE, 0.85);
  assert.strictEqual(CORE.STANCE_RECOIL_AIRBORNE, 1.25);
  assert.strictEqual(CORE.ENEMY_GRENADE_ARM_DURATION, 0.5);
  assert.strictEqual(CORE.ENEMY_LIVE_GRENADES_CAP, 6);
  assert.strictEqual(CORE.GRENADIER_INITIAL_NADE_DELAY, 3.0);
  assert.strictEqual(CORE.RIFLEMAN_INITIAL_NADE_DELAY, 6.0);
  assert.strictEqual(CORE.ENEMY_EYE_OFFSET_Y, 0.5);
  assert.strictEqual(CORE.ENEMY_LOS_JITTER, 0.3);
  assert.strictEqual(CORE.ENEMY_MELEE_COOLDOWN_SENTINEL, -1.0);
  assert.strictEqual(CORE.ENEMY_MELEE_RESET_MARGIN, 0.01);

  // 2) Stance recoil multipliers and effective recoil kick calculation
  assert.strictEqual(CORE.stanceRecoilMultiplier(false, false, false), 1.0, 'standing is baseline 1.0');
  assert.strictEqual(CORE.stanceRecoilMultiplier(true, false, false), 0.80, 'crouching provides 20% recoil reduction');
  assert.strictEqual(CORE.stanceRecoilMultiplier(false, true, false), 0.85, 'sliding provides 15% recoil reduction');
  assert.strictEqual(CORE.stanceRecoilMultiplier(false, false, true), 1.25, 'airborne suffers 25% recoil penalty');
  assert.strictEqual(CORE.stanceRecoilMultiplier(true, false, true), 1.25, 'airborne overrides crouch');

  const kOut = { pitchKick: 0, yawKick: 0 };
  const kRes = CORE.effectiveRecoilKick(0.014, 0.006, 1.5, 2.0, 0.80, kOut);
  assert.strictEqual(kRes, kOut, 'effectiveRecoilKick mutates out parameter');
  assert.ok(Math.abs(kOut.pitchKick - (0.014 * 2.0 * 0.80)) < 1e-6);
  assert.ok(Math.abs(kOut.yawKick - (0.006 * 1.5 * 0.80)) < 1e-6);

  // Default stance multiplier fallback
  CORE.effectiveRecoilKick(0.014, 0.006, 1.0, 1.0, undefined, kOut);
  assert.ok(Math.abs(kOut.pitchKick - 0.014) < 1e-6);
  assert.ok(Math.abs(kOut.yawKick - 0.006) < 1e-6);

  // 3) Enemy initial grenade delay and live grenade spawn gating
  assert.strictEqual(CORE.enemyInitialGrenadeDelay(5), 3.0, 'grenadier initial throw delay is 3s');
  assert.strictEqual(CORE.enemyInitialGrenadeDelay(1), 6.0, 'rifleman cover flush throw delay is 6s');
  assert.strictEqual(CORE.enemyInitialGrenadeDelay(0), Infinity, 'runners never throw frags');
  assert.strictEqual(CORE.enemyInitialGrenadeDelay(2), Infinity, 'tanks never throw frags');

  assert.strictEqual(CORE.canSpawnEnemyGrenade(3, 6), true);
  assert.strictEqual(CORE.canSpawnEnemyGrenade(5, 6), true);
  assert.strictEqual(CORE.canSpawnEnemyGrenade(6, 6), false);
  assert.strictEqual(CORE.canSpawnEnemyGrenade(7, 6), false);

  // 4) Enemy grenade velocity calculation with arc loft and directional jitter
  const gOut = { x: 0, y: 0, z: 0 };
  const gRes = CORE.enemyGrenadeVelocity(10, 0, 10, 12, 0.55, 0.5, 0.5, 1.2, gOut);
  assert.strictEqual(gRes, gOut, 'enemyGrenadeVelocity mutates out parameter');
  const expLen = Math.hypot(1.0, 0.55, 0);
  assert.ok(Math.abs(gOut.x - (1.0 / expLen * 12)) < 1e-4);
  assert.ok(Math.abs(gOut.y - (0.55 / expLen * 12)) < 1e-4);
  assert.ok(Math.abs(gOut.z) < 1e-4);

  // Non-zero random jitter test
  CORE.enemyGrenadeVelocity(0, 10, 10, 12, 0.55, 1.0, 0.0, 1.2, gOut);
  assert.ok(Math.abs(gOut.x - 0.6) < 1e-4, 'jitter applied to x');
  assert.ok(Math.abs(gOut.z - (1.0 / expLen * 12 - 0.6)) < 1e-4, 'jitter applied to z');

  // 5) Enemy eye height and LOS target coord sampling
  assert.strictEqual(CORE.enemyEyeHeight(0, 0, 0.95, 0.5), 1.45, 'runner eye height');
  assert.strictEqual(CORE.enemyEyeHeight(0, 2, 0.95, 0.5), 0.95 * 1.25 + 0.5, 'tank eye height');
  assert.strictEqual(CORE.enemyEyeHeight(2.0, 0, 0.95, 0.5), 3.45, 'elevated eye height');

  assert.strictEqual(CORE.enemyLosTargetCoord(10, 0.5, 0.3), 10, 'center random seed produces exact coord');
  assert.ok(Math.abs(CORE.enemyLosTargetCoord(10, 1.0, 0.3) - 10.15) < 1e-4, 'max seed produces +0.15 jitter');
  assert.ok(Math.abs(CORE.enemyLosTargetCoord(10, 0.0, 0.3) - 9.85) < 1e-4, 'min seed produces -0.15 jitter');

  // 6) Enemy melee cooldown sentinel & reset predicate
  assert.strictEqual(CORE.isEnemyMeleeReset(-1.0, -1.0, 0.01), false, 'at sentinel is not reset yet');
  assert.strictEqual(CORE.isEnemyMeleeReset(-1.005, -1.0, 0.01), false, 'within margin is not reset yet');
  assert.strictEqual(CORE.isEnemyMeleeReset(-1.011, -1.0, 0.01), true, 'past margin is reset');
  assert.strictEqual(CORE.isEnemyMeleeReset(0.5, -1.0, 0.01), false, 'active swing is not reset');
  assert.strictEqual(CORE.isEnemyMeleeReset(undefined), false);
});


test('v150 performance optimization: flow field coordinate packing, diagonal walkability, and enemy footstep/hostiles culling rules', () => {
  // 1. Flow field coordinate packing & unpacking constants and rules
  assert.strictEqual(CORE.FLOW_FIELD_QUEUE_MASK, 0xffff);
  assert.strictEqual(CORE.FLOW_FIELD_QUEUE_SHIFT, 16);
  assert.strictEqual(CORE.packNavCell(15, 27), (27 << 16) | 15);
  assert.deepStrictEqual(CORE.unpackNavCell((27 << 16) | 15), { cx: 15, cz: 27 });
  assert.strictEqual(CORE.packNavCell(0, 0), 0);
  assert.deepStrictEqual(CORE.unpackNavCell(0), { cx: 0, cz: 0 });
  assert.strictEqual(CORE.packNavCell(91, 91), (91 << 16) | 91);
  assert.deepStrictEqual(CORE.unpackNavCell((91 << 16) | 91), { cx: 91, cz: 91 });

  // 2. Navigation diagonal step corner-cutting rule
  const blockedArr = [0, 1, 0, 0];
  assert.strictEqual(CORE.isNavDiagonalWalkable(blockedArr, 0, 2), true);
  assert.strictEqual(CORE.isNavDiagonalWalkable(blockedArr, 0, 1), false);
  assert.strictEqual(CORE.isNavDiagonalWalkable(blockedArr, 1, 2), false);

  // 3. Enemy footstep spatial range culling
  assert.strictEqual(CORE.ENEMY_FOOTSTEP_MAX_DIST, 30.0);
  assert.strictEqual(CORE.isTargetInFootstepRange(15.0, 30.0), true);
  assert.strictEqual(CORE.isTargetInFootstepRange(30.0, 30.0), false);
  assert.strictEqual(CORE.isTargetInFootstepRange(35.0, 30.0), false);
  assert.strictEqual(CORE.isTargetInFootstepRange(10.0), true);
  assert.strictEqual(CORE.isTargetInFootstepRange(32.0), false);
  assert.strictEqual(CORE.isTargetInFootstepRange(NaN), false);

  // 4. Hostiles remaining HUD change-gating
  assert.strictEqual(CORE.enemiesRemainingChanged(10, 9), true);
  assert.strictEqual(CORE.enemiesRemainingChanged(5, 5), false);
  assert.strictEqual(CORE.enemiesRemainingChanged(-1, 12), true);
  assert.strictEqual(CORE.syncEnemiesRemaining(8), 8);
  assert.strictEqual(CORE.syncEnemiesRemaining(NaN), 0);
});


test('suppression stacks per near miss, holds briefly, then bleeds off', () => {
  let l = CORE.suppressionAdd(0);
  assert.ok(l > 0.15 && l < 0.3, 'one stray round barely registers');
  for (let i = 0; i < 10; i++) l = CORE.suppressionAdd(l);
  assert.strictEqual(l, 1, 'a sustained burst caps at full suppression');
  assert.strictEqual(CORE.suppressionDecay(1, 0.1, CORE.SUPPRESS_HOLD - 0.01), 1);
  const d = CORE.suppressionDecay(1, 0.1, CORE.SUPPRESS_HOLD + 0.01);
  assert.ok(d < 1 && d > 0.85);
  assert.strictEqual(CORE.suppressionDecay(0.05, 1, 5), 0);
  assert.strictEqual(CORE.suppressionDecay(NaN, 0.1, 5), 0);
  assert.strictEqual(CORE.suppressionDecay(0.5, NaN, 5), 0.5);
  assert.ok(Math.abs(CORE.suppressionAdd(NaN) - CORE.suppressionAdd(0)) < 1e-12);
});


test('milestone 3: nav grid reaches all spawn points to anchor for both urban and snowy maps', () => {
  for (const mapId of ['urban', 'snowy']) {
    const def = CORE.getMapDef(mapId);
    assert.ok(def, `map def for ${mapId} must exist`);
    const nav = CORE.buildNavGrid(def.colliders, { stepH: STEP_H, cell: 1, walkerHeight: 1.8, agentRadius: 0.5 });
    assert.ok(nav, `nav grid for ${mapId} must build`);

    const p = def.playerSpawn || { x: 0, z: 0 };
    CORE.computeFlowField(nav, p.x, p.z);

    const unreachable = [];
    for (let i = 0; i < def.spawnPoints.length; i++) {
      const sp = def.spawnPoints[i];
      const d = CORE.navDistanceAt(nav, sp[0], sp[1]);
      if (d === CORE.UNREACHABLE) unreachable.push([+sp[0].toFixed(1), +sp[1].toFixed(1)]);
    }
    assert.deepStrictEqual(unreachable, [],
      `for map ${mapId}, these spawn points cannot path to player at (${p.x},${p.z}): ` + JSON.stringify(unreachable));
  }
});


test('milestone 3: domination flags and station layouts are valid and reachable for both maps', () => {
  for (const mapId of ['urban', 'snowy']) {
    const def = CORE.getMapDef(mapId);
    // Domination flags
    assert.strictEqual(def.dominationFlags.length, 3, `${mapId} must have exactly 3 flags`);
    for (const flag of def.dominationFlags) {
      assert.ok(['A', 'B', 'C'].includes(flag.name), `flag name must be A, B, or C: got ${flag.name}`);
      assert.strictEqual(typeof flag.x, 'number');
      assert.strictEqual(typeof flag.z, 'number');
      assert.ok(CORE.isSpawnValid(flag.x, flag.z, def.colliders, 0.6, 1.8, 0.4),
        `flag ${flag.name} at (${flag.x}, ${flag.z}) on ${mapId} must be in walkable open space`);
    }

    // Stations stand-points
    const badStations = [];
    const ring = CORE.BUY_RADIUS - 0.4;
    for (let i = 0; i < def.stationLayout.length; i++) {
      const st = def.stationLayout[i];
      let clear = 0;
      for (let a = 0; a < 12; a++) {
        const ang = a * Math.PI / 6;
        const x = st.x + Math.sin(ang) * ring, z = st.z + Math.cos(ang) * ring;
        if (Math.abs(x) > (def.worldSize / 2 - 2) || Math.abs(z) > (def.worldSize / 2 - 2)) continue;
        if (CORE.isSpawnValid(x, z, def.colliders, 0.6, 1.8, 0.45)) clear++;
      }
      if (clear === 0) badStations.push(`${st.kind}@${st.x},${st.z}`);
    }
    assert.deepStrictEqual(badStations, [],
      `on map ${mapId}, these stations have no clear stand points: ` + badStations.join(', '));
  }
});


test('generated 1.6m low cover protects a crouched bot on level ground', () => {
  const wall = [{min:{x:-2,y:0,z:-0.5}, max:{x:2,y:1.6,z:0.5}}];
  const nav = CORE.buildNavGrid(wall, {halfExtent:25, cell:1, agentRadius:0.5, stepH:0.6, walkerHeight:1.8});
  const point = CORE.generateCoverPoints(wall, nav, {standoff:0.8}).find(p => Math.abs(p.x) < 0.1 && p.z < -1);
  assert.ok(point); assert.equal(point.type, 'low');
  assert.equal(CORE.evalCoverOcclusion(point, 0, 1.7, 8, wall), true);
});


test('scaled bot cover rejects walls below its larger head', () => {
  const wall = [{min:{x:-2,y:0,z:-0.5}, max:{x:2,y:2.1,z:0.5}}];
  const point = {x:0,y:0,z:-1.3,nx:0,nz:-1,type:'high'};
  assert.equal(CORE.evalCoverOcclusion(point, 0, 2.4, 8, wall, 1.25), false);
});


test('standing cover is rejected when the standing head remains visible', () => {
  const wall = [{min:{x:-2,y:0,z:-0.5}, max:{x:2,y:1.7,z:0.5}}];
  const point = {x:0,y:0,z:-1.3,nx:0,nz:-1,type:'high'};
  assert.equal(CORE.segmentBlocked(0, 2, 8, 0, 1.9, -1.3, wall, 0), false);
  assert.equal(CORE.evalCoverOcclusion(point, 0, 2, 8, wall), false);
});


test('low cover is rejected when the crouched head remains visible', () => {
  const wall = [{min:{x:-2,y:0,z:-0.5}, max:{x:2,y:1,z:0.5}}];
  const point = {x:0,y:0,z:-1.3,nx:0,nz:-1,type:'low'};
  assert.equal(CORE.segmentBlocked(0, 1.7, 8, 0, 1.5, -1.3, wall, 0), false);
  assert.equal(CORE.evalCoverOcclusion(point, 0, 1.7, 8, wall), false);
});


test('milestone 5: cover point generation, occlusion evaluation, and scoring rules', () => {
  // 1. Generation on synthetic colliders
  const colliders = [
    // High cover: 4m wide, 3m high wall centered at (0, 1.5, 0), thickness 1m (z from -0.5 to 0.5)
    { min: { x: -2, y: 0, z: -0.5 }, max: { x: 2, y: 3, z: 0.5 }, mat: 'concrete' },
    // Low cover: 3m wide, 1m high barrier centered at (10, 0.5, 0), thickness 1m
    { min: { x: 8.5, y: 0, z: -0.5 }, max: { x: 11.5, y: 1.0, z: 0.5 }, mat: 'sandbag' }
  ];
  const nav = CORE.buildNavGrid(colliders, { halfExtent: 25, cell: 1, agentRadius: 0.5, stepH: 0.6, walkerHeight: 1.8 });
  const points = CORE.generateCoverPoints(colliders, nav, { standoff: 0.8 });
  assert.ok(Array.isArray(points), 'generateCoverPoints must return an array');
  assert.ok(points.length >= 4, 'colliders must yield multiple perimeter cover points');

  // Verify properties on generated points
  for (const pt of points) {
    assert.strictEqual(typeof pt.x, 'number');
    assert.strictEqual(typeof pt.y, 'number');
    assert.strictEqual(typeof pt.z, 'number');
    assert.strictEqual(typeof pt.nx, 'number');
    assert.strictEqual(typeof pt.nz, 'number');
    assert.ok(pt.type === 'low' || pt.type === 'high', 'type must be low or high');
    assert.ok(pt.height > 0.6, 'cover height must exceed step height');
    // Walkability
    const cellIdx = CORE.worldToCell(nav, pt.x, pt.z);
    assert.ok(CORE.isWalkable(nav, cellIdx), `cover point at (${pt.x}, ${pt.z}) must be walkable in navGrid`);
  }

  // Check types
  const lowPoints = points.filter(p => p.type === 'low');
  const highPoints = points.filter(p => p.type === 'high');
  assert.ok(lowPoints.length > 0, 'must detect low cover from 1.0m barrier');
  assert.ok(highPoints.length > 0, 'must detect high cover from 3.0m wall');

  // 2. Occlusion evaluation
  // Threat at (0, 1.7, 8) looking toward wall at z=0.
  // A cover point on the south side at (0, 0, -1.2) is behind the 3m wall.
  const southPt = points.find(p => Math.abs(p.x) < 1.0 && p.z < -0.5);
  assert.ok(southPt, 'should have a cover point behind wall');
  const occluded = CORE.evalCoverOcclusion(southPt, 0, 1.7, 8, colliders);
  assert.strictEqual(occluded, true, 'point behind 3m wall must be occluded from threat at z=8');

  // Point in open field (15, 0, 8) must not be occluded
  const openPt = { x: 15, y: 0, z: 8, nx: 0, nz: 1, type: 'high', height: 2 };
  const openOccluded = CORE.evalCoverOcclusion(openPt, 0, 1.7, 8, colliders);
  assert.strictEqual(openOccluded, false, 'open point must not be occluded');

  // 3. Scoring
  // Actor at (0, 0, -3), threat at (0, 1.7, 8).
  // South point (shielded by wall) must score much higher than a north point (at z=1.2, exposed to threat).
  const northPt = points.find(p => Math.abs(p.x) < 1.0 && p.z > 0.5);
  const scoreProtected = CORE.scoreCoverPoint(southPt, 0, -3, 0, 8, colliders);
  const scoreExposed = CORE.scoreCoverPoint(northPt, 0, -3, 0, 8, colliders);
  assert.ok(scoreProtected > scoreExposed + 50, `protected cover score (${scoreProtected}) must exceed exposed score (${scoreExposed}) by at least 50`);

  // 4. pickBestCoverPoint
  const best = CORE.pickBestCoverPoint(points, 0, -3, 0, 8, colliders);
  assert.ok(best, 'pickBestCoverPoint must return a candidate');
  assert.strictEqual(best, southPt, 'best cover point must be the shielded south point');

  // 5. Peeking positions
  const peekLeft = CORE.coverPeekPosition(southPt, 0, 8, -1);
  const peekRight = CORE.coverPeekPosition(southPt, 0, 8, 1);
  assert.ok(peekLeft.x !== southPt.x || peekLeft.z !== southPt.z, 'peek left must offset position');
  assert.ok(peekRight.x !== southPt.x || peekRight.z !== southPt.z, 'peek right must offset position');
  assert.notStrictEqual(peekLeft.x, peekRight.x, 'left and right peek must offset in opposite directions');

  // 6. Production arenas attach coverPoints to navGrid
  const urbanNav = CORE.buildNavGrid(CORE.MAP_DEFS.urban.colliders, { halfExtent: 46, cell: 1, stepH: 0.6, walkerHeight: 1.8, agentRadius: 0.5 });
  assert.ok(Array.isArray(urbanNav.coverPoints), 'urban navGrid must include coverPoints array');
  assert.ok(urbanNav.coverPoints.length >= 20, `urban arena must have at least 20 cover points, got ${urbanNav.coverPoints.length}`);

  const snowyNav = CORE.buildNavGrid(CORE.MAP_DEFS.snowy.colliders, { halfExtent: 50, cell: 1, stepH: 0.6, walkerHeight: 1.8, agentRadius: 0.5 });
  assert.ok(Array.isArray(snowyNav.coverPoints), 'snowy navGrid must include coverPoints array');
  assert.ok(snowyNav.coverPoints.length >= 20, `snowy compound must have at least 20 cover points, got ${snowyNav.coverPoints.length}`);
});
