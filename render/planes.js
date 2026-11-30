// Aircraft sprites for the live layer, rendered with the same isometric camera, sun and ink outline as the map
// (render/scene.js), so the planes look like they were painted into it.
//
// For every aircraft family it renders 32 headings into sprite sheets (render/planes.mjs writes them to viewer/planes/):
//   <fam>.webp       the plane, white with grey wings, lit by the map's sun, with an ink outline
//   <fam>-mask.webp  which pixels the viewer may repaint: red = tail, green = fuselage, blue = engines
//   <fam>-shadow.webp the plane's shadow on the ground, cast by the same sun
// World units are meters: x east, y up, z south (as in scene.js). Heading 0 points the nose north (-z).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

THREE.ColorManagement.enabled = false;

const SUN_AZIMUTH = 250, SUN_ELEVATION = 40; // keep in sync with render/scene.js
// The camera's angle above the horizon: 30 for the isometric map, another for a viewer with a steeper camera (?elev=40).
const CAMERA_ELEVATION = parseFloat(new URLSearchParams(location.search).get('elev') || '30');
const PX_PER_M = 6;
const HEADINGS = 32;
const deg = Math.PI / 180;

// Canonical size of each family: length, span, fuselage radius, gear height and the parts that differ.
export const FAMILIES = {
  n: { L: 38, S: 35.8, r: 2.0, gear: 1.3, sweep: 25, rc: 6.6, tip: 0.27, wingAt: 0.47, eng: [6.2], el: 4.6, ed: 2.2, fin: 7.2, finC: 6.5, stab: 12.6 },
  w: { L: 70, S: 63, r: 3.0, gear: 2.1, sweep: 31, rc: 13.5, tip: 0.24, wingAt: 0.46, eng: [10.2], el: 7.2, ed: 3.5, fin: 10.5, finC: 11, stab: 21 },
  q: { L: 72, S: 70, r: 3.3, gear: 2.2, sweep: 36, rc: 14.5, tip: 0.24, wingAt: 0.45, eng: [12.5, 22], el: 5.8, ed: 2.8, fin: 11, finC: 11.5, stab: 22 },
  r: { L: 33, S: 26, r: 1.5, gear: 1.1, sweep: 24, rc: 4.8, tip: 0.3, wingAt: 0.52, rear: true, el: 4.2, ed: 1.6, fin: 5.2, finC: 5, stab: 9, ttail: true },
  t: { L: 27, S: 27, r: 1.4, gear: 0.9, sweep: 2, rc: 2.6, tip: 0.6, wingAt: 0.46, high: true, eng: [4.1], el: 4.6, ed: 1.2, prop: 1.95, fin: 5.2, finC: 4.6, stab: 8, ttail: true },
  b: { L: 24, S: 24, r: 1.2, gear: 0.8, sweep: 28, rc: 3.8, tip: 0.32, wingAt: 0.5, rear: true, el: 3.4, ed: 1.2, fin: 4.2, finC: 3.6, stab: 8, ttail: true },
  g: { L: 8.5, S: 11, r: 0.6, gear: 0.5, sweep: 0, rc: 1.5, tip: 0.85, wingAt: 0.58, high: true, nose: true, prop: 0.95, fin: 1.5, finC: 1.6, stab: 3.4 },
  h: { L: 13, S: 11, r: 0.9, gear: 0.4, heli: true, fin: 1.8, finC: 1.4, stab: 2 },
};

const C = {
  body: 0xe2e0da, wing: 0x8f969f, wingTop: 0xa7aeb6, eng: 0xc4c7cb, dark: 0x262b33, glass: 0x2f3d50, gear: 0x3a3e44, prop: 0x55595f,
};
const lerp = (a, b, t) => a + (b - a) * t;
const lam = (color) => new THREE.MeshLambertMaterial({ color, flatShading: true });

// Every mesh carries a role: base parts, or one of the repaintable groups tail / body / eng.
function part(geo, color, role = 'base') {
  const m = new THREE.Mesh(geo, lam(color));
  m.userData.role = role;
  m.userData.color = color;
  return m;
}

