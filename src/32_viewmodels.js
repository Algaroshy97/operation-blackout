// ============ VIEWMODELS: PROCEDURAL GUNS, ARMS, ANIMATION ============
'use strict';
// Every weapon is assembled from primitives at runtime (no model files): receivers,
// rails, optics with glowing reticles, magazines and bolts that animate, gloved
// hands and camo sleeves. The gunsmith loadout shows on the model: optic, barrel,
// underbarrel, magazine and stock each have a visible part.
//
// The gun lives in its own small scene, drawn by gunCamera after the world with a
// cleared depth buffer (see renderFrame in 65_postfx.js). That keeps it depth
// tested against itself — a hand in front of a grip, a scope over a receiver —
// which the old depthTest:false boxes could not do, while it still never clips
// into walls. gunCamera sits at the origin, so gun space IS view space.
function vmMat(params) {
  // Hex goes to the shader as-is, like every other colour in the game (colour
  // management is off; see 10_config_world.js).
  const m = new THREE.MeshStandardMaterial(params);
  if (SKY_ENV) { m.envMap = SKY_ENV; if (params.envMapIntensity === undefined) m.envMapIntensity = 0.45; }
  return m;
}
const VMAT = {
  polymer: vmMat({ color: 0x1b1c1f, roughness: 0.62, metalness: 0.1, normalMap: TEX.gunNoise.normalMap, normalScale: new THREE.Vector2(0.5, 0.5) }),
  metal: vmMat({ color: 0x26282c, roughness: 0.36, metalness: 0.85, normalMap: TEX.gunNoise.normalMap, normalScale: new THREE.Vector2(0.3, 0.3) }),
  steel: vmMat({ color: 0x5c6066, roughness: 0.26, metalness: 0.95 }),
  tube: vmMat({ color: 0x222428, roughness: 0.4, metalness: 0.8, side: THREE.DoubleSide }),
  fde: vmMat({ color: 0x8c7654, roughness: 0.6, metalness: 0.08, normalMap: TEX.gunNoise.normalMap, normalScale: new THREE.Vector2(0.5, 0.5) }),
  olive: vmMat({ color: 0x46503a, roughness: 0.8, metalness: 0.05, normalMap: TEX.camo.normalMap }),
  glove: vmMat({ color: 0x2c2926, roughness: 0.82, metalness: 0.02, normalMap: TEX.gunNoise.normalMap, envMapIntensity: 0.25 }),
  knuckle: vmMat({ color: 0x1a1918, roughness: 0.6, metalness: 0.1 }),
  sleeve: vmMat({ color: 0xc8c8c0, map: TEX.camo.map, normalMap: TEX.camo.normalMap, roughness: 0.95, envMapIntensity: 0.2 }),
  lens: vmMat({ color: 0x0b1420, roughness: 0.04, metalness: 1.0, envMapIntensity: 1.6 }),
  glass: vmMat({ color: 0x6a8aa8, roughness: 0.02, metalness: 0.6, transparent: true, opacity: 0.18, depthWrite: false }),
  brass: vmMat({ color: 0xd8a848, roughness: 0.3, metalness: 0.95 }),
  walnut: vmMat({ color: 0x5a3520, roughness: 0.5, metalness: 0.05, normalMap: TEX.gunNoise.normalMap, normalScale: new THREE.Vector2(0.4, 0.4) }),
  blade: vmMat({ color: 0x9aa0a8, roughness: 0.18, metalness: 1.0, envMapIntensity: 1.2 })
};
const VM_DOT = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.08, 0.05).multiplyScalar(14), toneMapped: false });
const VM_TRITIUM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1, 0.35).multiplyScalar(3) });
const VM_LASER = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.1, 0.06).multiplyScalar(6), toneMapped: false });
const VM_FLASH = new THREE.MeshBasicMaterial({ map: TEX.flash, color: new THREE.Color(1, 0.8, 0.5).multiplyScalar(6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });

// ---- the gun's own little world ----
const gunScene = new THREE.Scene();
gunScene.add(gunCamera);
const gunKey = new THREE.DirectionalLight(0xffc49a, 1.2 * LIGHT_COMPAT);
const gunFill = new THREE.HemisphereLight(0x8a9ac0, 0x2a2420, 0.55 * LIGHT_COMPAT);
gunScene.add(gunKey); gunScene.add(gunKey.target); gunScene.add(gunFill);
const _gunInvQ = new THREE.Quaternion();
// The key light follows the real sun direction in view space, so turning away
// from the sun puts the gun in its own shade.
function updateGunLighting() {
  _gunInvQ.copy(camera.quaternion).invert();
  gunKey.position.copy(SUN_SKY_DIR).applyQuaternion(_gunInvQ).multiplyScalar(5);
  gunKey.target.position.set(0, 0, 0);
}

// ---- primitive helpers ----
function vmBox(parent, w, h, d, x, y, z, mat, rx, ry, rz) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  if (rx || ry || rz) m.rotation.set(rx || 0, ry || 0, rz || 0);
  parent.add(m);
  return m;
}
// cylinder along z by default; r2 tapers it
function vmCyl(parent, r, len, x, y, z, mat, seg, r2, axis, open) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2 === undefined ? r : r2, r, len, seg || 14, 1, !!open), mat);
  if (axis === 'y') { /* native */ } else if (axis === 'x') m.rotation.z = Math.PI / 2; else m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
const _lA = new THREE.Vector3(), _lB = new THREE.Vector3(), _lY = new THREE.Vector3(0, 1, 0);
function vmLimb(parent, ax, ay, az, bx, by, bz, r0, r1, mat) {
  _lA.set(ax, ay, az); _lB.set(bx, by, bz);
  const len = _lA.distanceTo(_lB);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, len, 12), mat);
  m.position.copy(_lA).add(_lB).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(_lY, _lB.sub(_lA).normalize());
  parent.add(m);
  return m;
}
function vmRail(parent, len, x, y, z) {
  vmBox(parent, 0.024, 0.008, len, x, y, z, VMAT.metal);
  const n = Math.floor(len / 0.012);
  for (let i = 0; i < n; i++) vmBox(parent, 0.028, 0.006, 0.005, x, y + 0.006, z - len / 2 + (i + 0.5) * (len / n), VMAT.metal);
}
function vmGloveOval(parent, mat, x, y, z, rx, ry, rz) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), mat);
  mesh.position.set(x, y, z);
  mesh.scale.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

// Local -Z is the front of the grip, with mirrored palms and a lower wrist.
function vmHand(parent, x, y, z, side, rx, rz, style = side > 0 ? 'trigger' : 'support') {
  const g = new THREE.Group();
  g.name = style + ' grip';
  g.position.set(x, y, z);
  g.rotation.set(rx || 0, 0, rz || 0);
  vmGloveOval(g, VMAT.glove, side * 0.025, -0.006, 0.006, 0.018, 0.041, 0.033);
  for (let i = 0; i < 4; i++) {
    const index = i === 0 && style === 'trigger';
    const fingerY = 0.024 - i * 0.016;
    const fingerZ = index ? -0.046 : -0.035 + Math.max(0, i - 1) * 0.004;
    const tipX = index ? side * 0.012 : -side * (0.018 - i * 0.0015);
    const radius = 0.008 - i * 0.00055;
    vmLimb(g, side * 0.026, fingerY, -0.013, side * 0.015, fingerY, fingerZ, radius, radius, VMAT.glove);
    const tip = vmGloveOval(g, VMAT.glove, (side * 0.015 + tipX) / 2, fingerY - 0.002,
      fingerZ, Math.abs(side * 0.015 - tipX) / 2 + radius, radius, radius);
    tip.rotation.z = side * 0.12;
  }
  vmLimb(g, side * 0.025, 0.014, 0.028, -side * 0.012, 0.035, 0.015, 0.011, 0.008, VMAT.glove);
  vmGloveOval(g, VMAT.glove, -side * 0.014, 0.032, 0.004, 0.009, 0.009, 0.016);
  vmGloveOval(g, VMAT.knuckle, side * 0.039, 0.010, 0.000, 0.006, 0.024, 0.022);
  vmGloveOval(g, VMAT.glove, side * 0.018, -0.035, 0.023, 0.021, 0.022, 0.023);
  parent.add(g);
  return g;
}

