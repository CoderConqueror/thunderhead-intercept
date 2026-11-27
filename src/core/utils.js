import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Small, fast, seedable PRNG so procedural assets are reproducible. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Seeded 2D value noise with fractal sum, used for textures and turbulence. */
export function createNoise2D(seed = 1) {
  const rnd = mulberry32(seed);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rnd();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const fade = (t) => t * t * (3 - 2 * t);
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const X = xi & 255, Y = yi & 255;
    const a = vals[perm[X + perm[Y]]];
    const b = vals[perm[X + 1 + perm[Y]]];
    const c = vals[perm[X + perm[Y + 1]]];
    const d = vals[perm[X + 1 + perm[Y + 1]]];
    const u = fade(xf), v = fade(yf);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }
  function fbm(x, y, oct = 4) {
    let s = 0, amp = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) {
      s += amp * noise(x * f, y * f);
      n += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return s / n;
  }
  return { noise, fbm };
}

/**
 * Builds a skinned tube from a list of rings (arrays of Vector3 with equal length).
 * Rings are treated as closed loops; the first vertex is duplicated for a clean UV seam.
 * Winding: counter-clockwise rings (seen from +Z) lofted towards -Z face outwards; pass flip otherwise.
 */
export function loftRings(rings, { capStart = false, capEnd = false, vCoords = null, flip = false } = {}) {
  const m = rings[0].length;
  const n = rings.length;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j < n; j++) {
    const ring = rings[j];
    const v = vCoords ? vCoords[j] : j / (n - 1);
    for (let i = 0; i <= m; i++) {
      const p = ring[i % m];
      pos.push(p.x, p.y, p.z);
      uv.push(v, i / m);
    }
  }
  const row = m + 1;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < m; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      if (flip) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  const flipAll = flip;
  const addCap = (j, flip) => {
    const ring = rings[j];
    const center = new THREE.Vector3();
    ring.forEach((p) => center.add(p));
    center.multiplyScalar(1 / m);
    const ci = pos.length / 3;
    pos.push(center.x, center.y, center.z);
    uv.push(vCoords ? vCoords[j] : j / (n - 1), 0.5);
    for (let i = 0; i < m; i++) {
      const a = j * row + i, b = a + 1;
      if (flip !== flipAll) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  };
  if (capStart) addCap(0, false);
  if (capEnd) addCap(n - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Superellipse ring in the XY plane at depth z. Starts at the bottom so uv.y: 0 bottom, .25 +X side, .5 top, .75 -X side. */
export function superRing(cx, cy, z, w, h, segs, exp = 2.5, start = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = start + (i / segs) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / exp) * w;
    const y = Math.sign(s) * Math.pow(Math.abs(s), 2 / exp) * h;
    pts.push(new THREE.Vector3(cx + x, cy + y, z));
  }
  return pts;
}

/** Soft radial sprite texture. */
export function radialTexture(size = 128, stops = [[0, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => grd.addColorStop(o, col));
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 2x2 atlas of billowy puff textures, shared by clouds and smoke. */
export function puffAtlas(seed = 7, size = 256) {
  const c = makeCanvas(size * 2, size * 2);
  const g = c.getContext('2d');
  const rnd = mulberry32(seed);
  const { fbm } = createNoise2D(seed + 3);
  const img = g.createImageData(size * 2, size * 2);
  for (let tile = 0; tile < 4; tile++) {
    const ox = (tile % 2) * size, oy = Math.floor(tile / 2) * size;
    // a few overlapping lobes give a cauliflower silhouette
    const lobes = [];
    const nl = 5 + Math.floor(rnd() * 4);
    for (let i = 0; i < nl; i++) {
      const a = rnd() * Math.PI * 2, d = rnd() * 0.22;
      lobes.push([0.5 + Math.cos(a) * d, 0.52 + Math.sin(a) * d * 0.8, 0.18 + rnd() * 0.16]);
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        let dens = 0;
        for (const [lx, ly, lr] of lobes) {
          const dx = u - lx, dy = v - ly;
          const d = Math.sqrt(dx * dx + dy * dy) / lr;
          dens = Math.max(dens, 1 - d);
        }
        const n = fbm(u * 6 + tile * 13.1, v * 6 + tile * 7.7, 5);
        dens = dens * 1.3 + (n - 0.5) * 0.9;
        // edge falloff to guarantee transparent borders
        const ex = Math.min(u, 1 - u, v, 1 - v) * 6;
        dens *= clamp(ex, 0, 1);
        const a = clamp(dens, 0, 1);
        // bake a soft top-lit shade into RGB (top brighter, bottom darker)
        const shade = clamp(0.62 + (0.5 - v) * 0.55 + (n - 0.5) * 0.35, 0, 1);
        const i = ((oy + y) * size * 2 + (ox + x)) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(shade * 255);
        img.data[i + 3] = Math.round(Math.pow(a, 1.2) * 255);
      }
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/**
 * Merges static descendant meshes that share a material into one mesh per material,
 * expressed in `parent`'s local space. Cuts draw calls for bolted-together props.
 */
export function mergeStatic(parent, filter) {
  parent.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  const groups = new Map();
  parent.traverse((o) => {
    if (o.isMesh && !o.isInstancedMesh && filter(o)) {
      if (!groups.has(o.material)) groups.set(o.material, []);
      groups.get(o.material).push(o);
    }
  });
  for (const [mat, list] of groups) {
    if (list.length < 2) continue;
    const geos = list.map((o) => {
      const g = o.geometry.index ? o.geometry.clone() : o.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g.index ? g : g.setIndex([...Array(g.attributes.position.count).keys()]);
    });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'merged';
    parent.add(mesh);
    list.forEach((o) => o.removeFromParent());
  }
}
