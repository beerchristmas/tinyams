// Isometric scene of Schiphol (after Isometric Helenaveen), rendered tile by tile by render/run.mjs.
// World units are meters: x east, y up, z south, origin at the center of the 3 x 3 km area.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

THREE.ColorManagement.enabled = false; // colors are painted in sRGB and used as-is, like pixel art

const SUN_AZIMUTH = 250; // keep in sync with scripts/sun.py
const SUN_ELEVATION = 40;
const SLAB = 14; // depth of the diorama block under the ground
const CAMERA_ELEVATION = 30; // 2:1 pixel-art isometric
const TOP_MARGIN = 32;
const BACKGROUND = new THREE.Color(0x20242c);
const ROAD_ALPHA = 0.5; // marks road pixels in the color target, see makeRoads and the post pass

const DATA = '/data/build';
const TYPES = { house: 0, barn: 1, shed: 2, greenhouse: 3, tank: 4, silo: 5, canopy: 6, church: 7, tower: 8, turret: 9, school: 10, mast: 11, cross: 12 };

const rgb = (r, g, b) => new THREE.Color(r / 255, g / 255, b / 255);
const hash = (x) => {
  const s = Math.sin(x * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

const WALLS_BARN = [
  [rgb(108, 122, 104), 3], [rgb(78, 96, 80), 2], [rgb(150, 146, 132), 2], [rgb(120, 70, 54), 2], [rgb(96, 102, 108), 2],
];
// Roof colors snap to this palette after a little contrast from the aerial sample.
const ROOFS = [
  rgb(176, 84, 58), rgb(140, 64, 50), rgb(108, 56, 46), rgb(66, 68, 74), rgb(88, 90, 96), rgb(120, 122, 124),
  rgb(150, 150, 146), rgb(184, 182, 176), rgb(120, 92, 70), rgb(98, 114, 98), rgb(214, 214, 206), rgb(44, 48, 56),
];

function pickWeighted(list, r) {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let t = r * total;
  for (const [c, w] of list) if ((t -= w) <= 0) return c;
  return list[0][0];
}

function nearestRoof(c) {
  let best = ROOFS[0], bd = Infinity;
  for (const p of ROOFS) {
    const d = (p.r - c.r) ** 2 * 0.9 + (p.g - c.g) ** 2 * 1.2 + (p.b - c.b) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

// Facades by construction year (BAG): the eras of a Peel village.
const ERAS = [
  [1945, [[rgb(138, 68, 50), 4], [rgb(118, 58, 44), 3], [rgb(158, 90, 64), 2], [rgb(226, 220, 206), 1]], rgb(236, 234, 226)],
  [1970, [[rgb(160, 88, 62), 4], [rgb(176, 106, 74), 3], [rgb(140, 78, 58), 2], [rgb(200, 172, 132), 1]], rgb(232, 230, 222)],
  [1995, [[rgb(112, 72, 56), 3], [rgb(128, 84, 62), 3], [rgb(196, 170, 128), 2], [rgb(150, 80, 58), 2]], rgb(88, 62, 48)],
  [9999, [[rgb(150, 80, 60), 3], [rgb(112, 108, 104), 2], [rgb(226, 222, 212), 2], [rgb(84, 64, 52), 2], [rgb(176, 104, 74), 1]], rgb(58, 60, 64)],
];

function era(m) {
  return ERAS.find(([until]) => (m.year || 1985) < until);
}

function frameColor(m) {
  if (m.frame_fixed) return rgb(...m.frame_fixed);
  if (m.kind === 'school') return rgb(176, 40, 34);
  return era(m)[2];
}

function roofColor(m) {
  if (m.roof_fixed) return rgb(...m.roof_fixed);
  if (!m.roof_rgb) return ROOFS[4];
  const c = rgb(...m.roof_rgb);
  // Push saturation up a bit: the photo is hazy, pixel art is not.
  const hsl = {};
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(1, hsl.s * 1.5), hsl.l);
  return nearestRoof(c);
}

function wallColor(m) {
  if (m.wall_fixed) return rgb(...m.wall_fixed);
  if (m.kind === 'tank') return [rgb(74, 98, 82), rgb(150, 150, 140), rgb(64, 72, 80)][Math.floor(m.rand * 3)];
  if (m.kind === 'silo') return rgb(196, 198, 192);
  // Terminals, piers, hangars and offices: grey cladding, metal and glass rather than village brick.
  if ((m.area || 0) > 600) return pickWeighted(WALLS_LARGE, m.rand);
  if (m.kind === 'barn' || m.kind === 'shed') return pickWeighted(WALLS_BARN, m.rand);
  return pickWeighted(era(m)[1], m.rand);
}
const WALLS_LARGE = [
  [rgb(196, 199, 202), 4], [rgb(170, 178, 186), 3], [rgb(220, 222, 223), 2], [rgb(120, 134, 150), 2], [rgb(84, 98, 116), 1],
];

async function fetchF32(url) {
  return new Float32Array(await (await fetch(url)).arrayBuffer());
}

// ---------------------------------------------------------------------------------------------
// Buildings

const buildingVertex = `
attribute vec2 aUv;
attribute float aKind;
attribute float aType;
attribute float aAxis;
attribute vec3 aFrame;
attribute vec2 aAtlas;
varying vec3 vFrame;
varying vec2 vAtlas;
varying vec2 vUv2;
varying float vKind;
varying float vType;
varying float vAxis;
varying vec3 vWorld;
varying vec3 vWorldNormal;
`;

const buildingFragment = `
varying vec2 vUv2;
varying float vKind;
varying float vType;
varying float vAxis;
varying vec3 vWorld;
varying vec3 vWorldNormal;
varying vec3 vFrame;
varying vec2 vAtlas;
uniform sampler2D roofAtlas;

vec3 buildingPattern(vec3 base) {
  vec3 c = base;
  bool wall = vKind > 0.5 && vKind < 1.5;
  bool roof = vKind > 1.5;
  int type = int(vType + 0.5);
  if (wall) {
    if (type == 0) {
      // Houses: a grid of windows per storey, and a darker plinth.
      float fl = mod(vUv2.y, 2.8);
      float col = mod(vUv2.x + 0.4, 3.1);
      bool win = vUv2.y > 0.5 && fl > 0.85 && fl < 2.15 && col > 0.8 && col < 2.2;
      if (win) {
        c = vec3(0.21, 0.26, 0.33);
        if (fl > 1.95 || col < 0.98) c = vFrame;
      }
      if (vUv2.y < 0.35) c *= 0.72;
    } else if (type == 1 || type == 2) {
      // Barns and sheds: corrugated metal or brick with a concrete plinth.
      if (mod(vUv2.x, 1.2) < 0.3) c *= 0.88;
      if (vUv2.y < 0.9) c = mix(c, vec3(0.6, 0.6, 0.58), 0.6);
      float bay = mod(vUv2.x, 14.0);
      if (type == 1 && bay > 4.0 && bay < 8.0 && vUv2.y < 4.2 && vUv2.y > 0.2) c = vec3(0.36, 0.38, 0.4);
    } else if (type == 3) {
      // Greenhouse glass: pale with the crop showing through, white mullions.
      c = mix(vec3(0.74, 0.82, 0.84), vec3(0.42, 0.58, 0.42), 0.3);
      if (mod(vUv2.x, 2.0) < 0.28 || mod(vUv2.y, 1.7) < 0.22) c = vec3(0.9, 0.92, 0.92);
    } else if (type == 4) {
      if (mod(vUv2.y, 1.2) < 0.18) c *= 0.85;
    } else if (type == 5) {
      if (mod(vUv2.y, 1.6) < 0.2) c *= 0.82;
    } else if (type == 6) {
      // Canopy: mostly open, just posts.
      if (vUv2.y < 2.6 && mod(vUv2.x, 4.0) > 0.4) c = vec3(0.28, 0.27, 0.25);
    } else if (type == 7) {
      // Church: tall round-arched windows in bays, a darker plinth.
      float cx = mod(vUv2.x + 1.0, 4.2) - 2.1;
      float y = vUv2.y;
      bool arch = y > 6.0 && length(vec2(cx, y - 6.0)) < 0.75;
      if (abs(cx) < 0.75 && y > 2.2 && (y < 6.0 || arch)) {
        c = vec3(0.22, 0.25, 0.32);
        if (mod(y, 1.1) < 0.12 || abs(cx) < 0.06) c = vec3(0.55, 0.56, 0.58);
      }
      if (y < 0.6) c *= 0.78;
    } else if (type == 8) {
      // Church tower: louvred belfry, a clock face below it, a slit window, brick plinth.
      float u = vUv2.x, y = vUv2.y, top = vAxis;
      if (abs(u) < 0.8 && y > top - 3.8 && y < top - 0.9) {
        c = vec3(0.16, 0.16, 0.18);
        if (mod(y, 0.42) < 0.14) c = vec3(0.42, 0.36, 0.3);
      }
      float r = length(vec2(u, y - (top - 5.4)));
      if (r < 0.85) c = r < 0.1 ? vec3(0.15) : (r > 0.72 ? vec3(0.2, 0.2, 0.22) : vec3(0.93, 0.92, 0.86));
      if (abs(u) < 0.28 && y > 4.0 && y < 8.5) c = vec3(0.2, 0.22, 0.28);
      if (y < 0.6) c *= 0.78;
    } else if (type == 9) {
      // Roof turret: white, with arched openings near the top.
      if (abs(vUv2.x) < 0.22 && vUv2.y > vAxis - 1.9 && vUv2.y < vAxis - 0.4) c = vec3(0.18, 0.18, 0.2);
    } else if (type == 10) {
      // 1930s school: tall classroom windows with red frames.
      float col = mod(vUv2.x, 2.0);
      float y = vUv2.y;
      if (col > 0.45 && col < 1.55 && y > 0.9 && y < 3.7) {
        c = vec3(0.22, 0.25, 0.3);
        if (col < 0.58 || col > 1.42 || y < 1.02 || y > 3.58 || abs(y - 2.9) < 0.08) c = vFrame;
      }
      if (y < 0.5) c *= 0.8;
    } else if (type == 11) {
      // Lattice mast: steel cross-bracing.
      float a = fract((vUv2.x + vUv2.y) / 2.2), b = fract((vUv2.y - vUv2.x) / 2.2);
      c = (a < 0.16 || b < 0.16 || mod(vUv2.y, 2.2) < 0.25) ? vec3(0.78, 0.8, 0.82) : vec3(0.42, 0.44, 0.47);
    }
  } else if (roof) {
    if (type >= 8 && type != 10) {
      // Spires and caps: plain slate or metal.
    } else if (type == 3) {
      // Venlo greenhouse roof: rows of glass ridges, lit on one side.
      vec2 dir = vec2(cos(vAxis), sin(vAxis));
      float across = dot(vUv2, vec2(-dir.y, dir.x));
      float t = mod(across, 3.2);
      c = t < 1.6 ? vec3(0.88, 0.92, 0.93) : vec3(0.7, 0.79, 0.82);
      if (t < 0.22) c = vec3(0.56, 0.6, 0.62);
      float along = dot(vUv2, dir);
      if (mod(along, 5.0) < 0.2) c *= 0.93;
    } else {
      // The real roof from the aerial photo, when there is one: solar panels, skylights, chimneys.
      if (vAtlas.x >= 0.0) c = texture2D(roofAtlas, vAtlas).rgb;
      if (vWorldNormal.y < 0.97) {
        // Pitched roof: courses of tiles along the contour.
        if (mod(vWorld.y, 0.55) < 0.16) c *= vAtlas.x >= 0.0 ? 0.93 : 0.86;
      } else if (vAtlas.x < 0.0) {
        // Flat roof without a photo: gravel speckle.
        float n = fract(sin(dot(floor(vUv2 * 2.0), vec2(12.9898, 78.233))) * 43758.5453);
        c *= 0.95 + 0.08 * n;
      }
    }
  }
  return c;
}
`;

async function makeBuildings() {
  const meta = await (await fetch(`${DATA}/buildings.json`)).json();
  const v = await fetchF32(`${DATA}/buildings.bin`);
  const COLS = 12; // x y z, normal, u v, kind, building, atlas u v (see scripts/build_buildings.py)
  const n = v.length / COLS;
  const atlasUv = new Float32Array(n * 2);
  const atlas = await new THREE.TextureLoader().loadAsync(`${DATA}/roof_atlas.png`);
  atlas.generateMipmaps = false;
  atlas.minFilter = THREE.LinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const kind = new Float32Array(n), type = new Float32Array(n), axis = new Float32Array(n), col = new Float32Array(n * 3);
  const frame = new Float32Array(n * 3);
  const walls = meta.map(wallColor), roofs = meta.map(roofColor), frames = meta.map(frameColor);
  for (let i = 0; i < n; i++) {
    const o = i * COLS;
    atlasUv.set([v[o + 10], v[o + 11]], i * 2);
    pos.set([v[o], v[o + 1], v[o + 2]], i * 3);
    nor.set([v[o + 3], v[o + 4], v[o + 5]], i * 3);
    uv.set([v[o + 6], v[o + 7]], i * 2);
    kind[i] = v[o + 8];
    const b = v[o + 9], m = meta[b];
    type[i] = TYPES[m.kind] ?? 0;
    axis[i] = m.kind === 'greenhouse' ? m.axis : (m.param ?? m.axis);
    frame.set([frames[b].r, frames[b].g, frames[b].b], i * 3);
    const c = kind[i] === 2 ? roofs[b] : walls[b];
    col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  g.setAttribute('aType', new THREE.BufferAttribute(type, 1));
  g.setAttribute('aAxis', new THREE.BufferAttribute(axis, 1));
  g.setAttribute('aFrame', new THREE.BufferAttribute(frame, 3));
  g.setAttribute('aAtlas', new THREE.BufferAttribute(atlasUv, 2));
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.roofAtlas = { value: atlas };
    sh.vertexShader = buildingVertex + sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vUv2 = aUv; vKind = aKind; vType = aType; vAxis = aAxis; vFrame = aFrame; vAtlas = aAtlas;
       vWorld = position; vWorldNormal = normal;`,
    );
    sh.fragmentShader = buildingFragment + sh.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       diffuseColor.rgb = buildingPattern(diffuseColor.rgb);`,
    );
  };
  return new THREE.Mesh(g, mat);
}

// ---------------------------------------------------------------------------------------------
// Trees

const LEAVES = [rgb(78, 124, 50), rgb(92, 138, 56), rgb(66, 112, 48), rgb(106, 146, 60), rgb(84, 116, 44), rgb(72, 130, 64)];
const NEEDLES = [rgb(44, 84, 54), rgb(52, 92, 58), rgb(38, 74, 50)];

function lumpySphere(seed) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!seen.has(key)) seen.set(key, 0.82 + 0.3 * hash(seen.size * 7.1 + seed * 31.7));
    const k = seen.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  // Share vertices so the normals come out smooth: a soft blob instead of a faceted gem.
  const smooth = mergeVertices(g.deleteAttribute('normal').deleteAttribute('uv'));
  smooth.computeVertexNormals();
  return smooth;
}

