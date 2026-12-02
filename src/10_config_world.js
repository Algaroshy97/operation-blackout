// ============ CONFIG, RENDERER & WORLD BUILD ============
'use strict';
// ---- Engine-era colour compatibility (MUST run before any THREE.Color) -------
// This scene's palette was authored against three r128, which had no colour
// management: a hex colour went to the shader as-is and `outputEncoding` then
// applied a linear->sRGB encode on the way out, which brightened everything.
// r152+ converts hex from sRGB to linear on input and back on output, so the same
// numbers round-trip correctly — and render roughly 75% darker than the art was
// tuned for. Opting out keeps the original look with the current engine; the
// alternative is re-authoring every colour and light in the game.
THREE.ColorManagement.enabled = false;

const IS_TOUCH = (('ontouchstart' in window) || (navigator.maxTouchPoints > 0)) && matchMedia('(pointer: coarse)').matches;
const CFG = {
  player: { height: 1.7, crouchHeight: 1.05, radius: 0.35, speed: 5.4, sprintMul: 1.65, crouchMul: 0.55, accel: 16, decel: 38, jumpVel: 5.6, gravity: 16, health: 100, armor: 50, regenDelay: 3.5, regenRate: 12, maxStamina: 8 },
  world: { size: 90, fogColor: 0x1a1f2b, skyColor: 0x8aa4c8 },
  wave: { baseCount: 5, growth: 2.5, maxActive: 14, spawnInterval: [1.2, 3.0], startDelay: 3.5, victoryWave: 15 },
  weapons: [
    { name: 'M4 Carbine', type: 'AR', dmg: 26, rpm: 750, mag: 30, reserveMax: 150, reload: 2.1, spread: 0.014, adsSpread: 0.004, recoilV: 0.014, recoilH: 0.006, range: 120, auto: true },
    { name: 'MK18 Mod1', type: 'SMG', dmg: 22, rpm: 1000, mag: 32, reserveMax: 160, reload: 1.9, spread: 0.020, adsSpread: 0.008, recoilV: 0.009, recoilH: 0.005, range: 60, adsSpeed: 1.35, moveMul: 1.28, auto: true },
    { name: 'SCAR-H', type: 'BR', dmg: 35, rpm: 525, mag: 20, reserveMax: 100, reload: 2.4, spread: 0.011, adsSpread: 0.003, recoilV: 0.020, recoilH: 0.008, range: 140, auto: true },
    { name: 'SV-98 Marksman', type: 'SR', dmg: 120, rpm: 45, mag: 5, reserveMax: 35, reload: 3.4, spread: 0.055, adsSpread: 0.0006, recoilV: 0.055, recoilH: 0.012, range: 260, auto: false },
    // dmg is per pellet; reload is per shell (shellReload)
    { name: 'M870 Express', type: 'AR', cls: 'SG', dmg: 16, pellets: 8, pelletSpread: 0.05, shellReload: true, rpm: 68, mag: 6, reserveMax: 36, reload: 0.5, spread: 0.02, adsSpread: 0.01, recoilV: 0.05, recoilH: 0.014, range: 32, penetration: 0.05, auto: false },
    // heatPerShot: sustained fire widens spread and kick; slow to aim and to fire out of a sprint
    { name: 'M249 SAW', type: 'AR', cls: 'LMG', dmg: 24, rpm: 760, mag: 100, reserveMax: 300, reload: 5.4, spread: 0.024, adsSpread: 0.006, recoilV: 0.0105, recoilH: 0.0075, range: 120, auto: true, heatPerShot: 0.016, adsSpeed: 0.72, moveMul: 0.75, stfMul: 1.6 },
    // always carried in slot 4; never offered at deploy or on a wall
    { name: 'M1911', type: 'SMG', cls: 'PST', sidearm: true, dmg: 34, rpm: 420, mag: 8, reserveMax: 56, reload: 1.5, spread: 0.016, adsSpread: 0.005, recoilV: 0.02, recoilH: 0.006, range: 60, auto: false }
  ],
  ai: { speed: 3.2, chaseSpeed: 4.9, rangedSpeed: 2.8, attackRange: 2.1, meleeDamage: 18, meleeCd: 1.1, rangedRange: 44, rangedDamage: 8, rangedROF: 1.35, rangedAccuracy: 0.5, maxHealth: 100, headshotMul: 1.8, giveUpDist: 70, accPerWave: 0.035, accMax: 0.75 },
  grenade: { dmg: 120, radius: 7, fuse: 2.2, count: 2, speed: 9.5, bounce: 0.45, countPerWaves: 1 },
  score: { kill: 100, headshot: 50, waveClear: 250, multikill: 60 },
  assist: { angle: 0.14, strength: 2.2, bulletAngle: 0.03, swayAmp: 0.0042, steadyMul: 0.14 }
};
const $id = (i) => document.getElementById(i);

// ---- Renderer / scene ----
const canvas = $id('game-canvas');
// Every module is concatenated into ONE <script>, so an unguarded throw here kills
// the entire remaining file: no menu, no message, just a black page and a console
// error the player will never open. Fail loudly and legibly instead.
function showFatalError(title, detail) {
  const el = document.createElement('div');
  el.style.cssText = 'position:absolute;inset:0;z-index:999;display:flex;align-items:center;' +
    'justify-content:center;flex-direction:column;background:#0a0e0a;color:#e8ffe8;' +
    'font-family:Segoe UI,Arial,sans-serif;text-align:center;padding:32px;box-sizing:border-box';
  const h = document.createElement('h1');
  h.style.cssText = 'color:#ffdf8a;font-size:26px;letter-spacing:4px;margin:0 0 14px';
  h.textContent = title;
  const p = document.createElement('p');
  p.style.cssText = 'max-width:520px;line-height:1.6;color:rgba(255,255,255,.75);font-size:14px;margin:0';
  p.textContent = detail;
  el.appendChild(h); el.appendChild(p);
  document.body.appendChild(el);
}
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  showFatalError('WEBGL UNAVAILABLE',
    'This game needs WebGL, and your browser could not start it. Try Chrome or Edge, ' +
    'enable hardware acceleration in your browser settings, or update your graphics driver. ' +
    '(' + (err && err.message ? err.message : String(err)) + ')');
  throw err;
}
// Mobile browsers drop WebGL contexts routinely on tab-switch. Without these the
// game renders black forever with no way back.
canvas.addEventListener('webglcontextlost', function (e) {
  // required, or the context never restores
  e.preventDefault();
  contextLost = true;
  if (typeof started !== 'undefined' && started && typeof paused !== 'undefined' && !paused) {
    if (typeof pauseGame === 'function') pauseGame();
  }
  showContextNotice(true);
}, false);
canvas.addEventListener('webglcontextrestored', function () {
  contextLost = false;
  showContextNotice(false);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.needsUpdate = true;
}, false);
let contextLost = false;
let _ctxNotice = null;
function showContextNotice(show) {
  if (show && !_ctxNotice) {
    _ctxNotice = document.createElement('div');
    _ctxNotice.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);' +
      'z-index:998;background:rgba(6,10,6,.92);color:#ffdf8a;padding:18px 26px;border-radius:6px;' +
      'font-family:Segoe UI,Arial,sans-serif;font-size:14px;letter-spacing:2px;text-align:center';
    _ctxNotice.textContent = 'GRAPHICS CONTEXT LOST — RESTORING…';
    document.body.appendChild(_ctxNotice);
  } else if (!show && _ctxNotice) {
    _ctxNotice.remove(); _ctxNotice = null;
  }
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = graphicsShadowType(graphicsNow().shadowType || 'PCFShadowMap');
// r152 renamed the output transform and r165 removed the old spelling.
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
// Procedural surfaces (08_textures.js) are painted before the renderer exists.
(function () {
  const aniso = Math.min(graphicsNow().anisotropy, renderer.capabilities.getMaxAnisotropy());
  for (let i = 0; i < TEX_ALL.length; i++) TEX_ALL[i].anisotropy = aniso;
})();