function vmForearm(root, hand, ex, ey, ez) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.044, 1, 10), VMAT.sleeve);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.029, 0.034, 10), VMAT.glove);
  hand.forearm = {
    mesh, cuff, elbow: new THREE.Vector3(ex, ey, ez),
    wrist: new THREE.Vector3(hand.name === 'support grip' ? -0.018 : 0.018, -0.04, 0.029),
  };
  root.add(mesh, cuff);
  poseForearm(root, hand);
}

function poseForearm(root, hand) {
  const { mesh, cuff, wrist, elbow } = hand.forearm;
  hand.updateMatrix();
  _lA.copy(wrist).applyMatrix4(hand.matrix);
  if (hand.parent !== root) {
    hand.parent.updateMatrix();
    _lA.applyMatrix4(hand.parent.matrix);
  }
  _lB.subVectors(_lA, elbow);
  mesh.scale.set(1, _lB.length(), 0.88);
  mesh.position.copy(elbow).lerp(_lA, 0.5);
  mesh.quaternion.setFromUnitVectors(_lY, _lB.normalize());
  cuff.position.copy(_lA).addScaledVector(_lB, -0.01);
  cuff.quaternion.copy(mesh.quaternion);
}
function vmFlash(parent, z, y) {
  const g = new THREE.Group();
  g.position.set(0, y, z);
  const pg = new THREE.PlaneGeometry(0.16, 0.34);
  for (let i = 0; i < 2; i++) {
    const p = new THREE.Mesh(pg, VM_FLASH);
    p.rotation.set(Math.PI / 2, 0, i * Math.PI / 2);
    p.rotation.order = 'ZXY';
    p.position.z = -0.14;
    g.add(p);
  }
  g.add(new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), VM_FLASH));
  g.visible = false;
  parent.add(g);
  return g;
}
// Magazine: a curved stack of segments inside a group whose origin is the mag well.
function vmCurvedMag(parent, x, y, z, w, segs, segH, depth, curve, mat) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  for (let i = 0; i < segs; i++) {
    const s = vmBox(g, w, segH + 0.004, depth, 0, -segH / 2 - i * segH, -i * curve * 0.5, mat);
    s.rotation.x = -i * curve;
  }
  vmBox(g, w + 0.006, 0.012, depth + 0.006, 0, -segs * segH - 0.004, -(segs - 1) * curve * 0.5, mat);
  parent.add(g);
  return g;
}

// ---- optics (return the sight line: y and the eye-relief z of the rear aperture) ----
function vmIrons(g, frontZ, rearZ, railY) {
  // front sight tower
  vmBox(g, 0.014, 0.03, 0.014, 0, railY + 0.02, frontZ, VMAT.metal);
  // post
  vmBox(g, 0.003, 0.012, 0.003, 0, railY + 0.041, frontZ, VMAT.metal);
  const tri = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 6, 4), VM_TRITIUM);
  tri.position.set(0, railY + 0.047, frontZ); g.add(tri);
  // rear aperture housing
  vmBox(g, 0.03, 0.026, 0.018, 0, railY + 0.018, rearZ, VMAT.metal);
  vmBox(g, 0.008, 0.014, 0.02, -0.008, railY + 0.036, rearZ, VMAT.metal);
  vmBox(g, 0.008, 0.014, 0.02, 0.008, railY + 0.036, rearZ, VMAT.metal);
  return { y: railY + 0.047, z: rearZ };
}
function vmRedDot(g, z, railY) {
  vmBox(g, 0.03, 0.014, 0.05, 0, railY + 0.012, z, VMAT.metal);
  vmCyl(g, 0.019, 0.05, 0, railY + 0.04, z, VMAT.tube, 16, undefined, 'z', true);
  const glassM = vmCyl(g, 0.017, 0.002, 0, railY + 0.04, z - 0.024, VMAT.glass, 16);
  glassM.renderOrder = 5;
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0008, 8, 6), VM_DOT);
  dot.position.set(0, railY + 0.04, z - 0.02); g.add(dot);
  vmBox(g, 0.012, 0.012, 0.012, 0.022, railY + 0.04, z, VMAT.metal);
  return { y: railY + 0.04, z: z + 0.025 };
}
function vmAcog(g, z, railY) {
  const y = railY + 0.04;
  vmCyl(g, 0.02, 0.13, 0, y, z, VMAT.tube, 16, undefined, 'z', true);
  vmCyl(g, 0.026, 0.04, 0, y, z - 0.08, VMAT.tube, 16, 0.02, 'z', true);
  vmCyl(g, 0.022, 0.03, 0, y, z + 0.075, VMAT.tube, 16, undefined, 'z', true);
  const lens = vmCyl(g, 0.024, 0.002, 0, y, z - 0.1, VMAT.glass, 16); lens.renderOrder = 5;
  vmBox(g, 0.03, 0.022, 0.08, 0, railY + 0.017, z, VMAT.metal);
  // fibre on top
  vmBox(g, 0.008, 0.008, 0.06, 0, y + 0.024, z, VM_TRITIUM);
  const chev = new THREE.Mesh(new THREE.ConeGeometry(0.0022, 0.004, 3), VM_DOT);
  chev.scale.setScalar(0.5); chev.position.set(0, y - 0.0007, z - 0.05); g.add(chev);
  return { y: y, z: z + 0.075 };
}
// ---- barrel / underbarrel / stock / magazine attachments ----
function vmMuzzleDevice(g, att, z, y, baseLen) {
  if (att.barrel === 'suppressor') {
    vmCyl(g, 0.02, 0.17, 0, y, z - 0.085, VMAT.metal, 16);
    vmCyl(g, 0.021, 0.015, 0, y, z - 0.172, VMAT.steel, 16);
    return z - 0.18;
  }
  const extra = att.barrel === 'longbarrel' ? 0.1 : 0;
  if (extra) vmCyl(g, 0.009, extra, 0, y, z - extra / 2, VMAT.steel);
  const hz = z - extra;
  vmCyl(g, 0.013, baseLen, 0, y, hz - baseLen / 2, VMAT.metal, 8);
  for (let i = 0; i < 4; i++) vmBox(g, 0.004, 0.028, 0.03, 0, y, hz - baseLen / 2, VMAT.knuckle, 0, 0, i * Math.PI / 4);
  return hz - baseLen;
}
function vmUnder(g, P, att, z, y) {
  if (att.under === 'foregrip') {
    vmBox(g, 0.024, 0.075, 0.03, 0, y - 0.04, z, VMAT.polymer, -0.15);
    return { gripZ: z, gripY: y - 0.05 };
  }
  if (att.under === 'laser') {
    vmBox(g, 0.026, 0.024, 0.05, 0.03, y + 0.004, z, VMAT.polymer);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0009, 0.0009, 6, 5, 1, true), VM_LASER);
    beam.rotation.x = Math.PI / 2; beam.position.set(0.03, y + 0.004, z - 3.03);
    g.add(beam);
    const emit = new THREE.Mesh(new THREE.SphereGeometry(0.003, 8, 6), VM_LASER);
    emit.position.set(0.03, y + 0.004, z - 0.026); g.add(emit);
    P.laser = beam;
  }
  return null;
}