// Three flat tones per crown: lit, mid and shade, like a cel-shaded illustration.
function toonRamp() {
  const t = new THREE.DataTexture(new Uint8Array([70, 70, 70, 255, 150, 150, 150, 255, 255, 255, 255, 255]), 3, 1);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

async function makeTrees() {
  const t = await fetchF32(`${DATA}/trees.bin`);
  const n = t.length / 10;
  const group = new THREE.Group();
  const variants = [0, 1, 2].map(lumpySphere);
  const ramp = toonRamp();
  const leafMat = new THREE.MeshToonMaterial({ gradientMap: ramp });
  const needleMat = new THREE.MeshToonMaterial({ gradientMap: ramp });
  const trunkMat = new THREE.MeshLambertMaterial({ color: rgb(92, 72, 54) });
  const counts = [0, 0, 0];
  let conifers = 0;
  for (let i = 0; i < n; i++) {
    if (t[i * 10 + 5] > 0.5) conifers++;
    else counts[Math.floor(t[i * 10 + 9] * 3) % 3]++;
  }
  const crowns = variants.map((g, k) => new THREE.InstancedMesh(g, leafMat, counts[k]));
  const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 7), needleMat, conifers);
  const trunks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), trunkMat, n);
  const fill = [0, 0, 0];
  let ci = 0;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const [x, z, h, r, base, kind, , , , seed] = t.subarray(i * 10, i * 10 + 10);
    q.setFromAxisAngle(up, seed * Math.PI * 2);
    const trunkW = Math.min(0.7, 0.3 + h * 0.02);
    const trunkH = Math.max(1, Math.min(base, h - 2 * Math.max(1, (h - base) / 2, Math.min(r * 0.9, h * 0.42))) + 0.8);
    m.compose(p.set(x, trunkH / 2, z), q, s.set(trunkW, trunkH, trunkW));
    trunks.setMatrixAt(i, m);
    if (kind > 0.5) {
      const bottom = base * 0.5;
      m.compose(p.set(x, (bottom + h) / 2, z), q, s.set(r * 0.9, h - bottom, r * 0.9));
      cones.setMatrixAt(ci, m);
      cones.setColorAt(ci++, NEEDLES[Math.floor(seed * 97) % NEEDLES.length]);
    } else {
      const k = Math.floor(seed * 3) % 3;
      // Full, round crowns: seen from above, a tree is mostly crown.
      const half = Math.max(1, (h - base) / 2, Math.min(r * 0.9, h * 0.42));
      m.compose(p.set(x, h - half, z), q, s.set(r * 1.12, half, r * 1.12));
      crowns[k].setMatrixAt(fill[k], m);
      const c = LEAVES[Math.floor(seed * 1013) % LEAVES.length].clone();
      c.multiplyScalar(0.92 + 0.16 * hash(seed * 77));
      crowns[k].setColorAt(fill[k]++, c);
    }
  }
  for (const mesh of [...crowns, cones, trunks]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

// ---------------------------------------------------------------------------------------------
// Ground and diorama block

async function makeGround(renderer, area) {
  const group = new THREE.Group();
  const loader = new THREE.TextureLoader();
  const size = area.chunk;
  const jobs = [];
  for (let ix = 0; ix < area.nx; ix++) {
    for (let iy = 0; iy < area.ny; iy++) {
      jobs.push(
        loader.loadAsync(`${DATA}/ground/${ix}_${iy}.png`).then((tex) => {
          tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
          const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex }));
          plane.rotation.x = -Math.PI / 2;
          plane.position.set(-area.hx + size / 2 + ix * size, 0, area.hz - size / 2 - iy * size);
          group.add(plane);
        }),
      );
    }
  }
  await Promise.all(jobs);
  return group;
}