const scene = new THREE.Scene();
scene.background = new THREE.Color(CFG.world.skyColor);
scene.fog = new THREE.Fog(CFG.world.fogColor, 12, 150);

const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 400);
const gunCamera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.01, 10);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  gunCamera.aspect = innerWidth / innerHeight; gunCamera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---- Lighting ----
// r155 made lighting physically correct and r165 removed `useLegacyLights`, the
// switch that used to restore the old behaviour. The difference for ambient,
// hemisphere and directional lights is exactly the pi factor legacy mode folded
// in, so reapplying it here reproduces the original exposure on the current
// engine. Verified against r128 screenshots at four fixed camera poses.
const LIGHT_COMPAT = Math.PI;
const sun = new THREE.DirectionalLight(0xffd9b0, 1.35 * LIGHT_COMPAT);
sun.position.set(45, 55, -30);
sun.castShadow = true;
sun.shadow.mapSize.set(graphicsNow().shadowSize, graphicsNow().shadowSize);
// The shadow frustum used to span the whole 120x120 arena, so a 2048 map spent
// most of its resolution on geometry nowhere near the player. Follow the player
// with a tight box instead: same map, far sharper shadows, less to re-render.
let SHADOW_EXTENT = graphicsNow().shadowExtent;
sun.shadow.camera.left = -SHADOW_EXTENT; sun.shadow.camera.right = SHADOW_EXTENT;
sun.shadow.camera.top = SHADOW_EXTENT; sun.shadow.camera.bottom = -SHADOW_EXTENT;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 200;
sun.shadow.bias = -0.0004;
scene.add(sun); scene.add(sun.target);
const SUN_OFFSET = new THREE.Vector3(45, 55, -30);
// Snap to whole texels so the shadow map does not shimmer as the player walks.
let SHADOW_TEXEL = (SHADOW_EXTENT * 2) / graphicsNow().shadowSize;
let _lastSunSx = null, _lastSunSz = null;
function applyWorldGraphics(plan) {
  const size = sun.shadow.mapSize.x;
  if (size !== plan.shadowSize || !plan.shadowEnabled) {
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    if (sun.shadow.mapPass) { sun.shadow.mapPass.dispose(); sun.shadow.mapPass = null; }
  }
  sun.castShadow = plan.shadowEnabled;
  sun.shadow.mapSize.set(plan.shadowSize, plan.shadowSize);
  SHADOW_EXTENT = plan.shadowExtent;
  SHADOW_TEXEL = (SHADOW_EXTENT * 2) / plan.shadowSize;
  sun.shadow.camera.left = -SHADOW_EXTENT; sun.shadow.camera.right = SHADOW_EXTENT;
  sun.shadow.camera.top = SHADOW_EXTENT; sun.shadow.camera.bottom = -SHADOW_EXTENT;
  sun.shadow.camera.updateProjectionMatrix();
  _lastSunSx = _lastSunSz = null;
  const aniso = Math.min(plan.anisotropy, renderer.capabilities.getMaxAnisotropy());
  for (const texture of TEX_ALL) {
    if (texture.anisotropy !== aniso) { texture.anisotropy = aniso; texture.needsUpdate = true; }
  }
  sun.shadow.needsUpdate = true;
}
function updateSunShadow(targetX, targetZ) {
  const sx = CORE.snapToTexel(targetX, SHADOW_TEXEL);
  const sz = CORE.snapToTexel(targetZ, SHADOW_TEXEL);
  if (sx === _lastSunSx && sz === _lastSunSz) return;
  _lastSunSx = sx; _lastSunSz = sz;
  sun.target.position.set(sx, 0, sz);
  sun.position.set(sx + SUN_OFFSET.x, SUN_OFFSET.y, sz + SUN_OFFSET.z);
  sun.target.updateMatrixWorld();
}
scene.add(new THREE.HemisphereLight(0x99b3d6, 0x3a3a46, 0.55 * LIGHT_COMPAT));
scene.add(new THREE.AmbientLight(0x606070, 0.35 * LIGHT_COMPAT));

// ---- Sky: gradient dome, sun glow, drifting fbm clouds (graphics pass) ----
// The shader runs the output chunks itself so the dome looks the same whether the
// frame goes straight to the canvas or through the post-FX target (where the
// tone map and sRGB encode move into the composite pass instead).
const SUN_SKY_DIR = new THREE.Vector3(150, 170, -100).normalize();
const SKY_UNIFORMS = {
  // authored as display colours; the shader works in linear light before the tone map
  top: { value: new THREE.Color(0x3d6cb0).convertSRGBToLinear() }, mid: { value: new THREE.Color(0x8fa9d2).convertSRGBToLinear() },
  horizon: { value: new THREE.Color(0xf0b088).convertSRGBToLinear() }, low: { value: new THREE.Color(0x4a4452).convertSRGBToLinear() },
  sunDir: { value: SUN_SKY_DIR }, time: { value: 0 }
};
function makeSkyMaterial(withClouds) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    defines: withClouds ? { CLOUDS: 1 } : {},
    uniforms: SKY_UNIFORMS,
    vertexShader: 'varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: [
      'varying vec3 vW; uniform vec3 top, mid, horizon, low, sunDir; uniform float time;',
      'float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }',
      'float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);',
      '  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }',
      'float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vn(p); p*=2.03; a*=0.5; } return s; }',
      'void main(){',
      '  vec3 d = normalize(vW); float h = d.y;',
      '  vec3 c = h > 0.0 ? mix(horizon, mid, smoothstep(0.0, 0.25, h)) : mix(horizon, low, smoothstep(0.0, 0.12, -h));',
      '  c = mix(c, top, smoothstep(0.22, 0.8, h));',
      '  float sd = max(dot(d, sunDir), 0.0);',
      '  c += vec3(1.0,0.72,0.45) * (pow(sd, 8.0) * 0.35 + pow(sd, 80.0) * 0.7);',
      '  c += vec3(1.0,0.95,0.85) * smoothstep(0.9975, 0.999, sd) * 3.0;',
      '#ifdef CLOUDS',
      '  if (h > 0.0) {',
      '    vec2 uv = d.xz / (h + 0.12) * 1.3 + vec2(time * 0.006, time * 0.002);',
      '    float n = fbm(uv * 1.6);',
      '    float cl = smoothstep(0.5, 0.8, n) * smoothstep(0.0, 0.15, h);',
      '    vec3 cc = mix(vec3(0.42,0.44,0.52), vec3(1.0,0.72,0.5), pow(sd, 3.0) * 0.7 + 0.25 * (1.0 - h));',
      '    c = mix(c, cc, cl * 0.8);',
      '  }',
      '#endif',
      '  gl_FragColor = vec4(c, 1.0);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}'
    ].join('\n')
  });
}
(function makeSky() {
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(320, 32, 16), makeSkyMaterial(true));
  skyDome.userData.sky = true;
  skyDome.renderOrder = -10;
  scene.add(skyDome);
})();
// Image-based reflections from the same sky, for the surfaces that should show
// them (metal, glass, painted steel, the viewmodel). Assigned per material rather
// than as scene.environment: IBL on every rough wall would add a second ambient
// term on top of the tuned hemisphere + ambient pair and wash the arena out.
let SKY_ENV = null;
(function buildSkyEnvironment() {
  try {
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), makeSkyMaterial(false)));
    const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 24), new THREE.MeshBasicMaterial({ color: 0x3a3d44 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -2;
    envScene.add(ground);
    const pmrem = new THREE.PMREMGenerator(renderer);
    SKY_ENV = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();
  } catch (e) { console.warn('environment map unavailable', e); }
})();
function withSkyEnv(mat, intensity) {
  if (SKY_ENV) { mat.envMap = SKY_ENV; mat.envMapIntensity = intensity; }
  return mat;
}
// horizon haze band
(function makeHaze() {
  const haze = new THREE.Mesh(
    new THREE.CylinderGeometry(200, 200, 30, 48, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xc9a37a, transparent: true, opacity: 0.28, side: THREE.BackSide, fog: false })
  );
  haze.position.y = 8; haze.userData.sky = true;
  scene.add(haze);
})();