function planform(points, thick) {
  // A flat outline in (x = sideways, z = fore-aft), extruded upward by thick.
  const s = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.rotateX(Math.PI / 2); // shape plane XY -> XZ, extruded downward
  g.translate(0, thick, 0);
  return g;
}

export function buildPlane(fam) {
  const F = FAMILIES[fam], g = new THREE.Group(), L = F.L, r = F.r;
  const cy = F.gear + r; // fuselage axis height
  const nose = -L / 2, tail = L / 2; // nose north (-z)

  if (F.heli) {
    const body = new THREE.SphereGeometry(1, 16, 10); body.scale(1.35, 1.25, 2.6); body.translate(0, F.gear + 1.2, -1.2);
    g.add(part(body, C.body, 'body'));
    const boom = new THREE.CylinderGeometry(0.22, 0.38, 7, 8); boom.rotateX(Math.PI / 2); boom.translate(0, F.gear + 1.6, 3.6);
    g.add(part(boom, C.body, 'body'));
    const fin = planform([[0, 0], [0, 1.2], [0.15, 1.2], [0.15, 0]], 0.15); fin.rotateZ(Math.PI / 2); fin.translate(0.08, F.gear + 1.4, 6.3);
    g.add(part(new THREE.BoxGeometry(0.15, 1.8, 1.1).translate(0, F.gear + 2.2, 6.8), C.body, 'tail'));
    const glass = new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2); glass.scale(1.1, 0.9, 1.2); glass.rotateX(-Math.PI / 2.6); glass.translate(0, F.gear + 1.45, -3.2);
    g.add(part(glass, C.glass));
    g.add(part(new THREE.CylinderGeometry(0.15, 0.15, 0.6, 6).translate(0, F.gear + 2.75, -1), C.gear));
    for (let i = 0; i < 4; i++) { const b = new THREE.BoxGeometry(0.35, 0.06, 5.4).translate(0, F.gear + 3.05, 2.7); b.rotateY(i * Math.PI / 2 + 0.4); g.add(part(b, C.dark)); }
    for (const s of [-1, 1]) g.add(part(new THREE.BoxGeometry(0.1, 0.1, 3.6).translate(s * 1.0, 0.1, -1.2), C.gear));
    return g;
  }

  // Fuselage: a lathe of the side profile, nose at -z.
  const prof = [
    [0.0, tail], [0.22 * r, tail - 0.3], [0.55 * r, tail - 0.08 * L], [0.92 * r, tail - 0.2 * L], [r, tail - 0.27 * L],
    [r, nose + 2.6 * r], [0.93 * r, nose + 1.5 * r], [0.72 * r, nose + 0.7 * r], [0.38 * r, nose + 0.18 * r], [0.0, nose],
  ].map(([rad, z]) => new THREE.Vector2(rad, -z));
  const fus = new THREE.LatheGeometry(prof, 20);
  fus.rotateX(Math.PI / 2); // lathe axis y -> z
  fus.translate(0, cy, 0);
  // Lift the tail cone a little, like a real fuselage.
  const p = fus.attributes.position;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i); if (z > tail - 0.27 * L) p.setY(i, p.getY(i) + ((z - (tail - 0.27 * L)) / (0.27 * L)) ** 2 * r * 0.55); }
  fus.computeVertexNormals();
  g.add(part(fus, C.body, 'body'));

  // Window line and cockpit glazing.
  if (fam !== 'g') {
    for (const s of [-1, 1]) g.add(part(new THREE.BoxGeometry(0.04, 0.24 * Math.max(1, r / 2), L * 0.62).translate(s * r * 0.985, cy + r * 0.28, -L * 0.04), C.glass));
    const ck = new THREE.SphereGeometry(r * 0.75, 12, 6, 0, Math.PI * 2, Math.PI * 0.18, Math.PI * 0.22);
    ck.scale(1, 0.9, 1.25); ck.translate(0, cy + r * 0.05, nose + 1.55 * r);
    g.add(part(ck, C.glass));
  }

  // Wings.
  const half = F.S / 2, sw = Math.tan(F.sweep * deg), rootLE = nose + F.wingAt * L - F.rc * 0.5, tipC = F.rc * F.tip;
  const wy = F.high ? cy + r * 0.85 : cy - r * 0.55;
  const leAt = (x) => rootLE + (Math.abs(x) - r * 0.8) * sw;
  for (const s of [-1, 1]) {
    const pts = [[s * r * 0.8, rootLE], [s * half, rootLE + (half - r * 0.8) * sw], [s * half, rootLE + (half - r * 0.8) * sw + tipC],
      [s * (r + 0.33 * (half - r)), rootLE + F.rc * 0.98 + 0.33 * (half - r) * sw * 0.55], [s * r * 0.8, rootLE + F.rc]];
    const thick = Math.max(0.25, F.rc * 0.05);
    g.add(part(planform(s > 0 ? pts : pts.reverse(), thick).translate(0, wy, 0), C.wingTop));
    // Flaps and ailerons: a darker band along the trailing edge, a hair above the wing.
    const te = (t) => { const x = lerp(r * 0.8, half, t), c = lerp(F.rc, tipC, t), le = rootLE + (x - r * 0.8) * sw; return [x, le + c, c]; };
    const [x0, e0, c0] = te(0.04), [x1, e1, c1] = te(0.93);
    const fl = [[s * x0, e0 - c0 * 0.24], [s * x1, e1 - c1 * 0.3], [s * x1, e1 - 0.02], [s * x0, e0 - 0.02]];
    g.add(part(planform(s > 0 ? fl : fl.reverse(), 0.04).translate(0, wy + thick + 0.01, 0), C.wing));
    if (F.sweep > 15) { // winglet
      const wx = s * half, wz = rootLE + (half - r * 0.8) * sw;
      g.add(part(new THREE.BoxGeometry(0.12, F.S * 0.035, tipC * 0.8).translate(wx, wy + F.S * 0.0175, wz + tipC * 0.45), C.body, 'tail'));
    }
  }

  // Engines.
  const nacelle = (x, y, z, el, ed) => {
    const geo = new THREE.CylinderGeometry(ed / 2, ed * 0.42, el, 14); geo.rotateX(Math.PI / 2); geo.translate(x, y, z);
    g.add(part(geo, C.eng, 'eng'));
    const intake = new THREE.CircleGeometry(ed * 0.38, 14); intake.rotateY(Math.PI); intake.translate(x, y, z - el / 2 - 0.01);
    g.add(part(intake, C.dark));
  };
  for (const ex of F.eng || []) for (const s of [-1, 1]) {
    const x = s * ex, le = leAt(x);
    if (F.high) nacelle(x, wy - F.ed * 0.15, le + F.el * 0.15, F.el, F.ed);
    else { nacelle(x, wy - F.ed * 0.55, le - F.el * 0.25, F.el, F.ed); g.add(part(new THREE.BoxGeometry(0.3, F.ed * 0.4, F.el * 0.6).translate(x, wy - F.ed * 0.15, le), C.wing)); }
    if (F.prop) { const d = new THREE.CircleGeometry(F.prop, 20); d.rotateY(Math.PI); d.translate(x, wy - F.ed * 0.15, le + F.el * 0.15 - F.el / 2 - 0.25); const m = new THREE.Mesh(d, new THREE.MeshBasicMaterial({ color: C.prop, transparent: true, opacity: 0.35 })); m.userData.role = 'base'; m.userData.color = C.prop; g.add(m); }
  }
  if (F.rear) for (const s of [-1, 1]) {
    const x = s * (r + F.ed * 0.62), z = tail - 0.3 * L;
    nacelle(x, cy + r * 0.25, z, F.el, F.ed);
    g.add(part(new THREE.BoxGeometry(F.ed * 0.6, 0.25, F.el * 0.5).translate(s * (r + 0.15), cy + r * 0.25, z), C.wing));
  }
  if (F.nose) { const d = new THREE.CircleGeometry(F.prop, 18); d.rotateY(Math.PI); d.translate(0, cy, nose - 0.15); const m = new THREE.Mesh(d, new THREE.MeshBasicMaterial({ color: C.prop, transparent: true, opacity: 0.4 })); m.userData.role = 'base'; m.userData.color = C.prop; g.add(m); }

  // Fin: swept, standing on the tail cone.
  const finBase = cy + r * 0.7, finRoot = tail - F.finC - 0.04 * L, finSweep = F.fin * 0.85;
  const finShape = new THREE.Shape([new THREE.Vector2(finRoot, 0), new THREE.Vector2(finRoot + F.finC, 0), new THREE.Vector2(finRoot + F.finC + finSweep * 0.15, F.fin), new THREE.Vector2(finRoot + finSweep, F.fin)]);
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: Math.max(0.25, r * 0.16), bevelEnabled: false });
  finGeo.rotateY(-Math.PI / 2); // shape x -> z
  finGeo.translate(Math.max(0.25, r * 0.16) / 2, finBase, 0);
  g.add(part(finGeo, C.body, 'tail'));

  // Horizontal stabiliser (T-tail on top of the fin for some families).
  const sy = F.ttail ? finBase + F.fin - 0.1 : cy + r * 0.25, sz = F.ttail ? finRoot + finSweep - 0.2 : tail - 0.16 * L, sc = F.finC * 0.75, ssw = Math.tan(30 * deg);
  for (const s of [-1, 1]) {
    const hs = F.stab / 2, pts = [[s * 0.2, sz], [s * hs, sz + hs * ssw], [s * hs, sz + hs * ssw + sc * 0.45], [s * 0.2, sz + sc]];
    g.add(part(planform(s > 0 ? pts : pts.reverse(), 0.22).translate(0, sy, 0), F.ttail ? C.body : C.wingTop, F.ttail ? 'tail' : 'base'));
  }

  // Landing gear.
  const wheel = (x, z, rr) => g.add(part(new THREE.CylinderGeometry(rr, rr, rr * 0.8, 10).rotateZ(Math.PI / 2).translate(x, rr, z), C.gear));
  wheel(0, nose + 0.12 * L, Math.min(0.5, F.gear * 0.35));
  for (const s of [-1, 1]) wheel(s * r * 1.15, rootLE + F.rc * 0.75, Math.min(0.75, F.gear * 0.45));
  return g;
}