// Roads, bridges and paved squares as polygons on the ground, so their edges stay as sharp as a building's
// instead of blurring with the ground texture, plus a darker kerb line along their outlines. Every triangle and
// kerb segment goes to the 500 m chunks it touches, clipped to the chunk, sampling that chunk's road layer
// (scripts/build_ground.py).
const KERB = 0.72; // kerb brightness, as a fraction of the road surface next to it

async function makeRoads(renderer, area) {
  renderer.localClippingEnabled = true;
  const { polygons, edges } = await (await fetch(`${DATA}/roads.json`)).json();
  const size = area.chunk;
  const chunks = new Map();
  const chunk = (ix, iy) => {
    const key = ix * 1000 + iy;
    if (!chunks.has(key)) chunks.set(key, { ix, iy, tri: [], line: [] });
    return chunks.get(key);
  };
  // Calls fn(chunk) for every chunk the box [x0, x1] x [z0, z1] overlaps.
  const overlapping = (x0, x1, z0, z1, fn) => {
    const i0 = Math.max(0, Math.floor((x0 + area.hx) / size)), i1 = Math.min(area.nx - 1, Math.floor((x1 + area.hx) / size));
    const j0 = Math.max(0, Math.floor((area.hz - z1) / size)), j1 = Math.min(area.ny - 1, Math.floor((area.hz - z0) / size));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) fn(chunk(i, j));
  };
  for (const { rings, bridge } of polygons) {
    // Without the closing point that repeats the first: triangulateShape drops it itself, in place, which would
    // shift the indices of every hole after it.
    const open = (r) => (r.length > 1 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1] ? r.slice(0, -1) : r);
    const pts = rings.map((r) => open(r).map(([x, z]) => new THREE.Vector2(x, z)));
    const flat = pts.flat();
    const y = bridge ? 0.06 : 0.03;
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(pts[0], pts.slice(1))) {
      const t = [flat[a], flat[b], flat[c]];
      const xs = t.map((p) => p.x), zs = t.map((p) => p.y);
      overlapping(Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs), (ch) => ch.tri.push(...t.map((p) => [p.x, y, p.y])));
    }
  }
  for (const ring of edges) {
    for (let k = 1; k < ring.length; k++) {
      const [ax, az] = ring[k - 1], [bx, bz] = ring[k];
      overlapping(Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz), (ch) => ch.line.push([ax, 0.08, az], [bx, 0.08, bz]));
    }
  }

  const loader = new THREE.TextureLoader();
  const group = new THREE.Group();
  await Promise.all([...chunks.values()].map(async ({ ix, iy, tri, line }) => {
    const cx0 = -area.hx + ix * size, cx1 = cx0 + size;
    const cz1 = area.hz - iy * size, cz0 = cz1 - size; // iy counts from the south edge; z points south
    const geometry = (verts) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts.flat(), 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(verts.flatMap(([x, , z]) => [(x - cx0) / size, (cz1 - z) / size]), 2));
      return geo;
    };
    const tex = await loader.loadAsync(`${DATA}/roads/${ix}_${iy}.png`);
    // Filtered like the ground, so the surface stays calm; the edges are sharp because the polygon ends there.
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    const clippingPlanes = [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), -cx0), new THREE.Plane(new THREE.Vector3(-1, 0, 0), cx1),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), -cz0), new THREE.Plane(new THREE.Vector3(0, 0, -1), cz1),
    ];
    // Alpha ROAD_ALPHA (written as is, no blending) marks road pixels for the post pass, which keeps the
    // painterly filter off them so it can't round their edges.
    const common = { map: tex, clippingPlanes, blending: THREE.NoBlending, opacity: ROAD_ALPHA };
    if (tri.length) {
      // Triangulation can come out either way round; the camera only looks down at them, so draw both sides.
      group.add(new THREE.Mesh(geometry(tri), new THREE.MeshBasicMaterial({ ...common, side: THREE.DoubleSide })));
    }
    if (line.length) {
      group.add(new THREE.LineSegments(geometry(line), new THREE.LineBasicMaterial({ ...common, color: new THREE.Color(KERB, KERB, KERB) })));
    }
  }));
  return group;
}