// ---- Ground ----
const GROUND = 0;
TEX.asphalt.map.repeat.set(55, 55); TEX.asphalt.normalMap.repeat.set(55, 55);
const groundMat = new THREE.MeshStandardMaterial({
  color: 0x767c8e, map: TEX.asphalt.map, normalMap: TEX.asphalt.normalMap,
  normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.92
});
// Macro variation in world space so the 4 m asphalt tile never reads as a grid.
groundMat.onBeforeCompile = function (shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vGroundW;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGroundW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vGroundW;\nfloat gh(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }\nfloat gn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(gh(i),gh(i+vec2(1,0)),f.x), mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x), f.y); }')
    .replace('#include <map_fragment>', '#include <map_fragment>\nfloat gv = gn(vGroundW.xz * 0.06) * 0.6 + gn(vGroundW.xz * 0.21) * 0.4;\ndiffuseColor.rgb *= mix(0.74, 1.16, gv);');
};
// ---- Collision data ----
// static AABBs {min,max}
const colliders = [];
// world geometry meshes for scoped raycasting
const raycastColliders = [];
const mapBounds = CFG.world.size / 2 - 2;

const ground = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
raycastColliders.push(ground);
function addCollider(x, y, z, w, h, d, mat) {
  colliders.push({
    min: new THREE.Vector3(x - w/2, y - h/2, z - d/2),
    max: new THREE.Vector3(x + w/2, y + h/2, z + d/2),
    mat: mat || 'concrete'
  });
}
// Penetration class per collider. Derived from the RENDER material so no call site
// has to carry it: plywood cover and a concrete pillar are the same addBox() call
// today, and a round should not treat them the same (GUN-03). Populated just after
// MAT is declared, which is before buildArena() runs.
const PEN_MATERIAL = new Map();
function penMaterialFor(mat) {
  const m = PEN_MATERIAL.get(mat);
  return m === undefined ? 'concrete' : m;
}
// ---- Static geometry batching ----------------------------------------------
// addBox() used to create one Mesh + one BoxGeometry per box, which is why a
// ~15k-triangle arena cost ~200 draw calls. Boxes are now queued and merged into
// one mesh per (material x spatial region) by flushStaticBatches(); the AABB in
// `colliders[]` is still added immediately, so collision is completely unaffected.
const staticQueue = [];
// 2x2 regions across the 90 m arena. Phase 2 chose region batching over a plain
// merge-by-material so frustum culling and raycast bounding-sphere rejection keep
// working, and 30 m was picked without measuring the trade. Measured now, at a
// wave-15 load with six corpses:
//               batches   draw calls (centre/spawn/corner)   AI LOS    fireShot
//   30 m          70          219 / 137 / 136                0.0165 ms  0.267 ms
//   45 m          49          194 / 120 / 118                0.0222 ms  0.267 ms
//   90 m (one)    47          194 / 118 / 117                0.0228 ms  0.280 ms
// 45 m buys 21 fewer batches and ~25 fewer draw calls for six microseconds of
// extra line-of-sight work. Collapsing to a single region buys nothing beyond it
// and costs more on both raycast paths, which is exactly the culling loss Phase 2
// was protecting against.
const STATIC_REGION_SIZE = 45;
// Queue a piece of static world geometry. `geo` must already be baked into world
// space (the batch mesh itself sits at the origin); x/z decide its region.
function queueStatic(geo, x, z, mat, noShadow) {
  staticQueue.push({ geo: geo, x: x, z: z, mat: mat, noShadow: !!noShadow });
}
function addBox(x, y, z, w, h, d, mat, opts) {
  opts = opts || {};
  const g = new THREE.BoxGeometry(w, h, d);
  // Keep texels a constant world size so bricks do not stretch along long walls.
  if (mat.userData.texSize) boxWorldUV(g, w, h, d, mat.userData.texSize, (x * 73 + z * 131 + y * 17) | 0);
  g.translate(x, y, z);
  queueStatic(g, x, z, mat, opts.noShadow);
  if (!opts.noCollide) addCollider(x, y, z, w, h, d, opts.pen || penMaterialFor(mat));
}