// ---------------------------------------------------------------------------------------------

function camera(frameW, frameH, top) {
  const el = CAMERA_ELEVATION * deg, az = 45 * deg;
  const cam = new THREE.OrthographicCamera(-frameW / PX_PER_M / 2, frameW / PX_PER_M / 2, top, top - frameH / PX_PER_M, 1, 5000);
  const fwd = new THREE.Vector3(Math.cos(el) * Math.sin(az), -Math.sin(el), -Math.cos(el) * Math.cos(az));
  cam.position.copy(fwd.multiplyScalar(-2000));
  cam.up.set(0, 1, 0);
  cam.lookAt(0, 0, 0);
  return cam;
}

function lights(scene) {
  const az = SUN_AZIMUTH * deg, el = SUN_ELEVATION * deg;
  const sun = new THREE.DirectionalLight(0xfff4e0, 0.95 * Math.PI);
  sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(1000);
  scene.add(sun, new THREE.HemisphereLight(0xc8d8f0, 0x6a6450, 0.62 * Math.PI));
}

// Flatten a model onto the ground along the sun: its shadow.
function shadowOf(model) {
  const az = SUN_AZIMUTH * deg, el = SUN_ELEVATION * deg;
  const toSun = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  const m = new THREE.Matrix4().set(1, -toSun.x / toSun.y, 0, 0, 0, 0, 0, 0.02, 0, -toSun.z / toSun.y, 1, 0, 0, 0, 0, 1);
  const s = new THREE.Group(), black = new THREE.MeshBasicMaterial({ color: 0x000000 });
  model.updateMatrixWorld(true);
  model.traverse((o) => { if (o.isMesh && o.material.opacity !== 0.35 && o.material.opacity !== 0.4) { const g = o.geometry.clone().applyMatrix4(o.matrixWorld).applyMatrix4(m); s.add(new THREE.Mesh(g, black)); } });
  return s;
}