// ---- weapon models. Each returns tuning: sight line, muzzle, hip pose, kick ----
function vmBuildAR(g, P, att, fde) {
  const R = fde ? VMAT.fde : VMAT.polymer;
  // upper receiver
  vmBox(g, 0.05, 0.05, 0.27, 0, 0.032, -0.07, VMAT.metal);
  // lower receiver
  vmBox(g, 0.046, 0.045, 0.2, 0, -0.012, -0.03, R);
  // ejection port cover
  vmBox(g, 0.012, 0.03, 0.05, 0.028, 0.03, -0.05, VMAT.metal);
  // forward assist
  vmBox(g, 0.02, 0.018, 0.035, 0.03, 0.04, 0.03, VMAT.steel);
  vmRail(g, 0.25, 0, 0.061, -0.08);
  // handguard
  vmBox(g, 0.056, 0.056, 0.25, 0, 0.028, -0.33, R);
  for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) vmBox(g, 0.004, 0.012, 0.03, sx * 0.029, 0.03, -0.25 - i * 0.045, VMAT.knuckle);
  vmRail(g, 0.22, 0, 0.061, -0.33);
  // barrel
  vmCyl(g, 0.009, 0.16, 0, 0.03, -0.53, VMAT.steel);
  // gas block
  vmCyl(g, 0.014, 0.012, 0, 0.03, -0.47, VMAT.metal);
  const muzzleZ = vmMuzzleDevice(g, att, -0.61, 0.03, 0.055);
  // stock: buffer tube + collapsible stock (heavy = padded, light = skeleton)
  vmCyl(g, 0.015, 0.14, 0, 0.022, 0.13, VMAT.metal);
  if (att.stock === 'lightstock') {
    vmBox(g, 0.01, 0.07, 0.11, 0, -0.002, 0.2, R);
    vmBox(g, 0.042, 0.012, 0.11, 0, 0.03, 0.2, R);
  } else {
    vmBox(g, 0.042, 0.075, 0.13, 0, 0.0, 0.2, R);
    // cheek riser
    if (att.stock === 'heavystock') vmBox(g, 0.046, 0.03, 0.12, 0, 0.05, 0.2, VMAT.olive);
  }
  vmBox(g, 0.046, 0.085, 0.02, 0, -0.002, 0.27, VMAT.knuckle);
  // pistol grip
  vmBox(g, 0.032, 0.095, 0.042, 0, -0.075, 0.04, R, 0.28);
  // trigger guard
  vmBox(g, 0.008, 0.006, 0.07, 0, -0.045, -0.01, VMAT.metal);
  // trigger
  vmBox(g, 0.004, 0.02, 0.006, 0, -0.03, -0.012, VMAT.steel, 0.3);
  const segs = att.mag === 'extmag' ? 7 : att.mag === 'fastmag' ? 4 : 5;
  P.mag = vmCurvedMag(g, 0, -0.035, -0.07, 0.034, segs, 0.03, 0.06, 0.07, VMAT.metal);
  // pull tab
  if (att.mag === 'fastmag') vmBox(P.mag, 0.012, 0.03, 0.02, 0, -segs * 0.03 - 0.02, 0, VMAT.olive);
  // charging handle
  P.bolt = vmBox(g, 0.04, 0.012, 0.03, 0, 0.055, 0.06, VMAT.metal);
  P.boltRest = 0.06;
  let sight;
  if (att.optic === 'reddot') sight = vmRedDot(g, -0.05, 0.061);
  else if (att.optic === 'scope4x') sight = vmAcog(g, -0.07, 0.061);
  else sight = vmIrons(g, -0.43, 0.02, 0.061);
  const grip = vmUnder(g, P, att, -0.33, 0.0);
  P.handR = vmHand(g, 0, -0.07, 0.04, 1, 0.28);
  vmForearm(g, P.handR, 0.1, -0.24, 0.38);
  P.handL = new THREE.Group(); g.add(P.handL);
  if (grip) {
    P.gripL = vmHand(P.handL, 0, grip.gripY, grip.gripZ + 0.01, -1, 0.15, 0);
    vmForearm(g, P.gripL, -0.14, -0.27, -0.10);
  } else {
    P.gripL = vmHand(P.handL, -0.012, -0.027, -0.34, -1, 1.28, -0.19);
    vmForearm(g, P.gripL, -0.15, -0.28, -0.12);
  }
  return { sightY: sight.y, sightZ: sight.z, muzzleZ: muzzleZ, muzzleY: 0.03, hip: [0.15, -0.14, -0.36], kick: 0.9 };
}
function vmBuildSMG(g, P, att) {
  const R = VMAT.polymer;
  // boxy upper
  vmBox(g, 0.048, 0.075, 0.26, 0, 0.02, -0.08, R);
  // angled lower
  vmBox(g, 0.046, 0.08, 0.12, 0, -0.035, -0.11, R, -0.35);
  vmRail(g, 0.24, 0, 0.061, -0.09);
  // barrel shroud
  vmCyl(g, 0.012, 0.06, 0, 0.03, -0.24, VMAT.metal, 12);
  const muzzleZ = att.barrel === 'suppressor' ? vmMuzzleDevice(g, att, -0.27, 0.03, 0.04)
    : vmMuzzleDevice(g, att, -0.27, 0.03, 0.04);
  // folding stock tube
  vmCyl(g, 0.015, 0.12, 0, 0.022, 0.1, VMAT.metal);
  if (att.stock !== 'lightstock') vmBox(g, 0.03, 0.07, 0.1, 0, 0.0, 0.17, R);
  else vmBox(g, 0.012, 0.06, 0.08, 0, 0.0, 0.17, R);
  if (att.stock === 'heavystock') vmBox(g, 0.034, 0.028, 0.09, 0, 0.045, 0.17, VMAT.olive);
  // grip
  vmBox(g, 0.03, 0.09, 0.04, 0, -0.07, 0.03, R, 0.22);
  // front grip mount
  vmBox(g, 0.03, 0.02, 0.07, 0, -0.03, -0.2, R);
  const segs = att.mag === 'extmag' ? 6 : att.mag === 'fastmag' ? 3 : 4;
  P.mag = vmCurvedMag(g, 0, -0.06, -0.03, 0.03, segs, 0.03, 0.045, 0.0, VMAT.polymer);
  P.bolt = vmBox(g, 0.012, 0.018, 0.03, -0.028, 0.035, 0.0, VMAT.steel); P.boltRest = 0.0;
  let sight;
  if (att.optic === 'scope4x') sight = vmAcog(g, -0.08, 0.061);
  else if (att.optic === 'reddot') {
    // holographic: open window, ring + dot
    vmBox(g, 0.04, 0.012, 0.07, 0, 0.068, -0.07, VMAT.metal);
    vmBox(g, 0.006, 0.04, 0.07, 0.022, 0.092, -0.07, VMAT.metal); vmBox(g, 0.006, 0.04, 0.07, -0.022, 0.092, -0.07, VMAT.metal);
    vmBox(g, 0.05, 0.006, 0.07, 0, 0.114, -0.07, VMAT.metal);
    const gl = vmBox(g, 0.038, 0.034, 0.002, 0, 0.093, -0.09, VMAT.glass); gl.renderOrder = 5;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.009, 0.0006, 4, 24), VM_DOT);
    ring.scale.setScalar(0.3); ring.position.set(0, 0.093, -0.088); g.add(ring);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.00035, 6, 4), VM_DOT); dot.position.set(0, 0.093, -0.088); g.add(dot);
    sight = { y: 0.093, z: -0.035 };
  } else sight = vmIrons(g, -0.2, 0.03, 0.061);
  const grip = vmUnder(g, P, att, -0.21, -0.03) || { gripZ: -0.21, gripY: -0.07 };
  // stock vertical grip
  if (att.under !== 'foregrip') vmBox(g, 0.022, 0.07, 0.03, 0, -0.07, -0.21, R, -0.2);
  P.handR = vmHand(g, 0, -0.065, 0.03, 1, 0.22);
  vmForearm(g, P.handR, 0.1, -0.24, 0.38);
  P.handL = new THREE.Group(); g.add(P.handL);
  P.gripL = vmHand(P.handL, 0, grip.gripY, grip.gripZ, -1, 0.2, 0);
  vmForearm(g, P.gripL, -0.14, -0.30, 0.02);
  return { sightY: sight.y, sightZ: sight.z, muzzleZ: muzzleZ, muzzleY: 0.03, hip: [0.14, -0.13, -0.33], kick: 0.6 };
}
function vmBuildBR(g, P, att) {
  // an FDE battle rifle on the AR chassis: longer barrel, big brake, ACOG by default
  const opt = att.optic === 'reddot' ? 'reddot' : 'scope4x';
  const a2 = Object.assign({}, att, { optic: opt, barrel: att.barrel === 'suppressor' ? 'suppressor' : 'none' });
  const t = vmBuildAR(g, P, a2, true);
  if (att.barrel !== 'suppressor') {
    const extra = att.barrel === 'longbarrel' ? 0.2 : 0.1;
    vmCyl(g, 0.01, extra, 0, 0.03, t.muzzleZ - extra / 2, VMAT.steel);
    vmCyl(g, 0.017, 0.07, 0, 0.03, t.muzzleZ - extra - 0.035, VMAT.metal, 8);
    for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) vmBox(g, 0.004, 0.012, 0.012, sx * 0.016, 0.03, t.muzzleZ - extra - 0.02 - i * 0.017, VMAT.knuckle);
    t.muzzleZ -= extra + 0.07;
  }
  t.kick = 1.3;
  return t;
}
function vmBuildSR(g, P, att) {
  // chassis stock: fore-end with M-LOK slots, grip, adjustable cheek riser, butt spacers
  vmBox(g, 0.056, 0.06, 0.42, 0, -0.008, -0.3, VMAT.olive);
  for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) vmBox(g, 0.003, 0.012, 0.035, sx * 0.0285, -0.01, -0.18 - i * 0.055, VMAT.knuckle);
  vmBox(g, 0.024, 0.008, 0.2, 0, -0.042, -0.33, VMAT.metal);
  vmBox(g, 0.05, 0.04, 0.2, 0, -0.018, -0.02, VMAT.olive);
  vmBox(g, 0.034, 0.1, 0.05, 0, -0.085, 0.05, VMAT.olive, 0.35);
  for (let i = 0; i < 4; i++) vmBox(g, 0.036, 0.004, 0.052, 0, -0.06 - i * 0.02, 0.058 + i * 0.006, VMAT.knuckle, 0.35);
  vmBox(g, 0.008, 0.006, 0.07, 0, -0.045, -0.005, VMAT.metal);
  vmBox(g, 0.004, 0.018, 0.006, 0, -0.032, -0.01, VMAT.steel, 0.3);
  vmBox(g, 0.046, 0.075, 0.2, 0, -0.03, 0.18, VMAT.olive);
  vmBox(g, 0.03, 0.03, 0.06, 0, -0.012, 0.08, VMAT.metal);
  vmBox(g, 0.044, att.stock === 'heavystock' ? 0.04 : 0.028, 0.13, 0, 0.034, 0.17, VMAT.olive);
  for (const z of [0.13, 0.21]) vmCyl(g, 0.005, 0.03, 0, 0.014, z, VMAT.steel, 8, undefined, 'y');
  vmCyl(g, 0.007, 0.012, 0.026, 0.02, 0.17, VMAT.steel, 8, undefined, 'x');
  vmBox(g, 0.05, 0.1, 0.012, 0, -0.035, 0.286, VMAT.metal);
  vmBox(g, 0.052, 0.105, 0.02, 0, -0.035, 0.302, VMAT.knuckle);
  vmCyl(g, 0.006, 0.01, 0, -0.07, 0.24, VMAT.steel, 8, undefined, 'x');
  vmCyl(g, 0.006, 0.01, 0, -0.045, -0.46, VMAT.steel, 8, undefined, 'x');
  // round receiver + bolt shroud
  vmCyl(g, 0.02, 0.22, 0, 0.03, -0.06, VMAT.metal, 18);
  vmCyl(g, 0.017, 0.035, 0, 0.03, 0.065, VMAT.metal, 16);
  vmBox(g, 0.012, 0.022, 0.06, 0.02, 0.036, -0.05, VMAT.knuckle);
  vmRail(g, 0.2, 0, 0.056, -0.07);
  // fluted barrel + ported brake (or a can)
  const bl = att.barrel === 'longbarrel' ? 0.56 : 0.46;
  vmCyl(g, 0.012, bl, 0, 0.03, -0.17 - bl / 2, VMAT.metal, 16, 0.0095);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2;
    vmBox(g, 0.003, 0.003, bl * 0.65, Math.cos(a) * 0.0105, 0.03 + Math.sin(a) * 0.0105, -0.21 - bl * 0.5, VMAT.knuckle);
  }
  let muzzleZ = -0.17 - bl;
  if (att.barrel === 'suppressor') {
    vmCyl(g, 0.022, 0.2, 0, 0.03, muzzleZ - 0.1, VMAT.metal, 16);
    muzzleZ -= 0.2;
  } else {
    vmCyl(g, 0.017, 0.08, 0, 0.03, muzzleZ - 0.04, VMAT.metal, 8);
    for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) vmBox(g, 0.004, 0.012, 0.012, sx * 0.016, 0.03, muzzleZ - 0.015 - i * 0.02, VMAT.knuckle);
    muzzleZ -= 0.08;
  }
  // detachable magazine
  P.mag = new THREE.Group(); P.mag.position.set(0, -0.04, -0.05); g.add(P.mag);
  vmBox(P.mag, 0.036, att.mag === 'extmag' ? 0.075 : 0.05, 0.08, 0, att.mag === 'extmag' ? -0.037 : -0.025, 0, VMAT.metal);
  vmBox(P.mag, 0.04, 0.008, 0.086, 0, att.mag === 'extmag' ? -0.077 : -0.052, 0, VMAT.polymer);
  // bolt: handle lifts, body slides back
  P.bolt = new THREE.Group(); P.bolt.position.set(0.02, 0.03, 0.02); g.add(P.bolt);
  vmCyl(P.bolt, 0.006, 0.05, 0.022, 0, 0, VMAT.steel, 8, 0.006, 'x');
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.018, 10), VMAT.polymer);
  knob.rotation.z = Math.PI / 2; knob.position.set(0.048, -0.004, 0); P.bolt.add(knob);
  vmCyl(P.bolt, 0.01, 0.05, -0.02, 0.0, -0.02, VMAT.steel, 12);
  P.boltRest = 0.02;
  // scope: tube, bell + sunshade, eyepiece, turrets, parallax knob, rings, flip caps
  vmCyl(g, 0.017, 0.26, 0, 0.1, -0.09, VMAT.metal, 20);
  vmCyl(g, 0.03, 0.07, 0, 0.1, -0.265, VMAT.metal, 20, 0.017);
  vmCyl(g, 0.03, 0.06, 0, 0.1, -0.33, VMAT.metal, 20);
  const lensF = vmCyl(g, 0.027, 0.003, 0, 0.1, -0.36, VMAT.lens, 20); lensF.renderOrder = 4;
  vmCyl(g, 0.021, 0.05, 0, 0.1, 0.06, VMAT.metal, 18, 0.017);
  vmCyl(g, 0.024, 0.03, 0, 0.1, 0.095, VMAT.polymer, 18);
  const lensR = vmCyl(g, 0.021, 0.002, 0, 0.1, 0.11, VMAT.lens, 18); lensR.renderOrder = 4;
  vmCyl(g, 0.012, 0.032, 0, 0.132, -0.1, VMAT.metal, 16, undefined, 'y');
  vmCyl(g, 0.0125, 0.008, 0, 0.143, -0.1, VMAT.knuckle, 16, undefined, 'y');
  vmCyl(g, 0.012, 0.032, 0.032, 0.1, -0.1, VMAT.metal, 16, undefined, 'x');
  vmCyl(g, 0.011, 0.026, -0.03, 0.1, -0.1, VMAT.metal, 16, undefined, 'x');
  for (const z of [-0.02, -0.18]) {
    vmCyl(g, 0.021, 0.018, 0, 0.1, z, VMAT.metal, 18);
    vmBox(g, 0.02, 0.05, 0.018, 0, 0.068, z, VMAT.metal);
    vmCyl(g, 0.003, 0.012, 0.024, 0.1, z, VMAT.steel, 6, undefined, 'x');
  }
  const capF = vmBox(g, 0.06, 0.004, 0.06, 0, 0.132, -0.362, VMAT.polymer, 1.3); capF.position.y = 0.14;
  vmBox(g, 0.045, 0.004, 0.045, 0.032, 0.12, 0.112, VMAT.polymer, 0, 0, 1.2);
  // folded bipod
  vmBox(g, 0.03, 0.02, 0.04, 0, -0.05, -0.48, VMAT.metal);
  vmBox(g, 0.01, 0.01, 0.18, -0.016, -0.058, -0.39, VMAT.metal); vmBox(g, 0.01, 0.01, 0.18, 0.016, -0.058, -0.39, VMAT.metal);
  vmUnder(g, P, att.under === 'laser' ? att : {}, -0.3, -0.01);
  P.handR = vmHand(g, 0, -0.082, 0.05, 1, 0.35);
  vmForearm(g, P.handR, 0.1, -0.25, 0.38);
  P.handL = new THREE.Group(); g.add(P.handL);
  P.gripL = vmHand(P.handL, -0.012, -0.049, -0.32, -1, 1.24, -0.16);
  vmForearm(g, P.gripL, -0.15, -0.30, -0.10);
  return { sightY: 0.1, sightZ: 0.11, muzzleZ: muzzleZ, muzzleY: 0.03, hip: [0.16, -0.15, -0.38], kick: 2.2 };
}
// Knife (melee): its own arm, shown only while slashing.
let knifeGroup = null;
function buildKnife() {
  knifeGroup = new THREE.Group();
  const k = new THREE.Group(); knifeGroup.add(k);
  vmBox(k, 0.004, 0.028, 0.16, 0, 0.0, -0.12, VMAT.blade);
  vmBox(k, 0.005, 0.012, 0.05, 0, 0.012, -0.23, VMAT.blade, -0.35);
  vmBox(k, 0.03, 0.012, 0.012, 0, 0, -0.035, VMAT.metal);
  vmBox(k, 0.022, 0.026, 0.1, 0, -0.002, 0.02, VMAT.polymer);
  const grip = vmHand(k, 0, -0.004, 0.017, 1, 1.48, -0.12, 'knife');
  vmForearm(k, grip, 0.11, -0.23, 0.32);
  knifeGroup.visible = false;
  gunCamera.add(knifeGroup);
}