// ---------------------------------------------------------------------------------------------
// The airport: paint on the tarmac, the airfield lights and the jet bridges (scripts/build_airport.py).

const PAINT = { yellow: 0xe9b93a, white: 0xeeeeea, red: 0xc8452f };
const LIGHT_COLORS = [0x5b86ff, 0x3ddc84, 0xffffff, 0xfff1c9, 0xffffff, 0xffffff, 0xff3b30, 0xff4a3a, 0xffcc33, 0x3ddc84, 0xff4a3a, 0xff4a3a, 0xff6a5a];

async function makeAirport(area) {
  let A;
  try { A = await (await fetch(`${DATA}/airport.json`)).json(); } catch { return new THREE.Group(); }
  const loc = ([X, Y]) => [X - area.cx, area.cy - Y]; // RD -> x east, z south
  const group = new THREE.Group();
  const tris = { yellow: [], white: [], red: [] };
  const Y = 0.12; // just above the roads (0.03-0.08)

  // A flat strip of paint along a polyline, at least `minW` wide so it survives the pixel grid.
  const strip = (pts, w, col) => {
    const P = pts.map(loc);
    for (let i = 1; i < P.length; i++) {
      const [ax, az] = P[i - 1], [bx, bz] = P[i], L = Math.hypot(bx - ax, bz - az) || 1, nx = (-(bz - az) / L) * w / 2, nz = ((bx - ax) / L) * w / 2;
      tris[col].push([ax + nx, Y, az + nz], [bx + nx, Y, bz + nz], [bx - nx, Y, bz - nz], [ax + nx, Y, az + nz], [bx - nx, Y, bz - nz], [ax - nx, Y, az - nz]);
    }
  };
  // A rectangle along a direction (fx, fz), centred at (cx, cz): length along, width across.
  const rect = (cx, cz, fx, fz, len, wid, col) => {
    const nx = -fz, nz = fx, l = len / 2, w = wid / 2;
    const p = (a, b) => [cx + fx * a + nx * b, Y + 0.01, cz + fz * a + nz * b];
    tris[col].push(p(-l, -w), p(l, -w), p(l, w), p(-l, -w), p(l, w), p(-l, w));
  };

  for (const ln of A.lines) {
    if (ln.kind === 'taxiway') strip(ln.pts, 0.7, 'yellow');
    else if (ln.kind === 'taxilane') strip(ln.pts, 0.6, 'yellow');
    else if (ln.kind === 'stand') strip(ln.pts, 0.55, 'yellow');
    else if (ln.kind === 'mark') strip(ln.pts, 0.6, 'white');
  }
  // Stands: a red stop box where the nose wheel stops, and a short yellow stop bar across.
  for (const s of A.stands) {
    const [x, z] = loc(s.nose), fx = s.dir[0], fz = -s.dir[1];
    rect(x + fx * 3, z + fz * 3, fx, fz, 3.4, 3.4, 'red');
    rect(x, z, fx, fz, 0.6, 6, 'yellow');
  }
  // Holding positions: two solid and two dashed yellow bars across the taxiway.
  for (const h of A.holds) {
    const [x, z] = loc(h.at), fx = h.dir[0], fz = -h.dir[1];
    for (const off of [-2.1, -1.1]) rect(x + fx * off, z + fz * off, fx, fz, 0.5, 23, 'yellow');
    for (const off of [1.1, 2.1]) for (let k = -10; k <= 10; k += 3.4) rect(x + fx * off - fz * k, z + fz * off + fx * k, fx, fz, 0.5, 1.8, 'yellow');
  }
  // Runways: centreline dashes, threshold bars, aiming points, touchdown marks and edge lines.
  const runways = {};
  for (const r of A.runways) if (/^\d\d[LRC]?\/\d\d[LRC]?$/.test(r.ref)) (runways[r.ref] ||= { w: r.w, pts: [] }).pts.push(...r.pts);
  const labels = [];
  for (const [ref, r] of Object.entries(runways)) {
    let best = [r.pts[0], r.pts[1] || r.pts[0], -1];
    for (const a of r.pts) for (const b of r.pts) { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d > best[2]) best = [a, b, d]; }
    const [A0, B0, len] = best, [ax, az] = loc(A0), [bx, bz] = loc(B0), fx = (bx - ax) / len, fz = (bz - az) / len, hw = r.w / 2;
    for (let d = 300; d < len - 300; d += 50) rect(ax + fx * (d + 15), az + fz * (d + 15), fx, fz, 30, 0.9, 'white');
    for (const s of [-1, 1]) for (let d = 0; d < len; d += 60) rect(ax + fx * (d + 30) - fz * s * (hw - 1), az + fz * (d + 30) + fx * s * (hw - 1), fx, fz, 60, 0.9, 'white');
    // Both ends: the end at A faces +f, the end at B faces -f.
    const hdgAB = (Math.atan2(fx, -fz) * 180 / Math.PI + 360) % 360, [c1, c2] = ref.split('/');
    const firstAtA = Math.abs(((hdgAB - parseInt(c1, 10) * 10 + 540) % 360) - 180) < 90;
    for (const [tx, tz, gx, gz, code] of [[ax, az, fx, fz, firstAtA ? c1 : c2], [bx, bz, -fx, -fz, firstAtA ? c2 : c1]]) {
      const n = r.w >= 60 ? 8 : 6;
      for (let k = 0; k < n; k++) for (const s of [-1, 1]) { const off = s * (3 + k * (hw - 5) / n); rect(tx + gx * 24 - gz * off, tz + gz * 24 + gx * off, gx, gz, 30, 1.8, 'white'); }
      for (const s of [-1, 1]) rect(tx + gx * 400 - gz * s * hw * 0.38, tz + gz * 400 + gx * s * hw * 0.38, gx, gz, 45, 9, 'white');
      for (const d of [150, 300, 600, 750, 900]) for (const s of [-1, 1]) for (let k = 0; k < (d < 600 ? 3 : d < 900 ? 2 : 1); k++) {
        const off = s * (hw * 0.38 + k * 2.6); rect(tx + gx * (d + 11) - gz * off, tz + gz * (d + 11) + gx * off, gx, gz, 22, 1.6, 'white');
      }
      labels.push({ x: tx + gx * 75, z: tz + gz * 75, gx, gz, code });
    }
  }
  for (const [col, list] of Object.entries(tris)) {
    if (!list.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(list.flat(), 3));
    // Written like a road (alpha ROAD_ALPHA, no blending) so the painterly pass leaves the thin lines crisp.
    group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: PAINT[col], side: THREE.DoubleSide, blending: THREE.NoBlending, transparent: false, opacity: ROAD_ALPHA })));
  }
  // Runway numbers, read by a pilot on final: a canvas texture laid on the runway.
  for (const l of labels) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 128;
    const g = c.getContext('2d'); g.fillStyle = '#eeeeea'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 54px Helvetica, Arial, sans-serif'; g.fillText(l.code.slice(0, 2), 32, 36); if (l.code[2]) g.fillText(l.code[2], 32, 96);
    const tex = new THREE.CanvasTexture(c); tex.magFilter = THREE.NearestFilter;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(12, 24), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.5 }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = Math.atan2(-l.gx, -l.gz) + Math.PI; m.position.set(l.x, Y + 0.02, l.z);
    group.add(m);
  }

  // Airfield lights: small coloured discs, one merged mesh per colour.
  const byColor = new Map();
  for (const [X, Yr, code] of A.lights) {
    const [x, z] = loc([X, Yr]);
    if (!byColor.has(code)) byColor.set(code, []);
    byColor.get(code).push(x, z);
  }
  for (const [code, xs] of byColor) {
    const r = code <= 1 || code === 8 ? 0.55 : 0.7, seg = 6, verts = [];
    for (let i = 0; i < xs.length; i += 2) for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
      verts.push(xs[i], Y + 0.05, xs[i + 1], xs[i] + Math.cos(a0) * r, Y + 0.05, xs[i + 1] + Math.sin(a0) * r, xs[i] + Math.cos(a1) * r, Y + 0.05, xs[i + 1] + Math.sin(a1) * r);
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: LIGHT_COLORS[code], side: THREE.DoubleSide, blending: THREE.NoBlending, opacity: ROAD_ALPHA })));
  }

  // Jet bridges: a tunnel on a wheeled leg from the terminal wall to a cab at the aircraft door.
  const parts = { wall: [], roof: [], dark: [] };
  const box = (list, x, y, z, w, h, d, rotY) => { const b = new THREE.BoxGeometry(w, h, d); b.rotateY(rotY); b.translate(x, y, z); list.push(b); };
  for (const b of A.bridges) {
    const [ax, az] = loc(b.a), [bx, bz] = loc(b.b), len = Math.hypot(bx - ax, bz - az);
    if (len < 4 || len > 70) continue;
    const rot = Math.atan2(bx - ax, bz - az), mx = (ax + bx) / 2, mz = (az + bz) / 2;
    box(parts.wall, mx, 5.2, mz, 3.4, 2.8, len, rot); // tunnel
    box(parts.roof, mx, 6.7, mz, 3.6, 0.25, len, rot); // its roof
    box(parts.wall, bx, 5.0, bz, 4.2, 3.4, 4.2, rot); // cab at the door
    box(parts.roof, bx, 6.8, bz, 4.4, 0.25, 4.4, rot);
    const lx = ax + (bx - ax) * 0.68, lz = az + (bz - az) * 0.68;
    box(parts.dark, lx, 1.9, lz, 0.7, 3.8, 0.7, rot); // leg
    box(parts.dark, lx, 0.45, lz, 3.0, 0.9, 1.2, rot); // wheel bogie
    const rot2 = new THREE.CylinderGeometry(2.4, 2.4, 3.6, 12); rot2.translate(ax, 4.8, az); parts.wall.push(rot2); // rotunda
    const leg2 = new THREE.CylinderGeometry(0.5, 0.5, 3.2, 8); leg2.translate(ax, 1.6, az); parts.dark.push(leg2);
  }
  const mats = { wall: new THREE.MeshLambertMaterial({ color: 0xb9bec4 }), roof: new THREE.MeshLambertMaterial({ color: 0xdcdfe2 }), dark: new THREE.MeshLambertMaterial({ color: 0x4a4e55 }) };
  for (const [k, list] of Object.entries(parts)) if (list.length) group.add(new THREE.Mesh(mergeGeometries(list.map((g) => g.toNonIndexed())), mats[k]));
  return group;
}