// ---------------------------------------------------------------------------------------------
// Narrow-bodies come from a real 3D model: "Jet airplane" by weirdybeardyman (OpenGameArt, CC0), converted to
// models/jet.glb. Its texture is painted here: the base is white with grey wings, and a mask marks the fin (red),
// the roof (green, the airline's top colour) and the engines (blue) for the viewer to repaint.
const JET = await new GLTFLoader().loadAsync('/models/jet.glb');
const JET_TEX = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = '/models/jet-plain.png'; });
const FIN = [[0, 0, 384, 111]], WING = [[384, 0, 640, 111], [0, 111, 1024, 435]], ROOF = [[0, 622, 1024, 48], [0, 860, 1024, 164]];
function jetTexture(kind) {
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d');
  if (kind === 'mask') {
    g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 1024);
    g.fillStyle = '#f00'; for (const r of FIN) g.fillRect(...r);
    g.fillStyle = '#0f0'; for (const r of ROOF) g.fillRect(...r);
  } else {
    g.fillStyle = '#eceef1'; g.fillRect(0, 0, 1024, 1024);
    g.fillStyle = '#b0b7c1'; for (const r of WING) g.fillRect(...r);
    g.globalCompositeOperation = 'multiply'; g.drawImage(JET_TEX, 0, 0); // windows, doors, cockpit
  }
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.anisotropy = 8;
  if (kind === 'mask') { t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; } else t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const jetTex = { base: jetTexture('base'), mask: jetTexture('mask') };