// Build the model for a weapon type and loadout into `g`; P collects the parts
// that animate. Returns the tuning block the pose code reads.
// Pump shotgun: tube under the barrel, a sliding fore-end the support hand rides
// on (P.bolt, driven by the same cycle as the marksman bolt), shells fed through
// the loading port under the receiver (P.loadPort, where reloads reach).
function vmBuildSG(g, P, att) {
  const R = VMAT.polymer;
  // receiver
  vmBox(g, 0.05, 0.062, 0.24, 0, 0.026, -0.05, VMAT.metal);
  // ejection port
  vmBox(g, 0.012, 0.026, 0.06, 0.026, 0.034, -0.06, VMAT.steel);
  // loading port
  vmBox(g, 0.03, 0.01, 0.07, 0, -0.008, -0.07, VMAT.knuckle);
  const bl = att.barrel === 'longbarrel' ? 0.6 : 0.5;
  // barrel
  vmCyl(g, 0.012, bl, 0, 0.04, -0.17 - bl / 2, VMAT.metal, 16);
  // magazine tube
  vmCyl(g, 0.011, bl * 0.78, 0, 0.012, -0.17 - bl * 0.39, VMAT.metal, 14);
  // barrel clamp
  vmBox(g, 0.026, 0.03, 0.012, 0, 0.026, -0.17 - bl * 0.78, VMAT.metal);
  const pump = new THREE.Group(); g.add(pump);
  pump.position.set(0, 0.012, -0.32);
  vmBox(pump, 0.05, 0.046, 0.15, 0, 0, 0, R);
  for (let i = 0; i < 6; i++) vmBox(pump, 0.054, 0.006, 0.012, 0, -0.012, -0.06 + i * 0.024, VMAT.knuckle);
  P.bolt = pump; P.boltRest = -0.32;
  const muzzleZ = att.barrel === 'suppressor'
    ? vmMuzzleDevice(g, att, -0.17 - bl, 0.04, 0.03) : -0.17 - bl;
  // stock and grip
  vmBox(g, 0.042, 0.06, 0.2, 0, -0.012, 0.16, R, -0.12);
  vmBox(g, 0.046, 0.11, 0.024, 0, -0.034, 0.27, VMAT.knuckle, -0.12);
  vmBox(g, 0.032, 0.095, 0.042, 0, -0.07, 0.05, R, 0.3);
  vmBox(g, 0.008, 0.006, 0.07, 0, -0.04, -0.0, VMAT.metal);
  vmBox(g, 0.004, 0.02, 0.006, 0, -0.026, -0.0, VMAT.steel, 0.3);
  // bead or optic
  let sight;
  if (att.optic === 'reddot' || att.optic === 'scope4x') {
    vmRail(g, 0.12, 0, 0.061, -0.06);
    sight = vmRedDot(g, -0.06, 0.061);
  } else {
    // ventilated rib, a bead on a post at the muzzle, and a notch at the rear:
    // the sight line runs clear above the receiver
    vmBox(g, 0.008, 0.004, bl, 0, 0.054, -0.17 - bl / 2, VMAT.metal);
    vmBox(g, 0.004, 0.012, 0.004, 0, 0.061, muzzleZ + 0.012, VMAT.metal);
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 8, 6), VMAT.brass);
    bead.position.set(0, 0.069, muzzleZ + 0.012); g.add(bead);
    vmBox(g, 0.004, 0.009, 0.01, -0.0065, 0.0645, -0.02, VMAT.metal);
    vmBox(g, 0.004, 0.009, 0.01, 0.0065, 0.0645, -0.02, VMAT.metal);
    sight = { y: 0.069, z: -0.02 };
  }
  P.handR = vmHand(g, 0, -0.07, 0.05, 1, 0.3);
  vmForearm(g, P.handR, 0.1, -0.24, 0.38);
  P.handL = new THREE.Group(); g.add(P.handL);
  P.gripL = vmHand(P.handL, -0.010, -0.024, -0.32, -1, 1.47, -0.16);
  vmForearm(g, P.gripL, -0.16, -0.28, -0.10);
  P.loadPort = new THREE.Vector3(0, -0.05, -0.08);
  return { sightY: sight.y, sightZ: sight.z, muzzleZ: muzzleZ, muzzleY: 0.04, hip: [0.15, -0.14, -0.36], kick: 1.5 };
}
// Belt-fed LMG: long barrel inside a perforated heat shroud that glows with the
// barrel's heat (P.heatMat, its own material per build), feed cover, carry handle,
// folded bipod and a side-hung ammo box that the reload drops (P.mag).
function vmBuildLMG(g, P, att) {
  const R = VMAT.polymer;
  // receiver
  vmBox(g, 0.058, 0.07, 0.3, 0, 0.022, -0.05, VMAT.metal);
  // feed cover
  vmBox(g, 0.06, 0.02, 0.2, 0, 0.066, -0.06, VMAT.metal);
  // feed tray
  vmBox(g, 0.012, 0.03, 0.04, -0.034, 0.03, -0.08, VMAT.steel);
  P.heatMat = vmMat({ color: 0x2c2d30, roughness: 0.45, metalness: 0.8, emissive: 0xff4a12, emissiveIntensity: 0 });
  P.heatMat.userData.perModel = true;
  const bl = att.barrel === 'longbarrel' ? 0.62 : 0.52;
  // barrel
  vmCyl(g, 0.011, bl, 0, 0.03, -0.2 - bl / 2, VMAT.steel, 14);
  // heat shroud
  vmCyl(g, 0.022, bl * 0.62, 0, 0.03, -0.24 - bl * 0.31, P.heatMat, 16);
  for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) vmBox(g, 0.004, 0.01, 0.022, sx * 0.022, 0.03, -0.27 - i * bl * 0.09, VMAT.knuckle);
  // carry handle post, off the sight line
  vmBox(g, 0.014, 0.05, 0.06, 0.036, 0.06, -0.22, VMAT.metal);
  // carry handle
  vmBox(g, 0.016, 0.012, 0.16, 0.036, 0.09, -0.2, VMAT.metal);
  // bipod legs, folded
  vmBox(g, 0.01, 0.01, 0.2, -0.012, 0.0, -0.2 - bl * 0.55, VMAT.steel, 0.05);
  vmBox(g, 0.01, 0.01, 0.2, 0.012, 0.0, -0.2 - bl * 0.55, VMAT.steel, 0.05);
  const muzzleZ = vmMuzzleDevice(g, att, -0.2 - bl, 0.03, 0.05);
  // stock and grip
  vmBox(g, 0.05, 0.085, 0.22, 0, -0.01, 0.17, R);
  vmBox(g, 0.052, 0.1, 0.02, 0, -0.012, 0.285, VMAT.knuckle);
  vmBox(g, 0.034, 0.1, 0.044, 0, -0.08, 0.05, R, 0.3);
  vmBox(g, 0.008, 0.006, 0.07, 0, -0.045, -0.0, VMAT.metal);
  vmBox(g, 0.004, 0.02, 0.006, 0, -0.03, -0.0, VMAT.steel, 0.3);
  // side-hung 100-round box: what the reload drops and swaps
  P.mag = new THREE.Group(); g.add(P.mag);
  P.mag.position.set(-0.045, -0.035, -0.09);
  vmBox(P.mag, 0.05, 0.1, 0.12, -0.02, -0.04, 0, VMAT.olive);
  vmBox(P.mag, 0.054, 0.012, 0.124, -0.02, 0.012, 0, VMAT.metal);
  for (let i = 0; i < 4; i++) vmCyl(P.mag, 0.004, 0.03, -0.004, 0.025 + i * 0.002, -0.03 + i * 0.02, VMAT.brass, 6, undefined, 'x');
  let sight;
  if (att.optic === 'reddot') sight = vmRedDot(g, -0.07, 0.076);
  else if (att.optic === 'scope4x') sight = vmAcog(g, -0.08, 0.076);
  else sight = vmIrons(g, -0.2 - bl * 0.75, 0.04, 0.052);
  const grip = vmUnder(g, P, att, -0.32, -0.02);
  P.handR = vmHand(g, 0, -0.075, 0.05, 1, 0.3);
  vmForearm(g, P.handR, 0.1, -0.25, 0.38);
  P.handL = new THREE.Group(); g.add(P.handL);
  if (grip) {
    P.gripL = vmHand(P.handL, 0, grip.gripY, grip.gripZ + 0.01, -1, 0.15, 0);
    vmForearm(g, P.gripL, -0.14, -0.28, -0.10);
  } else {
    P.gripL = vmHand(P.handL, -0.013, -0.044, -0.3, -1, 1.32, -0.19);
    vmForearm(g, P.gripL, -0.16, -0.29, -0.08);
  }
  return { sightY: sight.y, sightZ: sight.z, muzzleZ: muzzleZ, muzzleY: 0.03, hip: [0.16, -0.16, -0.38], kick: 1.0 };
}
// M1911: slide (P.bolt, locks back with the existing bolt motion), frame, a
// magazine in the grip (P.mag) and a two-handed cup grip.
function vmBuildPST(g, P, att) {
  // frame / dust cover
  vmBox(g, 0.03, 0.03, 0.2, 0, 0.012, -0.12, VMAT.metal);
  const slide = new THREE.Group(); g.add(slide);
  slide.position.set(0, 0.04, -0.12);
  vmBox(slide, 0.03, 0.03, 0.21, 0, 0, 0, VMAT.steel);
  for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) vmBox(slide, 0.002, 0.022, 0.004, sx * 0.0155, 0, 0.07 + i * 0.006, VMAT.knuckle);
  // ejection port
  vmBox(slide, 0.012, 0.012, 0.03, 0.01, 0.006, -0.01, VMAT.metal);
  P.bolt = slide; P.boltRest = -0.12;
  // bushing / muzzle
  vmCyl(g, 0.008, 0.02, 0, 0.04, -0.235, VMAT.metal, 10);
  // trigger guard
  vmBox(g, 0.008, 0.008, 0.06, 0, -0.012, -0.05, VMAT.metal);
  vmBox(g, 0.004, 0.016, 0.005, 0, -0.004, -0.05, VMAT.steel, 0.3);
  // walnut grip
  vmBox(g, 0.032, 0.11, 0.05, 0, -0.06, -0.0, VMAT.walnut, 0.22);
  P.mag = new THREE.Group(); g.add(P.mag);
  P.mag.position.set(0, -0.01, -0.005);
  vmBox(P.mag, 0.022, 0.1, 0.034, 0, -0.06, 0.012, VMAT.metal, 0.22);
  vmBox(P.mag, 0.026, 0.01, 0.042, 0, -0.112, 0.024, VMAT.knuckle, 0.22);
  // sights: dovetail rear notch, blade front
  vmBox(g, 0.004, 0.01, 0.006, -0.006, 0.06, -0.035, VMAT.metal);
  vmBox(g, 0.004, 0.01, 0.006, 0.006, 0.06, -0.035, VMAT.metal);
  vmBox(g, 0.003, 0.01, 0.008, 0, 0.06, -0.215, VMAT.metal);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0012, 6, 4), VM_TRITIUM);
  dot.position.set(0, 0.064, -0.212); g.add(dot);
  const muzzleZ = att.barrel === 'suppressor' ? vmMuzzleDevice(g, att, -0.245, 0.04, 0.02) : -0.245;
  P.handR = vmHand(g, 0, -0.055, 0.0, 1, 0.22);
  vmForearm(g, P.handR, 0.1, -0.24, 0.36);
  P.handL = new THREE.Group(); g.add(P.handL);
  P.gripL = vmHand(P.handL, -0.016, -0.078, -0.002, -1, 0.48, 0.48);
  vmForearm(g, P.gripL, -0.13, -0.24, 0.30);
  return { sightY: 0.064, sightZ: -0.035, muzzleZ: muzzleZ, muzzleY: 0.04, hip: [0.12, -0.13, -0.34], kick: 0.8 };
}
function buildGunModel(g, P, type, att) {
  const builders = { AR: vmBuildAR, SMG: vmBuildSMG, BR: vmBuildBR, SR: vmBuildSR, SG: vmBuildSG, LMG: vmBuildLMG, PST: vmBuildPST };
  const tune = (builders[type] || vmBuildAR)(g, P, att || {}, false);
  // magazine-less guns name the point a reload reaches for instead
  P.magRest = P.mag ? P.mag.position.clone() : (P.loadPort || null);
  P.handLRest = P.handL ? P.handL.position.clone() : null;
  P.muzzle = new THREE.Object3D();
  P.muzzle.position.set(0, tune.muzzleY, tune.muzzleZ);
  g.add(P.muzzle);
  // Anchor to the right side of each receiver, matching modeled ports where present.
  P.eject = new THREE.Object3D();
  P.eject.position.set(...({ SMG: [0.029, 0.035, -0.05], SR: [0.026, 0.036, -0.05],
    SG: [0.032, 0.034, -0.06], LMG: [0.033, 0.03, -0.08], PST: [0.016, 0.046, -0.13] }[type]
    || [0.034, 0.03, -0.05]));
  g.add(P.eject);
  if (!knifeGroup) buildKnife();
  return tune;
}
function applyCareerCosmetics(g, index) {
  VMAT.sleeve.color.setHex(({ olive: 0x73815a, sand: 0xc6a979 })[getKitColour()] || 0xc8c8c0);
  const camo = getCamo(index);
  g.userData.camo = camo;
  if (camo === 'default') return;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = camo === 'urban' ? '#777f88' : '#65704b'; ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = camo === 'urban' ? '#343c48' : '#283b2c';
  for (let i = 0; i < 12; i++) ctx.fillRect((i * 29) % 64, (i * 19) % 64, 18, 8);
  ctx.fillStyle = camo === 'urban' ? '#c1c7cb' : '#aa9c73';
  for (let i = 0; i < 9; i++) ctx.fillRect((i * 23) % 64, (i * 31) % 64, 12, 6);
  const texture = new THREE.CanvasTexture(canvas);
  const material = vmMat({ color: 0xffffff, map: texture, roughness: 0.7, metalness: 0.2 });
  material.userData.perModel = true; material.userData.careerCamo = true;
  g.traverse(function (o) { if (o.material === VMAT.polymer || o.material === VMAT.fde || o.material === VMAT.metal) o.material = material; });
  g.userData.camoMaterial = material;
}
function disposeGunModel(g) {
  const camoMaterial = g.userData.camoMaterial;
  if (camoMaterial) { camoMaterial.map.dispose(); camoMaterial.dispose(); }
  g.traverse(function (o) {
    if (o.geometry) o.geometry.dispose();
    if (o.material && o.material !== camoMaterial && o.material.userData && o.material.userData.perModel) o.material.dispose();
  });
}