function makeSlab(area) {
  // Peat and clay over sand: the polder soil of the Haarlemmermeer under Schiphol.
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 280;
  const ctx = c.getContext('2d');
  const layers = [
    [0, 6, '#4b3a26'], [6, 10, '#2e2218'], [10, 60, '#3a2a1c'], [60, 64, '#2a1f16'], [64, 110, '#45321f'],
    [110, 116, '#2c2117'], [116, 150, '#56402a'], [150, 158, '#7a6a4a'], [158, 280, '#b39c6c'],
  ];
  for (const [a, b, col] of layers) {
    ctx.fillStyle = col;
    ctx.fillRect(0, a, 4, b - a);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  const side = new THREE.MeshLambertMaterial({ map: tex });
  const top = new THREE.MeshBasicMaterial({ color: 0x3a2a1c });
  const box = new THREE.Mesh(new THREE.BoxGeometry(area.hx * 2, SLAB, area.hz * 2), [side, side, top, top, side, side]);
  box.position.y = -SLAB / 2 - 0.02;
  return box;
}

// ---------------------------------------------------------------------------------------------
// Camera, lights and the outline pass

const deg = Math.PI / 180;

// look: the compass direction the camera looks in, in degrees; 45 is north-east, and every quarter turn works.
function makeCamera(scale, area, look) {
  const el = CAMERA_ELEVATION * deg, az = look * deg;
  // Screen x of a ground point is x cos(az) + z sin(az), its depth x sin(az) - z cos(az): at the corners of the area
  // that reaches hx |cos| + hz |sin| and hx |sin| + hz |cos|. Looking north-east, both are (hx + hz) / sqrt(2).
  const u = area.hx * Math.abs(Math.cos(az)) + area.hz * Math.abs(Math.sin(az));
  const vGround = (area.hx * Math.abs(Math.sin(az)) + area.hz * Math.abs(Math.cos(az))) * Math.sin(el);
  const width = Math.round(2 * u * scale);
  const top = vGround + TOP_MARGIN;
  const bottom = -vGround - SLAB * Math.cos(el) - 6;
  const height = Math.round((top - bottom) * scale);
  const cam = new THREE.OrthographicCamera(-width / scale / 2, width / scale / 2, top, top - height / scale, 10, 9000);
  const fwd = new THREE.Vector3(Math.cos(el) * Math.sin(az), -Math.sin(el), -Math.cos(el) * Math.cos(az));
  cam.position.copy(fwd.multiplyScalar(-4000));
  cam.up.set(0, 1, 0);
  cam.lookAt(0, 0, 0);
  return { cam, width, height };
}

function makeLights(scene) {
  const az = SUN_AZIMUTH * deg, el = SUN_ELEVATION * deg;
  // Toward the sun, in world axes: east = +x, north = -z.
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  const sun = new THREE.DirectionalLight(0xfff4e0, 0.95 * Math.PI);
  sun.position.copy(dir.multiplyScalar(1000));
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0xc8d8f0, 0x6a6450, 0.62 * Math.PI));
}