// Concatenate several BufferGeometries that share an attribute layout.
// r128's build does not actually ship BufferGeometryUtils (it is an examples
// module), and BufferGeometry.merge() is lossy, so do it by hand.
function mergeGeometries(geos) {
  let vCount = 0, iCount = 0;
  for (let i = 0; i < geos.length; i++) {
    vCount += geos[i].attributes.position.count;
    iCount += geos[i].index ? geos[i].index.count : geos[i].attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);
  let vo = 0, io = 0;
  for (let g = 0; g < geos.length; g++) {
    const geo = geos[g];
    const p = geo.attributes.position, n = geo.attributes.normal, u = geo.attributes.uv;
    pos.set(p.array, vo * 3);
    if (n) nor.set(n.array, vo * 3);
    if (u) uv.set(u.array, vo * 2);
    const gi = geo.index;
    if (gi) { for (let i = 0; i < gi.count; i++) idx[io + i] = gi.array[i] + vo; io += gi.count; }
    else { for (let i = 0; i < p.count; i++) idx[io + i] = i + vo; io += p.count; }
    vo += p.count;
    // the per-box source geometry never reaches the GPU
    geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

function flushStaticBatches() {
  if (!staticQueue.length) return 0;
  // Shadow-casting and non-casting boxes cannot share a mesh, so fold that into
  // the batch key alongside the material.
  const items = staticQueue.map(function (b, i) {
    return { x: b.x, z: b.z, mat: b.mat.uuid + (b.noShadow ? ':ns' : ':s') };
  });
  const plan = CORE.planStaticBatches(items, STATIC_REGION_SIZE);
  let meshes = 0;
  plan.forEach(function (indices) {
    const first = staticQueue[indices[0]];
    const geos = [];
    for (let k = 0; k < indices.length; k++) geos.push(staticQueue[indices[k]].geo);
    const merged = new THREE.Mesh(mergeGeometries(geos), first.mat);
    merged.castShadow = !first.noShadow;
    merged.receiveShadow = true;
    merged.userData.staticBatch = true;
    scene.add(merged);
    raycastColliders.push(merged);
    meshes++;
  });
  staticQueue.length = 0;
  return meshes;
}

// ---- Materials ----
// userData.texSize is the world size (m) of one texture tile for boxWorldUV().
// Colours are tints over the procedural maps, picked so each surface averages out
// close to the flat colour it replaced.
function surfMat(params, texSize) {
  const m = new THREE.MeshStandardMaterial(params);
  if (texSize) m.userData.texSize = texSize;
  return m;
}
const MAT = {
  concrete: surfMat({ color: 0xe6e6ec, map: TEX.concrete.map, normalMap: TEX.concrete.normalMap, roughness: 0.9 }, 4),
  concrete2: surfMat({ color: 0xb4b8c2, map: TEX.concrete.map, normalMap: TEX.concrete.normalMap, roughness: 0.93 }, 3),
  brick: surfMat({ color: 0xf2e6e0, map: TEX.brick.map, normalMap: TEX.brick.normalMap, roughness: 0.92 }, 2.4),
  metal: withSkyEnv(surfMat({ color: 0xa6adb6, map: TEX.metal.map, normalMap: TEX.metal.normalMap, roughness: 0.5, metalness: 0.7 }, 3), 0.9),
  wood: surfMat({ color: 0xf0e8e0, map: TEX.wood.map, normalMap: TEX.wood.normalMap, roughness: 0.85 }, 1.5),
  frostedMetal: withSkyEnv(surfMat({ color: 0xccd6e2, map: TEX.frostedMetal ? TEX.frostedMetal.map : TEX.metal.map, normalMap: TEX.frostedMetal ? TEX.frostedMetal.normalMap : TEX.metal.normalMap, roughness: 0.45, metalness: 0.65 }, 3), 0.9),
  frostedWood: surfMat({ color: 0xe8e8ea, map: TEX.frostedWood ? TEX.frostedWood.map : TEX.wood.map, normalMap: TEX.frostedWood ? TEX.frostedWood.normalMap : TEX.wood.normalMap, roughness: 0.82 }, 1.5),
  ice: withSkyEnv(surfMat({ color: 0xa4ccdf, roughness: 0.12, metalness: 0.15 }, 2), 1.0),
  dark: withSkyEnv(surfMat({ color: 0x3a3e48, map: TEX.paint.map, normalMap: TEX.paint.normalMap, roughness: 0.75 }, 2), 0.4),
  accent: withSkyEnv(surfMat({ color: 0xd9ae2a, map: TEX.paint.map, roughness: 0.5, metalness: 0.3 }, 2), 0.5),
  red: withSkyEnv(surfMat({ color: 0xa33a30, map: TEX.paint.map, normalMap: TEX.paint.normalMap, roughness: 0.55, metalness: 0.35 }, 3), 0.7)
};

// One deliberately small district cue: reuse the existing canvas-texture and
// static-geometry paths to make the NE entry legible at a glance. The backing is
// non-colliding because this is a visual marker, not a new piece of cover.
const DISTRICT_READABILITY = {
  ne: { label: 'NORTH-EAST DISTRICT', panelColor: 0x1b2029, accentColor: 0xffd34d, emissiveIntensity: 0.85 }
};
window.__districtReadability = DISTRICT_READABILITY;
const districtSignMat = new THREE.MeshStandardMaterial({
  color: DISTRICT_READABILITY.ne.panelColor,
  roughness: 0.72,
  metalness: 0.15
});
const districtSignAccentMat = new THREE.MeshStandardMaterial({
  color: DISTRICT_READABILITY.ne.accentColor,
  emissive: DISTRICT_READABILITY.ne.accentColor,
  emissiveIntensity: DISTRICT_READABILITY.ne.emissiveIntensity,
  roughness: 0.4,
  metalness: 0.2
});
(function makeNorthEastDistrictSign() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#1b2029'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#ffd34d'; g.fillRect(0, 0, c.width, 8); g.fillRect(0, c.height - 8, c.width, 8);
  g.fillStyle = '#fff7d1';
  g.font = 'bold 36px Segoe UI, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(DISTRICT_READABILITY.ne.label, c.width / 2, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  districtSignMat.map = tex; districtSignMat.needsUpdate = true;
  const sign = new THREE.PlaneGeometry(12, 3);
  sign.rotateY(Math.PI);
  sign.translate(28, 3.7, -14.30);
  queueStatic(sign, 28, -14.30, districtSignMat, true);
})();
// Anything not listed is concrete, which is the conservative default: an untagged
// surface stops a round exactly as it did before this feature existed.
PEN_MATERIAL.set(MAT.wood, 'wood');
PEN_MATERIAL.set(MAT.metal, 'metal');
PEN_MATERIAL.set(MAT.dark, 'metal');
PEN_MATERIAL.set(MAT.accent, 'metal');
PEN_MATERIAL.set(MAT.red, 'metal');

// ---- Build urban arena ----
function buildUrbanArena() {
  const S = CFG.world.size;
  // perimeter walls
  addBox(0, 3, -S/2, S+4, 6, 1, MAT.brick);
  addBox(0, 3, S/2, S+4, 6, 1, MAT.brick);
  addBox(-S/2, 3, 0, 1, 6, S+4, MAT.brick);
  addBox(S/2, 3, 0, 1, 6, S+4, MAT.brick);

  // ---- Central 2-story building with an open, enterable ground floor ----
  // Ground-floor perimeter walls are segmented to leave doors on every side.
  [[-5.5,-7],[5.5,-7],[-5.5,7],[5.5,7]].forEach(function(p) { addBox(p[0], 1.7, p[1], 7, 3.4, 0.8, MAT.concrete); });
  [[-9,-4.5],[-9,4.5],[9,-4.5],[9,4.5]].forEach(function(p) { addBox(p[0], 1.7, p[1], 0.8, 3.4, 5, MAT.concrete); });
  // 2nd-floor slab
  addBox(0, 3.9, 0, 18.6, 0.5, 14.6, MAT.concrete2);
  // roof
  addBox(0, 6.65, 0, 18, 0.5, 14, MAT.concrete2);
  // 1st floor pillars
  [[-6,-4],[6,-4],[-6,4],[6,4]].forEach(function(p) { addBox(p[0], 1.7, p[1], 1.2, 3.4, 1.2, MAT.concrete2); });
  // 2nd floor parapets
  // Split north/south parapets so each staircase has a landing opening.
  [[-5.4,-7.0],[5.4,-7.0],[-5.4,7.0],[5.4,7.0]].forEach(function(p) { addBox(p[0], 4.55, p[1], 7.2, 0.9, 0.8, MAT.concrete2); });
  addBox(-9.0, 4.55, 0, 0.8, 0.9, 14, MAT.concrete2);
  addBox(9.0, 4.55, 0, 0.8, 0.9, 14, MAT.concrete2);
  // Walkable external stairs: 0.4m rises stay below the controller's 0.55m step limit.
  for (let i = 0; i < 10; i++) {
    const top = (i + 1) * 0.4;
    addBox(0, top / 2, 13.6 - i * 0.8, 3.2, top, 0.82, MAT.concrete2);
    addBox(0, top / 2, -13.6 + i * 0.8, 3.2, top, 0.82, MAT.concrete2);
  }

  // ---- Four corner districts ----
  // NE district: warehouse
  addBox(28, 2.5, -28, 16, 5, 12, MAT.metal);
  addBox(28, 5.6, -28, 16.4, 0.4, 12.4, MAT.metal);
  // side wall w/ gap
  addBox(20.2, 1, -22, 1.4, 2, 8, MAT.brick);
  addBox(28, 1, -34, 6, 2, 1.4, MAT.brick);
  // crates
  addBox(34, 1.1, -20.5, 2.2, 2.2, 2.2, MAT.wood);
  addBox(34, 3.3, -20.5, 2.2, 2.2, 2.2, MAT.wood, {noShadow:false});
  addBox(31.5, 1.1, -18, 2.2, 2.2, 2.2, MAT.wood);
  // container
  addBox(36, 1.6, -33, 3.2, 3.2, 3.2, MAT.metal);
  // High-contrast entrance marker for the warehouse district. These slim bars
  // frame the text panel and remain visual-only (no new collision surface).
  addBox(28, 5.18, -14.28, 12.2, 0.14, 0.16, districtSignAccentMat, { noCollide: true, noShadow: true });
  addBox(28, 2.22, -14.28, 12.2, 0.14, 0.16, districtSignAccentMat, { noCollide: true, noShadow: true });

  // NW district: ruins
  addBox(-28, 1.5, -28, 14, 3, 1, MAT.brick);
  addBox(-33.5, 1.5, -22, 1, 3, 13, MAT.brick);
  addBox(-24, 1.5, -30, 8, 3, 1, MAT.brick);
  addBox(-26, 0.6, -24, 4, 1.2, 4, MAT.concrete2);
  addBox(-20, 0.75, -33, 1.5, 1.5, 1.5, MAT.wood);
  addBox(-18.5, 0.75, -33, 1.5, 1.5, 1.4, MAT.wood);
  addBox(-36, 1, -34, 2, 2, 2, MAT.concrete2);
  addBox(-36, 3, -34, 2, 2, 2, MAT.concrete2);

  // SW district: fuel depot
  addBox(-28, 2, 28, 12, 4, 12, MAT.metal);
  addBox(-28, 4.4, 28, 12.4, 0.5, 12.4, MAT.metal);
  for (let i = 0; i < 3; i++) {
    // fuel tanks
    addBox(-33 + i * 5, 1.5, 22, 3, 3, 3, MAT.red);
    addBox(-33 + i * 5, 4.5, 22, 3, 3, 3, MAT.red);
  }
  addBox(-20, 0.7, 34, 1.4, 1.4, 1.4, MAT.wood);
  addBox(-22.5, 0.7, 34, 1.4, 1.4, 1.4, MAT.wood);

  // SE district: construction site
  addBox(26, 3, 30, 10, 6, 10, MAT.concrete);
  addBox(26, 6.4, 30, 10.5, 0.4, 10.5, MAT.concrete2);
  // scaffold legs
  addBox(33, 2, 24, 1.4, 4, 1.4, MAT.wood);
  addBox(33, 2, 26.5, 1.4, 4, 1.4, MAT.wood);
  // scaffold platform
  addBox(33, 4.05, 25.25, 1.6, 0.2, 4, MAT.wood);
  addBox(26, 1, 38, 4, 2, 1.5, MAT.brick);
  addBox(21, 0.75, 36, 1.5, 1.5, 1.5, MAT.wood);
  addBox(31, 0.75, 37, 1.5, 1.5, 1.5, MAT.wood);
  addBox(31, 2.25, 37, 1.5, 1.5, 1.5, MAT.wood);

  // ---- Central building windows (dark glass, dusk reflection) ----
  (function makeWindows() {
    const winMat = withSkyEnv(new THREE.MeshStandardMaterial({ color: 0x2b3d55, roughness: 0.08, metalness: 0.85, emissive: 0x1a2436, emissiveIntensity: 0.5 }), 1.2);
    const winGeoE = new THREE.PlaneGeometry(1.6, 1.1);
    const winGeoS = new THREE.PlaneGeometry(1.3, 1.1);
    const _winM = new THREE.Matrix4();
    const _winE = new THREE.Euler();
    const _winP = new THREE.Vector3();
    function winRow(x, z, ry, n, geo, y) {
      for (let i = 0; i < n; i++) {
        let px = x, pz = z;
        if (ry === 0) px = x + i * 3.1 - (n - 1) * 1.55;
        else pz = z + i * 3.1 - (n - 1) * 1.55;
        // Bake rotation + translation into the geometry so the windows batch too
        // (32 planes sharing one material were 32 separate draw calls).
        const g = geo.clone();
        _winM.compose(_winP.set(px, y, pz), new THREE.Quaternion().setFromEuler(_winE.set(0, ry, 0)), new THREE.Vector3(1, 1, 1));
        g.applyMatrix4(_winM);
        queueStatic(g, px, pz, winMat, true);
      }
    }
    // east + west faces (two floors)
    winRow(9.05, -3, Math.PI / 2, 4, winGeoE, 1.7);
    winRow(9.05, 3, Math.PI / 2, 4, winGeoE, 1.7);
    winRow(-9.05, -3, -Math.PI / 2, 4, winGeoE, 1.7);
    winRow(-9.05, 3, -Math.PI / 2, 4, winGeoE, 1.7);
    // north + south faces (above ground floor slab edge)
    winRow(-3, -7.05, Math.PI, 4, winGeoS, 1.7);
    winRow(3, -7.05, Math.PI, 4, winGeoS, 1.7);
    winRow(-3, 7.05, 0, 4, winGeoS, 1.7);
    winRow(3, 7.05, 0, 4, winGeoS, 1.7);
  })();

  // ---- Scattered cover throughout ----
  addBox(14, 1, 14, 2.4, 2, 2.4, MAT.concrete2);
  addBox(-14, 1, 14, 2.4, 2, 2.4, MAT.concrete2);
  addBox(14, 1, -14, 2.4, 2, 2.4, MAT.concrete2);
  addBox(-14, 1, -14, 2.4, 2, 2.2, MAT.concrete2);
  // south barricade
  addBox(0, 0.75, 30, 3, 1.5, 1.5, MAT.wood);
  addBox(4, 0.75, 30, 3, 1.5, 1.5, MAT.wood);
  addBox(2, 2.25, 30, 3, 1.5, 1.5, MAT.wood);
  // north barricade
  addBox(0, 0.75, -30, 3, 1.5, 1.5, MAT.wood);
  addBox(4, 0.75, -30, 3, 1.5, 1.5, MAT.wood);
  addBox(2, 2.25, -30, 3, 1.5, 1.5, MAT.wood);
  addBox(30, 0.75, 8, 1.5, 1.5, 1.5, MAT.wood);
  addBox(-30, 0.75, 8, 1.5, 1.5, 1.5, MAT.wood);
  addBox(30, 0.75, -8, 1.5, 1.5, 1.6, MAT.wood);
  addBox(-30, 0.75, -8, 1.5, 1.5, 1.6, MAT.wood);
  addBox(40, 0.75, 18, 1.5, 1.5, 1.5, MAT.wood);
  addBox(-40, 0.75, 18, 1.5, 1.5, 1.5, MAT.wood);
  addBox(40, 0.75, -18, 1.5, 1.6, 1.5, MAT.wood);
  addBox(-40, 0.75, -18, 1.5, 1.5, 1.5, MAT.wood);
  // barrels (procedural cylinders at build time; desktop swaps in the CC0 Kenney
  // survival-kit GLB later in scatterProps(), once the async GLB parse is done)
  function barrel(x, z) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.5, 12), MAT.red);
    m.position.set(x, 0.75, z); m.castShadow = true; m.receiveShadow = true;
    m.userData.oldBarrel = true;
    scene.add(m);
    raycastColliders.push(m);
    addCollider(x, 0.75, z, 1.1, 1.5, 1.1, 'metal');
  }
  barrel(11, 22); barrel(12.2, 22.6); barrel(-11, 22); barrel(-12.2, 22.6);
  barrel(11, -22); barrel(12.2, -22.6); barrel(-11, -22); barrel(-12.2, -22.6);
  barrel(22, 12); barrel(-22, 12); barrel(22, -12); barrel(-22, -12);
  barrel(35, 18); barrel(-35, 18); barrel(35, -18); barrel(-35, -18);
}