const lin = (hex) => new THREE.Color(hex).convertSRGBToLinear();
function buildJet(mode, F) {
  const src = JET.scene; src.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(src), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const m = src.clone(true);
  m.traverse((o) => {
    if (!o.isMesh) return;
    const mats = [].concat(o.material).map((mt) => {
      const n = mt.name;
      if (mode === 'mask') return new THREE.MeshBasicMaterial(n === 'Livery' ? { map: jetTex.mask } : { color: n === 'Engine' ? 0x0000ff : 0x000000 });
      const std = (hex, rough = 0.7, metal = 0.05) => new THREE.MeshStandardMaterial({ color: lin(hex), roughness: rough, metalness: metal });
      if (n === 'Livery') return new THREE.MeshStandardMaterial({ map: jetTex.base, roughness: 0.55, metalness: 0.05 });
      if (n === 'Engine') return std(0xdfe2e6, 0.5);
      if (n === 'EngineInterior' || n === 'Tyre') return std(0x1b1f26, 0.9);
      if (n === 'EngineShiny') return std(0xc9ccd0, 0.3, 0.5);
      if (n === 'Hub') return std(0x9a9da2, 0.5);
      return std(0xb7bcc4, 0.65);
    });
    o.material = mats.length === 1 ? mats[0] : mats;
  });
  const inner = new THREE.Group(); inner.add(m); inner.position.copy(ctr).multiplyScalar(-1);
  const wrap = new THREE.Group(); wrap.add(inner);
  wrap.scale.setScalar(F.L / size.x);
  wrap.rotation.y = Math.PI / 2; // the model's nose is +x; ours is -z
  wrap.position.y = (size.y / 2) * (F.L / size.x);
  const g = new THREE.Group(); g.add(wrap); return g;
}