// ---- springs: look inertia, recoil ----
const vmSpring = { sx: 0, sy: 0, vx: 0, vy: 0, kz: 0, kvz: 0, kr: 0, kvr: 0, roll: 0, vroll: 0, tilt: 0, sprint: 0, tac: 0, mantle: 0, lastYaw: null, lastPitch: 0, boltT: 0, boltDur: 0 };
function kickViewmodel(w, tune) {
  const k = (tune ? tune.kick : 1) * (adsAmount > 0.5 ? 0.6 : 1) * Math.max(0.6, Math.min(1.3, w.recoilV / 0.014 * 0.5 + 0.5));
  vmSpring.kvz += 2.2 * k;
  vmSpring.kvr += 7.5 * k;
  vmSpring.vroll += (Math.random() - 0.5) * 6 * k;
  if (w.type === 'SR') { vmSpring.boltDur = Math.min(0.95, 60 / w.rpm * 0.75); vmSpring.boltT = vmSpring.boltDur + 0.12; }
  // pump: rack once the recoil has peaked, timed with the pump sound
  if (w.cls === 'SG') { vmSpring.boltDur = 0.42; vmSpring.boltT = vmSpring.boltDur + CORE.SHOTGUN_PUMP_DELAY_MS / 1000; }
}
// Semi-implicit Euler in fixed 1/120 s substeps: stiff springs stay stable even
// when a hitch hands over the 0.1 s maximum frame step. Pure implementation in CORE.
const _springOut = [0, 0];
const _vmMantleOut = { posY: 0, rotX: 0, rotZ: 0 };
const _vmHandOut = { posX: 0, posY: 0, posZ: 0 };
const _vmKnifeOut = { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0 };
const _vmDodgeOut = { posY: 0, rotX: 0, rotZ: 0 };
function stepSpring(x, v, target, k, c, dt) {
  return CORE.stepSpring(x, v, target, k, c, dt, _springOut);
}
function vmSmooth(a, b, x) { return CORE.vmSmooth(a, b, x); }
function vmBump(a, b, x) { return CORE.vmBump(a, b, x); }
function wrapAngle(a) { return CORE.wrapAngle(a); }