// ---- Build Snowy Compound arena ----
function buildSnowyArena() {
  const S = CFG.world.size;
  addBox(0, 3, -S/2, S+4, 6, 1, MAT.brick);
  addBox(0, 3, S/2, S+4, 6, 1, MAT.brick);
  addBox(-S/2, 3, 0, 1, 6, S+4, MAT.brick);
  addBox(S/2, 3, 0, 1, 6, S+4, MAT.brick);
  const def = (typeof CORE !== 'undefined' && CORE.getMapDef) ? CORE.getMapDef('snowy') : null;
  const boxes = def ? def.colliders : [];
  for (let i = 4; i < boxes.length; i++) {
    const b = boxes[i];
    const mat = b.mat === 'metal' ? MAT.frostedMetal : (b.mat === 'wood' ? MAT.frostedWood : (MAT[b.mat] || MAT.concrete));
    addBox((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2,
           +(b.max.x - b.min.x).toFixed(2), +(b.max.y - b.min.y).toFixed(2), +(b.max.z - b.min.z).toFixed(2),
           mat);
  }
  const icePatches = (def && def.icePatches) || [];
  for (let i = 0; i < icePatches.length; i++) {
    const p = icePatches[i];
    const w = +(p.maxX - p.minX).toFixed(2), d = +(p.maxZ - p.minZ).toFixed(2);
    addBox((p.minX + p.maxX) / 2, 0.02, (p.minZ + p.maxZ) / 2, w, 0.04, d, MAT.ice);
  }
}

// The duel yard is pure data: every wall, container and pallet stack lives in the
// map def, so geometry and collision can never disagree about where cover is.
function buildYardArena() {
  const def = (typeof CORE !== 'undefined' && CORE.getMapDef) ? CORE.getMapDef('yard') : null;
  const boxes = (def && def.colliders) || [];
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const mat = MAT[b.mat] || MAT.concrete;
    addBox((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2,
           +(b.max.x - b.min.x).toFixed(2), +(b.max.y - b.min.y).toFixed(2), +(b.max.z - b.min.z).toFixed(2),
           mat);
  }
}

// ---- Map Registry ----
function _regMap(id, fn) {
  const d = (typeof CORE !== 'undefined' && CORE.getMapDef) ? CORE.getMapDef(id) : {};
  return {
    id: id, name: d.name || id, worldSize: CFG.world.size, playerSpawn: d.playerSpawn || { x: 0, y: 0.9, z: 0 },
    get spawnPoints() { return CORE.getMapDef(id).spawnPoints; },
    get stationLayout() { return CORE.getMapDef(id).stationLayout; },
    get dominationFlags() { return CORE.getMapDef(id).dominationFlags; },
    get districts() { return CORE.getMapDef(id).districts; },
    get barriers() { return CORE.getMapDef(id).barriers; },
    build: fn
  };
}
const MAPS = { urban: _regMap('urban', buildUrbanArena), snowy: _regMap('snowy', buildSnowyArena), yard: _regMap('yard', buildYardArena) };

let activeMapId = (typeof getSetting === 'function' && typeof CORE !== 'undefined' && CORE.sanitizeMapId(getSetting('gameMap'))) || 'urban';
let activeMap = MAPS[activeMapId] || MAPS.urban;
let activeWeather = 'clear';
let weatherFogColor = CFG.world.fogColor;

function compatibleWeather(mapId, weather) {
  const options = ['clear', 'dusk', 'night', mapId === 'snowy' ? 'blizzard' : 'rain'];
  return options.includes(weather) ? weather : 'clear';
}
function chooseMatchWeather(mapId, choice) {
  const options = ['clear', 'dusk', 'night', mapId === 'snowy' ? 'blizzard' : 'rain'];
  return choice === 'random' ? options[Math.floor(Math.random() * options.length)] : compatibleWeather(mapId, choice);
}

function applyMatchWeather() {
  applyMapSkyPreset(activeMapId);
  if (typeof setNightLight === 'function') setNightLight(activeWeather === 'night');
  const shades = {
    dusk: [0x403653, 0x875c68, 0xc08468, 0x3d3949, 0x6c5762, 0.72],
    night: [0x101d38, 0x293a55, 0x52627a, 0x252f40, 0x303b50, 0.36],
    rain: [0x3c4d5b, 0x63717b, 0x859095, 0x454d55, 0x66717a, 0.7],
    blizzard: [0x7e92a0, 0xaabcc6, 0xd0dae0, 0x899ba9, 0xa5b8c4, 0.78]
  };
  const s = shades[activeWeather];
  if (s) weatherFogColor = s[4];
  sun.intensity = 1.35 * LIGHT_COMPAT * (s ? s[5] : 1);
  scene.fog.far = activeWeather === 'blizzard' ? 80 : activeWeather === 'rain' ? 110 : 150;
  if (!s) return;
  ['top', 'mid', 'horizon', 'low'].forEach(function (k, i) { SKY_UNIFORMS[k].value.setHex(s[i]).convertSRGBToLinear(); });
  scene.background.setHex(s[4]);
  scene.fog.color.setHex(s[4]);
  if (typeof POST !== 'undefined' && POST.enabled) scene.fog.color.convertSRGBToLinear();
}

function getActiveMap() { return activeMap; }

function applyMapSkyPreset(mapId) {
  const safe = (typeof CORE !== 'undefined' && CORE.sanitizeMapId) ? CORE.sanitizeMapId(mapId) : ((mapId === 'snowy') ? 'snowy' : 'urban');
  const def = (typeof CORE !== 'undefined' && CORE.getMapDef) ? CORE.getMapDef(safe) : null;
  const sky = (def && def.sky) || {
    top: 0x3d6cb0, mid: 0x8fa9d2, horizon: 0xf0b088, low: 0x4a4452,
    fogColor: 0x1a1f2b, skyColor: 0x8aa4c8,
    sunColor: 0xffd9b0, sunPos: [45, 55, -30], sunDir: [150, 170, -100]
  };
  weatherFogColor = sky.fogColor || CFG.world.fogColor;
  if (typeof SKY_UNIFORMS !== 'undefined' && SKY_UNIFORMS) {
    if (SKY_UNIFORMS.top && SKY_UNIFORMS.top.value) SKY_UNIFORMS.top.value.setHex(sky.top).convertSRGBToLinear();
    if (SKY_UNIFORMS.mid && SKY_UNIFORMS.mid.value) SKY_UNIFORMS.mid.value.setHex(sky.mid).convertSRGBToLinear();
    if (SKY_UNIFORMS.horizon && SKY_UNIFORMS.horizon.value) SKY_UNIFORMS.horizon.value.setHex(sky.horizon).convertSRGBToLinear();
    if (SKY_UNIFORMS.low && SKY_UNIFORMS.low.value) SKY_UNIFORMS.low.value.setHex(sky.low).convertSRGBToLinear();
    if (sky.sunDir && SKY_UNIFORMS.sunDir && SKY_UNIFORMS.sunDir.value) SKY_UNIFORMS.sunDir.value.set(sky.sunDir[0], sky.sunDir[1], sky.sunDir[2]).normalize();
  }
  if (typeof sun !== 'undefined' && sun) {
    if (sky.sunColor && sun.color) sun.color.setHex(sky.sunColor);
    if (sky.sunPos) {
      if (typeof SUN_OFFSET !== 'undefined' && SUN_OFFSET.set) SUN_OFFSET.set(sky.sunPos[0], sky.sunPos[1], sky.sunPos[2]);
      if (sun.position && sun.position.set) sun.position.set(sky.sunPos[0], sky.sunPos[1], sky.sunPos[2]);
    }
  }
  if (typeof scene !== 'undefined' && scene) {
    if (sky.skyColor && scene.background && scene.background.setHex) scene.background.setHex(sky.skyColor);
    if (sky.fogColor && scene.fog && scene.fog.color && scene.fog.color.setHex) scene.fog.color.setHex(sky.fogColor);
  }
  if (typeof groundMat !== 'undefined' && groundMat && typeof TEX !== 'undefined') {
    const isSnow = (safe === 'snowy');
    if (isSnow && TEX.snow) {
      if (TEX.snow.map && TEX.snow.map.repeat) TEX.snow.map.repeat.set(55, 55);
      if (TEX.snow.normalMap && TEX.snow.normalMap.repeat) TEX.snow.normalMap.repeat.set(55, 55);
      groundMat.map = TEX.snow.map;
      groundMat.normalMap = TEX.snow.normalMap;
      if (groundMat.color && groundMat.color.setHex) groundMat.color.setHex(0xe8f0f8);
      groundMat.roughness = 0.88;
    } else if (TEX.asphalt) {
      groundMat.map = TEX.asphalt.map;
      groundMat.normalMap = TEX.asphalt.normalMap;
      if (groundMat.color && groundMat.color.setHex) groundMat.color.setHex(0x767c8e);
      groundMat.roughness = 0.92;
    }
    groundMat.needsUpdate = true;
  }
}

function clearMapGeometry() {
  if (typeof scene !== 'undefined' && scene && scene.children) {
    for (let i = scene.children.length - 1; i >= 0; i--) {
      const obj = scene.children[i];
      if (obj && obj.userData && (obj.userData.staticBatch || obj.userData.oldBarrel)) {
        scene.remove(obj);
        if (typeof raycastColliders !== 'undefined') {
          const ri = raycastColliders.indexOf(obj);
          if (ri >= 0) raycastColliders.splice(ri, 1);
        }
        if (obj.geometry) obj.geometry.dispose();
      }
    }
  }
  staticQueue.length = 0;
  if (typeof colliders !== 'undefined') {
    for (let i = colliders.length - 1; i >= 0; i--) {
      if (!colliders[i].isProp) colliders.splice(i, 1);
    }
  }
  if (typeof clearDistrictBarriers === 'function') clearDistrictBarriers();
  if (typeof stations !== 'undefined') stations.length = 0;
  if (typeof openDistricts !== 'undefined') openDistricts.length = 0;
}

function rebuildMapEnvironment() {
  clearMapGeometry();
  buildArena();
  applyMapSkyPreset(activeMapId);
  if (typeof buildStations === 'function') buildStations();
  if (typeof buildDistrictBarriers === 'function') buildDistrictBarriers();
  if (typeof flushStaticBatches === 'function') flushStaticBatches();
  if (typeof rebuildWorldRayGrid === 'function') rebuildWorldRayGrid();
  if (typeof rebuildNavGrid === 'function') rebuildNavGrid();
  if (typeof invalidateMinimapBlocks === 'function') invalidateMinimapBlocks();
}

function setActiveMap(id, force) {
  const safe = (typeof CORE !== 'undefined' && CORE.sanitizeMapId) ? CORE.sanitizeMapId(id) : (id === 'snowy' ? 'snowy' : 'urban');
  const changed = (activeMapId !== safe);
  activeMapId = safe;
  activeMap = MAPS[safe] || MAPS.urban;
  if ((changed || force) && typeof buildStations === 'function') {
    rebuildMapEnvironment();
  }
  return activeMap;
}

function buildArena() {
  const m = getActiveMap();
  if (m && typeof m.build === 'function') m.build();
  else buildUrbanArena();
}
buildArena();
applyMapSkyPreset(activeMapId);
console.log('static batches:', flushStaticBatches(), 'meshes');

// ---- CC0 Kenney props (trees / crates / broken columns) scattered as cover ----
// Uses embedded GLBs (embedded in 05_assets.js). Each prop gets an AABB collider
// so it blocks movement, bullets, grenade bounce, enemy LOS, and shows on the minimap.
// Sizes are the GLB natural bounds x scale (tree 0.65x1.92 -> x2.5 etc).
// Lightweight mobile-safe stand-ins ensure cover remains visible even when a phone
// cannot decode/render the embedded GLBs from a local file.
const mobilePropMats = {
  bark: new THREE.MeshStandardMaterial({ color: 0x59452f, roughness: 1 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x3f5a3c, roughness: 1 }),
  crate: new THREE.MeshStandardMaterial({ color: 0x806443, roughness: 0.9 }),
  stone: new THREE.MeshStandardMaterial({ color: 0x77756e, roughness: 1 })
};
function makeMobileProp(kind) {
  const g = new THREE.Group();
  if (kind === 'TREE') {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 2.2, 6), mobilePropMats.bark);
    trunk.position.y = 1.1;
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.8, 7), mobilePropMats.leaf);
    crown.position.y = 3.1; g.add(trunk, crown);
  } else if (kind === 'CRATE') {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), mobilePropMats.crate);
    box.position.y = 0.275; g.add(box);
  } else {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 0.75, 7), mobilePropMats.stone);
    col.position.y = 0.375; g.add(col);
  }
  g.traverse(function (o) { if (o.isMesh) { o.userData.prop = true; o.castShadow = false; o.receiveShadow = true; } });
  return g;
}