const outlineShader = {
  uniforms: { tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, range: { value: 1 }, bg: { value: BACKGROUND }, radius: { value: 0 },
    objectsPass: { value: false }, invViewProj: { value: new THREE.Matrix4() } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 texel; uniform float range; uniform vec3 bg; uniform int radius;
    uniform bool objectsPass; uniform mat4 invViewProj;
    varying vec2 vUv;
    float depthAt(vec2 uv) { return texture2D(tDepth, uv).x * range; }

    // Kuwahara filter: each pixel takes the mean of whichever neighbouring quadrant is the most uniform.
    // It flattens grain into painted areas but keeps edges, the look of a hand-coloured illustration.
    // Road pixels (alpha below 0.75, see makeRoads) are skipped: a flat road would otherwise win every quadrant
    // next to it and spread over the verge.
    vec3 kuwahara(vec2 uv) {
      vec3 bestMean = texture2D(tColor, uv).rgb;
      float bestVar = 1e9;
      for (int q = 0; q < 4; q++) {
        vec2 dir = vec2(q == 1 || q == 3 ? 1.0 : -1.0, q >= 2 ? 1.0 : -1.0);
        vec3 m = vec3(0.0), s = vec3(0.0);
        float n = 0.0;
        for (int j = 0; j <= 4; j++) {
          for (int i = 0; i <= 4; i++) {
            if (i > radius || j > radius) continue;
            vec4 c = texture2D(tColor, uv + dir * vec2(float(i), float(j)) * texel);
            if (c.a < 0.75) continue;
            m += c.rgb; s += c.rgb * c.rgb; n += 1.0;
          }
        }
        if (n < 1.0) continue;
        m /= n;
        vec3 v = s / n - m * m;
        float var = v.r + v.g + v.b;
        if (var < bestVar) { bestVar = var; bestMean = m; }
      }
      return bestMean;
    }

    void main() {
      if (objectsPass) {
        // A mask of what stands up from the ground: white where the visible surface is more than 30 cm up (buildings,
        // trees, masts), black for the ground, roads and bridges. The viewer draws this part of the map again over
        // the cars and walkers that are behind it.
        float z = texture2D(tDepth, vUv).x;
        vec4 p = invViewProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
        gl_FragColor = vec4(vec3(z < 1.0 && p.y / p.w > 0.3 ? 1.0 : 0.0), 1.0);
        return;
      }
      vec4 c = texture2D(tColor, vUv);
      if (radius > 0 && c.a >= 0.75) c.rgb = kuwahara(vUv);
      float d = depthAt(vUv);
      float gap = 0.0;
      gap = max(gap, depthAt(vUv + vec2(texel.x, 0.0)) - d);
      gap = max(gap, depthAt(vUv - vec2(texel.x, 0.0)) - d);
      gap = max(gap, depthAt(vUv + vec2(0.0, texel.y)) - d);
      gap = max(gap, depthAt(vUv - vec2(0.0, texel.y)) - d);
      // A big step in depth means this pixel is the near side of a silhouette: ink it.
      if (gap > 2.2) c.rgb *= 0.58;
      gl_FragColor = vec4(c.rgb, 1.0);
    }`,
};

// ---------------------------------------------------------------------------------------------

async function main() {
  const params = new URLSearchParams(location.search);
  const scale = parseFloat(params.get('scale') || '3');
  const radius = parseInt(params.get('kuwahara') || '0');
  const objectsPass = params.get('pass') === 'objects';
  const look = parseFloat(params.get('look') || '45');
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(1);
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = BACKGROUND;
  makeLights(scene);
  const area = await (await fetch(`${DATA}/area.json`)).json();
  area.hx = (area.xmax - area.xmin) / 2;
  area.hz = (area.ymax - area.ymin) / 2;
  const [ground, roads, buildings, trees, airport] = await Promise.all([makeGround(renderer, area), makeRoads(renderer, area), makeBuildings(), makeTrees(), makeAirport(area)]);
  scene.add(ground, roads, buildings, trees, airport, makeSlab(area));

  const { cam, width, height } = makeCamera(scale, area, look);
  let target = null;
  const post = new THREE.ShaderMaterial(outlineShader);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post);
  const postScene = new THREE.Scene();
  postScene.add(quad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function ensureTarget(w, h) {
    if (target && target.width === w && target.height === h) return;
    target?.dispose();
    target = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true });
    target.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    target.texture.minFilter = target.texture.magFilter = THREE.NearestFilter;
  }

  const crop = document.createElement('canvas');
  window.renderTile = (tx, ty, tw, th) => {
    const m = 8; // margin in pixels, cropped off again below
    const x = tx - m, y = ty - m, w = tw + 2 * m, h = th + 2 * m;
    renderer.setSize(w, h, false);
    ensureTarget(w, h);
    cam.setViewOffset(width, height, x, y, w, h);
    cam.updateProjectionMatrix();
    renderer.setRenderTarget(target);
    renderer.render(scene, cam);
    post.uniforms.tColor.value = target.texture;
    post.uniforms.tDepth.value = target.depthTexture;
    post.uniforms.texel.value.set(1 / w, 1 / h);
    post.uniforms.range.value = cam.far - cam.near;
    post.uniforms.radius.value = radius;
    post.uniforms.objectsPass.value = objectsPass;
    post.uniforms.invViewProj.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).invert();
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
    crop.width = tw;
    crop.height = th;
    crop.getContext('2d').drawImage(renderer.domElement, m, m, tw, th, 0, 0, tw, th);
    return crop.toDataURL('image/png');
  };
  window.sceneInfo = { width, height, scale, top: cam.top, look, area };
  window.ready = true;
}

main().catch((e) => {
  window.loadError = String(e.stack || e);
  console.error(e);
});