// Pose the gun for this frame. Inputs are the game's live state; output is the
// gunGroup transform plus the animated parts.
function poseViewmodel(dt, g, P, tune, w, s, reducedMotion) {
  const ads = adsAmount * adsAmount * (3 - 2 * adsAmount);
  const hipK = 1 - ads;
  const motion = reducedMotion ? 0.35 : 1;
  // base pose: hip -> sight line on the screen centre
  const adsZ = -0.16 - tune.sightZ;
  let px = tune.hip[0] * hipK;
  let py = tune.hip[1] + (-tune.sightY - tune.hip[1]) * ads;
  let pz = tune.hip[2] + (adsZ - tune.hip[2]) * ads;
  let rx = 0, ry = -0.02 * hipK, rz = 0;
  // look inertia: the gun lags the view, normalised to a 60 Hz frame
  if (vmSpring.lastYaw === null) { vmSpring.lastYaw = player.yaw; vmSpring.lastPitch = player.pitch; }
  const norm = dt > 0 ? (1 / 60) / dt : 0;
  const lookDX = wrapAngle(player.yaw - vmSpring.lastYaw) * norm;
  const lookDY = (player.pitch - vmSpring.lastPitch) * norm;
  vmSpring.lastYaw = player.yaw; vmSpring.lastPitch = player.pitch;
  const tx = CORE.viewmodelLookInertiaTarget(lookDX, false, ads, motion);
  const ty = CORE.viewmodelLookInertiaTarget(lookDY, true, ads, motion);
  let r = stepSpring(vmSpring.sx, vmSpring.vx, tx, 90, 11, dt); vmSpring.sx = r[0]; vmSpring.vx = r[1];
  r = stepSpring(vmSpring.sy, vmSpring.vy, ty, 90, 11, dt); vmSpring.sy = r[0]; vmSpring.vy = r[1];
  px += vmSpring.sx * 0.6; py += vmSpring.sy * 0.5;
  ry += vmSpring.sx * 1.6; rx += vmSpring.sy * 1.4;
  // movement bob (figure eight), strafe tilt, idle breathing
  const bob = player.bobAmp * (player.sprinting ? 1.6 : 1) * (1 - ads * 0.88) * motion;
  px += Math.sin(player.bobPhase) * 0.012 * bob;
  py += -Math.abs(Math.cos(player.bobPhase)) * 0.012 * bob;
  rz += Math.sin(player.bobPhase) * 0.02 * bob;
  const latV = CORE.viewmodelLateralSpeed(player.vel.x, player.vel.z, player.yaw);
  vmSpring.tilt = CORE.stepViewmodelTilt(vmSpring.tilt, latV, ads, motion, dt);
  rz += vmSpring.tilt;
  py += Math.sin(gameT * 1.7) * 0.0022 * hipK * motion;
  rx += Math.sin(gameT * 1.3) * 0.004 * hipK * motion;
  // marksman breath sway rides the scope
  if (w.type === 'SR') { px += swayX * (1 - ads * 0.5); py += swayY * (1 - ads * 0.5); }
  // sprint / tactical sprint (high ready, muzzle up) / slide cant
  const tac = player.tacT > 0 && !player.sliding ? 1 : 0;
  const sprint = player.sprinting && !player.sliding && !tac ? 1 : 0;
  vmSpring.sprint += (sprint - vmSpring.sprint) * Math.min(1, 9 * dt);
  vmSpring.tac += (tac - vmSpring.tac) * Math.min(1, 10 * dt);
  const sp = vmSpring.sprint * hipK, tk = vmSpring.tac * hipK, sl = player.slideBlend * hipK * motion, slAds = player.slideBlend * ads * motion;
  px += 0.04 * sp; py -= 0.05 * sp; ry += 0.55 * sp; rz += 0.3 * sp; rx += -0.12 * sp;
  px -= 0.05 * tk; py += 0.03 * tk; pz += 0.04 * tk; rx += 0.95 * tk; rz -= 0.25 * tk; ry += 0.2 * tk;
  px -= 0.08 * sl; py -= 0.095 * sl; pz += 0.055 * sl;
  rx -= 0.24 * sl; ry += 0.26 * sl; rz += 0.52 * sl + 0.14 * slAds;
  // recoil springs
  r = stepSpring(vmSpring.kz, vmSpring.kvz, 0, 260, 20, dt); vmSpring.kz = r[0]; vmSpring.kvz = r[1];
  r = stepSpring(vmSpring.kr, vmSpring.kvr, 0, 220, 17, dt); vmSpring.kr = r[0]; vmSpring.kvr = r[1];
  r = stepSpring(vmSpring.roll, vmSpring.vroll, 0, 160, 14, dt); vmSpring.roll = r[0]; vmSpring.vroll = r[1];
  pz += vmSpring.kz * 0.05; py += vmSpring.kr * 0.004; rx += vmSpring.kr * 0.05; rz += vmSpring.roll * 0.03;
  // weapon raise after a switch
  const raise = 1 - gunSwitchT;
  py -= raise * raise * 0.3; rx -= raise * 0.6;
  // mantle: gun tucked away while climbing
  vmSpring.mantle = CORE.stepViewmodelMantle(vmSpring.mantle, player.mantleT > 0, dt, CORE.VIEWMODEL_MANTLE_IN_RATE, CORE.VIEWMODEL_MANTLE_OUT_RATE);
  CORE.viewmodelMantleOffsets(vmSpring.mantle, _vmMantleOut);
  py += _vmMantleOut.posY; rz += _vmMantleOut.rotZ; rx += _vmMantleOut.rotX;

  // reload choreography: tilt, mag out / in, support hand fetches the fresh one
  if (P.mag && P.magRest) { P.mag.position.copy(P.magRest); P.mag.visible = true; }
  if (P.handL && P.handLRest) { P.handL.position.copy(P.handLRest); P.handL.rotation.set(0, 0, 0); }
  let boltBack = 0, boltLift = 0;
  if (s && s.reloading) {
    const dur = w.reload * CORE.perkReloadMul(perks);
    const p = Math.max(0, Math.min(1, s.reloadT / dur));
    const k = vmBump(0, 1, p);
    rz += 0.42 * k; rx += 0.18 * k; py -= 0.05 * k; px -= 0.02 * k;
    if (P.mag && P.magRest) {
      const out = vmSmooth(0.1, 0.3, p), inn = vmSmooth(0.45, 0.65, p);
      const off = p < 0.45 ? out : 1 - inn;
      P.mag.position.y -= off * 0.28; P.mag.position.z += off * 0.04;
      P.mag.visible = !(p > 0.3 && p < 0.45);
    }
    if (P.handL && P.handLRest) {
      const target = P.magRest ? P.magRest : P.handLRest;
      CORE.reloadHandOffsets(p, target.x, target.y, target.z, P.handLRest.x, P.handLRest.y, P.handLRest.z, _vmHandOut);
      P.handL.position.x += _vmHandOut.posX;
      P.handL.position.y += _vmHandOut.posY;
      P.handL.position.z += _vmHandOut.posZ;
      const reach = vmBump(0.08, 0.72, p);
      P.handL.rotation.set(-0.32 * reach, 0.21 * reach, -0.27 * reach);
    }
    if (s.ammo === 0) {
      boltBack = vmBump(0.78, 0.94, p);
      if (w.type === 'SR') boltLift = vmBump(0.74, 0.98, p);
    }
  }
  // marksman bolt cycle after each shot: lift, back, forward, down
  if (vmSpring.boltT > 0) {
    vmSpring.boltT = Math.max(0, vmSpring.boltT - dt);
    if (vmSpring.boltT < vmSpring.boltDur) {
      const k = 1 - vmSpring.boltT / vmSpring.boltDur;
      boltLift = Math.max(boltLift, vmSmooth(0.0, 0.2, k) - vmSmooth(0.75, 0.95, k));
      boltBack = Math.max(boltBack, vmSmooth(0.2, 0.45, k) - vmSmooth(0.5, 0.75, k));
      rz += vmBump(0, 1, k) * 0.12 * hipK; py -= vmBump(0, 1, k) * 0.02;
    }
  }
  // LMG shroud glows with barrel heat
  if (P.heatMat) P.heatMat.emissiveIntensity = s && s.heat ? s.heat * s.heat * 2.2 : 0;
  if (P.bolt) {
    if (w.type === 'SR') { P.bolt.rotation.z = boltLift * 1.1; P.bolt.position.z = P.boltRest + boltBack * 0.08; }
    else if (w.cls === 'SG') {
      // the fore-end and the hand on it travel together
      P.bolt.position.z = P.boltRest + boltBack * 0.1;
      if (P.handL) P.handL.position.z += boltBack * 0.1;
    } else P.bolt.position.z = P.boltRest + boltBack * 0.07 + Math.min(1, shotKick) * 0.02;
  }
  if (P.gripL) poseForearm(g, P.gripL);
  // melee: gun ducks out, knife slashes across
  const mk = meleeSwing > 0 ? 1 - meleeSwing : 0;
  CORE.meleeGunDodgeOffsets(mk, _vmDodgeOut);
  py += _vmDodgeOut.posY; rx += _vmDodgeOut.rotX; rz += _vmDodgeOut.rotZ;
  // narrow screens: pull the hip pose toward the centre so the gun stays on screen
  px -= CORE.viewmodelNarrowOffset(camera.aspect || 1, px, hipK);
  g.position.set(px, py, pz);
  g.rotation.set(rx, ry, rz);
  if (P.laser) P.laser.visible = ads < 0.5;
  // the gun's lens narrows while aiming, for a magnified feel
  const gunFov = CORE.gunCameraFov(ads, w.type);
  if (Math.abs(gunCamera.fov - gunFov) > 0.05) { gunCamera.fov = gunFov; gunCamera.updateProjectionMatrix(); }
  updateGunLighting();
}