function scatterProps() {
  const spots = [
    // [asset, x, z, scale, yaw]
    ['TREE', 8, 20, 2.6, 0.5], ['TREE', -8, 18, 2.5, -0.4], ['TREE', 18, -4, 2.4, 0.9],
    ['TREE', -20, 6, 2.6, 0.2], ['TREE', 6, -18, 2.5, -0.7], ['TREE', -6, -22, 2.4, 1.2],
    ['CRATE', 16, 8, 2.0, 0.3], ['CRATE', -16, -8, 2.0, -0.2], ['CRATE', 12, -10, 1.9, 0.5],
    ['COLUMN', 24, 14, 2.2, 0.1], ['COLUMN', -24, -14, 2.2, 0.8], ['COLUMN', 20, -20, 2.1, -0.3], ['COLUMN', -20, 20, 2.2, 1.6]
  ];
  // collider footprints (w,h,d) in world units, roughly matching scaled meshes
  const dims = { TREE: [1.7, 5.0, 1.7], CRATE: [1.1, 1.1, 1.1], COLUMN: [1.3, 1.6, 1.3] };
  let placed = 0;
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    const gltf = GLB_PARSED[s[0]];
    const mobileSafe = !(typeof graphicsAtBoot === 'function' ? graphicsAtBoot(IS_TOUCH)
      : CORE.graphicsSettings({}, typeof IS_TOUCH !== 'undefined' && IS_TOUCH)).sceneryDetailed;
    // A failed GLB parse must not remove gameplay cover on desktop: use the
    // same lightweight, visible stand-in already proven on mobile.
    const useSimpleProp = mobileSafe || !gltf;
    const m = useSimpleProp ? makeMobileProp(s[0]) : gltf.scene.clone(true);
    m.position.set(s[1], 0, s[2]);
    m.rotation.y = s[4];
    m.scale.setScalar(s[3]);
    // Crates and columns are knee-high; their shadows are barely visible but they
    // cost a full extra draw call each in the shadow pass. Trees keep theirs.
    const casts = s[0] === 'TREE';
    m.traverse(function (o) {
      if (o.isMesh) { o.castShadow = casts; o.receiveShadow = true; o.userData.prop = true; }
    });
    scene.add(m);
    raycastColliders.push(m);
    const d = dims[s[0]];
    addCollider(s[1], d[1] / 2, s[2], d[0], d[1], d[2]);
    if (colliders.length) colliders[colliders.length - 1].isProp = true;
    placed++;
  }
  // one stacked-crate cluster (two base + one top) for 2m-high cover
  const mobileSafe = !(typeof graphicsAtBoot === 'function' ? graphicsAtBoot(IS_TOUCH)
      : CORE.graphicsSettings({}, typeof IS_TOUCH !== 'undefined' && IS_TOUCH)).sceneryDetailed;
  // Keep stacked cover even when the crate asset did not parse.
  const useSimpleCrate = mobileSafe || !GLB_PARSED.CRATE;
  [[15, -24, 0, 0], [16.2, -24.4, 0, 0.2], [15.6, -24.2, 1.0, -0.1]].forEach(function (c) {
      const m = useSimpleCrate ? makeMobileProp('CRATE') : GLB_PARSED.CRATE.scene.clone(true);
      m.position.set(c[0], c[2], c[1]);
      m.rotation.y = c[3];
      m.scale.setScalar(2.0);
      m.traverse(function (o) {
        if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; o.userData.prop = true; }
      });
      scene.add(m);
      raycastColliders.push(m);
      addCollider(c[0], c[2] + 0.55, c[1], 1.1, 1.1, 1.1);
      if (colliders.length) colliders[colliders.length - 1].isProp = true;
  });
  placed += 3;
  // ---- Desktop barrel upgrade: swap the 16 procedural red cylinders for the
  // CC0 Kenney survival-kit GLB barrel (natural bounds ~0.24x0.34x0.24 m ->
  // scale 4.4 = ~1.06x1.5x1.06 m, matching the existing 1.1x1.5x1.1 collider).
  // Mobile keeps the lightweight cylinders (GPU/memory budget).
  if ((typeof graphicsAtBoot === 'function' ? graphicsAtBoot(IS_TOUCH)
    : CORE.graphicsSettings({}, typeof IS_TOUCH !== 'undefined' && IS_TOUCH)).sceneryDetailed && GLB_PARSED.BARREL) {
    // collect first, THEN remove: mutating scene.children during traverse()
    // shifts the live array and silently skips every other sibling
    const oldBarrels = [];
    scene.traverse(function (o) { if (o.userData && o.userData.oldBarrel) oldBarrels.push(o); });
    for (let i = 0; i < oldBarrels.length; i++) {
      const p = oldBarrels[i].position;
      scene.remove(oldBarrels[i]);
      const oldIdx = raycastColliders.indexOf(oldBarrels[i]);
      if (oldIdx !== -1) raycastColliders.splice(oldIdx, 1);
      const b = GLB_PARSED.BARREL.scene.clone(true);
      b.scale.setScalar(4.4);
      b.position.set(p.x, 0, p.z);
      // varied, deterministic
      b.rotation.y = (p.x * 3.7 + p.z * 1.3) % (Math.PI * 2);
      b.castShadow = true; b.receiveShadow = true;
      b.traverse(function (m) { if (m.isMesh) { m.userData.prop = true; m.castShadow = true; m.receiveShadow = true; } });
      scene.add(b);
      raycastColliders.push(b);
    }
    if (oldBarrels.length) console.log('GLB barrels placed:', oldBarrels.length);
  }
  // 48 GLB clones -> a handful of merged meshes
  batchScatteredProps();
  // props add colliders; the AI grid must see them
  rebuildNavGrid();
  // props/barrels changed raycastColliders
  rebuildWorldRayGrid();
  return placed;
}