function renderJetFamily(fam) {
  const F = FAMILIES[fam], size = Math.max(F.L, F.S), SS = 3;
  const frameW = Math.ceil(size * 1.12 * PX_PER_M / 2) * 2;
  const top = (F.gear + 2 * F.r + F.fin) * Math.cos(CAMERA_ELEVATION * deg) + size * 0.3 + 1;
  const frameH = Math.ceil((top + size * 0.36 + 2) * PX_PER_M / 2) * 2;
  const cols = 8, rows = HEADINGS / cols;
  const hi = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  hi.setPixelRatio(1); hi.setSize(frameW * SS, frameH * SS, false); hi.setClearColor(0, 0);
  hi.toneMapping = THREE.NeutralToneMapping; hi.toneMappingExposure = 0.95; hi.outputColorSpace = THREE.SRGBColorSpace;
  const lo = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true });
  lo.setPixelRatio(1); lo.setSize(frameW, frameH, false); lo.setClearColor(0, 0);
  const cam = camera(frameW, frameH, top);
  const sheets = { base: document.createElement('canvas'), mask: document.createElement('canvas'), shadow: document.createElement('canvas') };
  for (const c of Object.values(sheets)) { c.width = frameW * cols; c.height = frameH * rows; }
  const az = SUN_AZIMUTH * deg, el = SUN_ELEVATION * deg;
  const frame = () => { const c = document.createElement('canvas'); c.width = frameW; c.height = frameH; return c; };
  for (let i = 0; i < HEADINGS; i++) {
    const heading = (i * 360) / HEADINGS, ox = (i % cols) * frameW, oy = Math.floor(i / cols) * frameH;
    // 1. the plane: supersampled, a little muted, with a thin dark rim
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xfff0dc, 3.1); sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(100);
    scene.add(sun, new THREE.HemisphereLight(0xb9c7dd, 0x5d5349, 0.95));
    const model = buildJet('base', F); model.rotation.y = -heading * deg; scene.add(model);
    hi.render(scene, cam);
    const plane = frame(), pc = plane.getContext('2d');
    pc.imageSmoothingQuality = 'high'; pc.filter = 'saturate(0.85) contrast(1.04)'; pc.drawImage(hi.domElement, 0, 0, frameW, frameH); pc.filter = 'none';
    const rim = frame(), rc = rim.getContext('2d');
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) rc.drawImage(plane, dx, dy);
    rc.globalCompositeOperation = 'source-in'; rc.fillStyle = 'rgba(32,36,44,.7)'; rc.fillRect(0, 0, frameW, frameH);
    const bg = sheets.base.getContext('2d'); bg.drawImage(rim, ox, oy); bg.drawImage(plane, ox, oy);
    // 2. the repaint mask, same view, one pixel per pixel
    const mScene = new THREE.Scene(), mm = buildJet('mask', F); mm.rotation.y = -heading * deg; mScene.add(mm);
    lo.render(mScene, cam);
    const mc = frame(), mx = mc.getContext('2d', { willReadFrequently: true }); mx.drawImage(lo.domElement, 0, 0);
    const md = mx.getImageData(0, 0, frameW, frameH); for (let k = 0; k < md.data.length; k += 4) md.data[k + 3] = md.data[k + 3] < 128 ? 0 : 255;
    sheets.mask.getContext('2d').putImageData(md, ox, oy);
    // 3. the shadow
    const sScene = new THREE.Scene(), sm = buildJet('base', F); sm.rotation.y = -heading * deg; sScene.add(shadowOf(sm));
    lo.render(sScene, cam);
    sheets.shadow.getContext('2d').drawImage(lo.domElement, ox, oy);
  }
  hi.dispose(); lo.dispose();
  return { fam, frameW, frameH, cols, rows, headings: HEADINGS, pxPerM: PX_PER_M, ax: frameW / 2, ay: top * PX_PER_M, L: F.L, S: F.S,
    base: sheets.base.toDataURL('image/webp', 0.92), mask: sheets.mask.toDataURL('image/png'), shadow: sheets.shadow.toDataURL('image/webp', 0.9) };
}