// Muzzle position in world space. The gun is drawn by gunCamera with its own FOV,
// so its view-space offset is rescaled into the world camera's frustum first.
const _mzV = new THREE.Vector3();
function poseMeleeKnife() {
  if (!knifeGroup) return;
  knifeGroup.visible = meleeSwing > 0 && !player.dead && !player.downed;
  if (!knifeGroup.visible) return;
  CORE.stepMeleeKnifePose(1 - meleeSwing, _vmKnifeOut);
  knifeGroup.position.set(_vmKnifeOut.posX, _vmKnifeOut.posY, _vmKnifeOut.posZ);
  knifeGroup.rotation.set(_vmKnifeOut.rotX, _vmKnifeOut.rotY, _vmKnifeOut.rotZ);
}

function viewmodelPointInWorldCamera(anchor, out) {
  anchor.getWorldPosition(out);
  const k = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(gunCamera.fov) / 2);
  out.x *= k; out.y *= k;
  return out;
}

function muzzleWorldPos(out) {
  if (!gunParts.muzzle || !gunGroup) return out.copy(camera.position);
  viewmodelPointInWorldCamera(gunParts.muzzle, _mzV);
  camera.updateMatrixWorld();
  return out.copy(_mzV).applyMatrix4(camera.matrixWorld);
}

function ejectWorldPos(out, camPos, camQ) {
  if (gunGroup && gunParts.eject) viewmodelPointInWorldCamera(gunParts.eject, out);
  else out.set(0.15, -0.1, -0.3);
  CORE.casingSpawnOffset(out.x, out.y, out.z, out);
  return out.applyQuaternion(camQ).add(camPos);
}