// The scattered cover (trees, crates, columns, barrels) arrives as ~48 cloned GLB
// scene graphs, each its own draw call, all sharing a handful of materials. They
// never move, so bake their world transforms and merge them the same way the
// arena boxes are merged. Collision is untouched — colliders[] is a separate
// AABB list built when the props were placed.
function batchScatteredProps() {
  // Ancestors first. Object3D.updateMatrixWorld(force) composes matrixWorld from
  // the PARENT's matrixWorld, so calling it on a leaf whose group has never been
  // updated bakes an identity transform — which collapsed all 48 props onto the
  // origin at local scale the first time this was written.
  scene.updateMatrixWorld(true);
  const byMat = new Map();
  const roots = [];
  scene.traverse(function (o) {
    if (o.isMesh && o.userData && o.userData.prop) {
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!mat || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      // Only merge the plain attribute layout the merge helper understands.
      if (!o.geometry.attributes.normal || !o.geometry.attributes.uv) return;
      let list = byMat.get(mat.uuid);
      if (!list) { list = { mat: mat, meshes: [] }; byMat.set(mat.uuid, list); }
      list.meshes.push(o);
    }
  });
  if (!byMat.size) return 0;

  // Remember which top-level objects the props belong to, so they can be removed
  // from the scene and from raycastColliders once merged.
  scene.children.forEach(function (c) {
    let isProp = false;
    c.traverse(function (o) { if (o.isMesh && o.userData && o.userData.prop) isProp = true; });
    if (isProp) roots.push(c);
  });

  let made = 0;
  byMat.forEach(function (entry) {
    const geos = [];
    let castShadow = false;
    for (let i = 0; i < entry.meshes.length; i++) {
      const m = entry.meshes[i];
      m.updateMatrixWorld(true);
      const g = m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      geos.push(g);
      if (m.castShadow) castShadow = true;
    }
    if (!geos.length) return;
    const merged = new THREE.Mesh(mergeGeometries(geos), entry.mat);
    merged.castShadow = castShadow;
    merged.receiveShadow = true;
    merged.userData.prop = true;
    merged.userData.staticBatch = true;
    scene.add(merged);
    raycastColliders.push(merged);
    made++;
  });

  // Drop the originals.
  for (let i = 0; i < roots.length; i++) {
    scene.remove(roots[i]);
    const idx = raycastColliders.indexOf(roots[i]);
    if (idx !== -1) raycastColliders.splice(idx, 1);
  }
  console.log('prop batches:', made, 'from', roots.length, 'objects');
  return made;
}