window.renderFamily = (fam) => {
  if (fam === 'n') return renderJetFamily(fam);
  const F = FAMILIES[fam], size = Math.max(F.L, F.S);
  const frameW = Math.ceil(size * 1.12 * PX_PER_M / 2) * 2;
  const top = (F.gear + 2 * F.r + F.fin) * Math.cos(CAMERA_ELEVATION * deg) + size * 0.3 + 1;
  const bottomM = size * 0.36 + 2;
  const frameH = Math.ceil((top + bottomM) * PX_PER_M / 2) * 2;
  const cols = 8, rows = HEADINGS / cols;
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(frameW, frameH, false);
  renderer.setClearColor(0x000000, 0);
  const cam = camera(frameW, frameH, top);
  const sheets = { base: document.createElement('canvas'), mask: document.createElement('canvas'), shadow: document.createElement('canvas') };
  for (const c of Object.values(sheets)) { c.width = frameW * cols; c.height = frameH * rows; }
  const read = document.createElement('canvas'); read.width = frameW; read.height = frameH;
  const rctx = read.getContext('2d', { willReadFrequently: true });

  const grab = () => { rctx.clearRect(0, 0, frameW, frameH); rctx.drawImage(renderer.domElement, 0, 0); return rctx.getImageData(0, 0, frameW, frameH); };
  for (let i = 0; i < HEADINGS; i++) {
    const heading = (i * 360) / HEADINGS;
    const model = buildPlane(fam); model.rotation.y = -heading * deg;
    const scene = new THREE.Scene(); lights(scene); scene.add(model);
    const ox = (i % cols) * frameW, oy = Math.floor(i / cols) * frameH;

    // 1. The plane itself, with an ink line around it and on its inner edges (from a depth-like id pass).
    renderer.render(scene, cam);
    const base = grab();
    // Ink: a dark line around the silhouette (two pixels on the outside edge), and a softer one where two parts meet
    // (a big jump in colour between neighbours), like the outlines in the map.
    const d = base.data, W = frameW, H = frameH, out = new ImageData(W, H);
    const lum = (k) => d[k] * 0.3 + d[k + 1] * 0.59 + d[k + 2] * 0.11;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      if (d[k + 3] < 128) {
        // outer ink: a transparent pixel next to the plane becomes a dark rim
        let near = false;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && d[((yy * W + xx) * 4) + 3] >= 128) { near = true; break; } }
        if (near) { out.data[k] = 38; out.data[k + 1] = 42; out.data[k + 2] = 50; out.data[k + 3] = 235; }
        continue;
      }
      let f = 1;
      const l0 = lum(k);
      for (const [dx, dy] of [[1, 0], [0, 1]]) { const xx = x + dx, yy = y + dy; if (xx < W && yy < H) { const kk = (yy * W + xx) * 4; if (d[kk + 3] >= 128 && Math.abs(lum(kk) - l0) > 34) f = 0.72; } }
      out.data[k] = d[k] * f; out.data[k + 1] = d[k + 1] * f; out.data[k + 2] = d[k + 2] * f; out.data[k + 3] = 255;
    }
    sheets.base.getContext('2d').putImageData(out, ox, oy);

    // 2. The repaint mask: the same view with tail / fuselage / engines in pure red / green / blue, the rest black.
    const flat = { tail: 0xff0000, body: 0x00ff00, eng: 0x0000ff };
    model.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshBasicMaterial({ color: flat[o.userData.role] ?? 0x000000, transparent: o.material.transparent, opacity: o.material.opacity }); });
    renderer.render(scene, cam);
    const m = grab();
    for (let k = 0; k < m.data.length; k += 4) if (m.data[k + 3] < 128) m.data[k + 3] = 0; else m.data[k + 3] = 255;
    sheets.mask.getContext('2d').putImageData(m, ox, oy);

    // 3. The shadow on the ground.
    const model2 = buildPlane(fam); model2.rotation.y = -heading * deg;
    const sScene = new THREE.Scene(); sScene.add(shadowOf(model2));
    renderer.render(sScene, cam);
    sheets.shadow.getContext('2d').drawImage(renderer.domElement, ox, oy);
  }
  // The anchor: where the point on the ground under the plane's middle lands in a frame.
  const ax = frameW / 2, ay = top * PX_PER_M;
  return { fam, frameW, frameH, cols, rows, headings: HEADINGS, pxPerM: PX_PER_M, ax, ay, L: F.L, S: F.S,
    base: sheets.base.toDataURL('image/webp', 0.92), mask: sheets.mask.toDataURL('image/png'), shadow: sheets.shadow.toDataURL('image/webp', 0.9) };
};
window.ready = true;