// ---- World ray broad-phase --------------------------------------------------
// Bullets and AI line-of-sight both raycast the whole world. r128 has no BVH, so
// intersectObjects() walks the triangles of every root whose bounding sphere the
// ray touches. Narrow the root list to the meshes the ray's ground track actually
// crosses first. Rebuilt whenever raycastColliders changes.
let worldRayGrid = null;
const _rayIds = [];
const _rayTargets = [];
const _rayBB = new THREE.Box3();
function rebuildWorldRayGrid() {
  worldRayGrid = CORE.buildRayGrid({ cell: 8, halfExtent: CFG.world.size / 2 + 14 });
  for (let i = 0; i < raycastColliders.length; i++) {
    const o = raycastColliders[i];
    o.updateMatrixWorld(true);
    _rayBB.setFromObject(o);
    if (!isFinite(_rayBB.min.x) || !isFinite(_rayBB.max.x)) continue;
    CORE.rayGridInsert(worldRayGrid, i, _rayBB.min.x, _rayBB.min.z, _rayBB.max.x, _rayBB.max.z);
  }
  return worldRayGrid;
}
// Candidate roots for a ray. Falls back to the full list if the grid is not built.
function worldRayTargets(origin, dir, maxDist) {
  if (!worldRayGrid) return raycastColliders;
  CORE.rayGridQuery(worldRayGrid, origin.x, origin.z, dir.x, dir.z, maxDist, _rayIds);
  _rayTargets.length = 0;
  for (let i = 0; i < _rayIds.length; i++) {
    const o = raycastColliders[_rayIds[i]];
    if (o) _rayTargets.push(o);
  }
  return _rayTargets;
}

// ---- AI navigation grid ----------------------------------------------------
// The arena is fully static, so walkability is baked once from `colliders[]` and
// reused for the whole session. Enemies path with a shared flow field (one flood
// per recompute, not one per agent) — see CORE.computeFlowField.
//
// Rebuild whenever static geometry changes: after buildArena(), and again after
// scatterProps() drops in the async-loaded cover props.
let navGrid = null;
function rebuildNavGrid() {
  navGrid = CORE.buildNavGrid(colliders, {
    cell: 1,
    halfExtent: CFG.world.size / 2 + 1,
    stepH: STEP_H_AI,
    walkerHeight: 1.8,
    // Inflate obstacles by a body radius so routed cells keep a 0.4-0.56 m agent
    // clear of the walls it is being sent past. Doorways here are 4 m, so 0.5 m
    // of inflation still leaves 3 m of opening.
    agentRadius: 0.5
  });
  return navGrid;
}
// Matches the enemy controller's step-up allowance. Anything taller is a wall to
// the AI — which is also what keeps them off the external staircase, whose risers
// are cumulative boxes climbing to 4 m with no way back down.
const STEP_H_AI = 0.60;
rebuildNavGrid();
rebuildWorldRayGrid();
