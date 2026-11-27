import * as THREE from 'three';
import { env } from '../core/env.js';
import { loftRings, superRing, mulberry32, damp, clamp, radialTexture, mergeStatic } from '../core/utils.js';
import { paintHull, paintPanelTexture } from './hullTexture.js';

/*
 * LZ-XIII "Leviathan": a fictional rigid airship scaled up from the proportions of the
 * 1930s Hindenburg class (length/diameter ~5.9). See REFERENCE_NOTES.md.
 * Local frame: +X = bow, +Y = up, +Z = starboard, units in metres.
 */
export const L = 320;
export const R = 27;
const FRAME_SPACING = 15;
const PANELS = 36;

export function hullRadius(t) {
  if (t <= 0 || t >= 1) return 0;
  if (t > 0.62) {
    const s = (t - 0.62) / 0.38;
    return R * Math.pow(Math.max(0, 1 - Math.pow(s, 2.3)), 0.5);
  }
  const s = (0.62 - t) / 0.62;
  return R * Math.pow(Math.max(0, 1 - Math.pow(s, 1.9)), 0.85);
}
const tOf = (x) => x / L + 0.5;
const xOf = (t) => (t - 0.5) * L;
const radiusAtX = (x) => hullRadius(tOf(x));
const dirAt = (theta, out = new THREE.Vector3()) => out.set(0, Math.cos(theta), Math.sin(theta));
const surfacePoint = (x, theta, inset = 0) => dirAt(theta).multiplyScalar(radiusAtX(x) - inset).setX(x);

export const SECTION_DEFS = [
  { key: 'aft', name: 'AFT', t: 0.30 },
  { key: 'mid', name: 'MIDSHIP', t: 0.465 },
  { key: 'fwd', name: 'FORWARD', t: 0.63 },
];
const ENGINE_THETA = 1.08; // radians away from keel

function strut(a, b, radius, mat, segs = 6) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const g = new THREE.CylinderGeometry(radius, radius, len, segs, 1);
  const m = new THREE.Mesh(g, mat);
  m.userData.static = true;
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

function buildHullGeometry(rnd, damagedCells) {
  const NA = PANELS * 4;
  const NJ = 300;
  const pos = [], uv = [], flutter = [], idx = [];
  for (let j = 0; j <= NJ; j++) {
    const u = j / NJ;
    const t = 0.5 - 0.5 * Math.cos(Math.PI * u);
    const x = xOf(t);
    const rb = hullRadius(t);
    const along = (x + L / 2) / FRAME_SPACING;
    const bay = Math.floor(along);
    const fx = along - bay;
    for (let i = 0; i <= NA; i++) {
      const theta = (i / NA) * Math.PI * 2;
      const panel = Math.floor(i / 4) % PANELS;
      const fth = (i % 4) / 4;
      const dmg = damagedCells.get(panel * 100 + bay) || 0;
      const bulge = Math.pow(Math.sin(Math.PI * fth), 0.9) * (0.35 + 0.65 * Math.sin(Math.PI * fx));
      const sag = (0.011 + dmg * 0.022) * bulge;
      const r = rb * (1 - sag);
      pos.push(x, r * Math.cos(theta), r * Math.sin(theta));
      uv.push(t, i / NA);
      flutter.push(dmg > 0.5 ? bulge * dmg : 0);
    }
  }
  const row = NA + 1;
  for (let j = 0; j < NJ; j++) {
    for (let i = 0; i < NA; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aFlutter', new THREE.Float32BufferAttribute(flutter, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function addFlutter(mat, amp = 0.28) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = env.uTime;
    sh.vertexShader = 'attribute float aFlutter;\nuniform float uTime;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       transformed += normal * aFlutter * (sin(uTime*7.0 + position.x*0.45 + position.y*0.2)*${amp.toFixed(2)} + sin(uTime*19.0 + position.z*0.8)*0.07);`
    );
  };
}

function finShapes() {
  const fixed = new THREE.Shape();
  fixed.moveTo(-104, radiusAtX(-104) - 1.2);
  fixed.lineTo(-121, 30.5);
  fixed.lineTo(-146, 31.5);
  fixed.lineTo(-146, radiusAtX(-146) - 1);
  for (let x = -146; x <= -104; x += 3) fixed.lineTo(x, radiusAtX(x) - 1.2);
  const rudder = new THREE.Shape();
  rudder.moveTo(0, 3.6);
  rudder.lineTo(0, 31.5);
  rudder.lineTo(-11, 31.2);
  rudder.quadraticCurveTo(-17, 30.5, -17, 25);
  rudder.lineTo(-17, 7);
  rudder.quadraticCurveTo(-16, 3, -11, 2.5);
  rudder.lineTo(0, 3.6);
  return { fixed, rudder };
}

function buildEngineCar(mats, rnd) {
  const car = new THREE.Group(); // built along +Z (bow), rotated onto +X by the caller
  const rings = [];
  const prof = [
    [8.3, 1.55, 1.6, 0.1], [7.7, 2.2, 2.3, 0.05], [5.5, 2.55, 2.65, 0], [0, 2.55, 2.7, 0],
    [-3.5, 2.25, 2.4, 0.05], [-6, 1.5, 1.6, 0.2], [-7.6, 0.75, 0.85, 0.25], [-8.4, 0.35, 0.35, 0.25],
  ];
  for (const [z, w, h, cy] of prof) rings.push(superRing(0, cy, z, w, h, 28, 2.3));
  const body = new THREE.Mesh(loftRings(rings, { capEnd: true, vCoords: prof.map((p) => (8.3 - p[0]) / 16.7) }), mats.carBody);
  body.userData.static = true;
  car.add(body);
  // radiator block behind louvre shutters
  const radiator = new THREE.Mesh(new THREE.CircleGeometry(1.5, 24), mats.radiator.clone());
  radiator.position.set(0, 0.1, 8.32);
  car.add(radiator);
  const louvres = [];
  for (let k = 0; k < 6; k++) {
    const y = -1.25 + k * 0.5 + 0.1;
    const w = 2 * Math.sqrt(Math.max(0.1, 1.5 * 1.5 - (y - 0.1) * (y - 0.1)));
    const pivot = new THREE.Group();
    pivot.position.set(0, y, 8.42);
    const slat = new THREE.Mesh(new THREE.BoxGeometry(w, 0.52, 0.06), mats.carMetal);
    pivot.add(slat);
    car.add(pivot);
    louvres.push(pivot);
  }
  // exhaust stacks and portholes
  for (const s of [-1, 1]) {
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 2.6, 8), mats.dark);
    ex.position.set(s * 1.9, 1.7, 1.5);
    ex.rotation.x = -0.9;
    ex.userData.static = true;
    car.add(ex);
    for (let k = 0; k < 3; k++) {
      const pw = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12), mats.porthole);
      pw.position.set(s * 2.58, 0.5, 2.6 - k * 1.6);
      pw.rotation.y = s * Math.PI / 2;
      pw.userData.static = true;
      car.add(pw);
    }
  }
  // gangway hatch on top, catwalk rail
  const hatch = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 2.4), mats.dark);
  hatch.position.set(0, 2.62, 1);
  hatch.userData.static = true;
  car.add(hatch);
  // four-blade pusher propeller
  const prop = new THREE.Group();
  prop.position.set(0, 0.25, -8.9);
  const hub = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 10), mats.carMetal);
  hub.scale.z = 1.6;
  prop.add(hub);
  const bladeGeo = propBladeGeometry(4.3, 0.75, 0.42);
  for (let k = 0; k < 4; k++) {
    const b = new THREE.Mesh(bladeGeo, mats.prop);
    b.rotation.z = (k / 4) * Math.PI * 2 + 0.3;
    b.userData.static = true;
    prop.add(b);
  }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(4.3, 32), mats.propDisc);
  disc.position.z = -0.05;
  prop.add(disc);
  car.add(prop);
  mergeStatic(prop, (o) => o.userData.static);
  mergeStatic(car, (o) => o.userData.static && o.parent === car);
  return { car, prop, disc, radiator, louvres, body };
}

/** Twisted, tapered propeller blade along +Y; cross-section in the XZ plane. */
export function propBladeGeometry(radius, chord, root = 0.3) {
  const rings = [];
  const n = 12;
  for (let s = 0; s <= n; s++) {
    const f = s / n;
    const r = root + (radius - root) * f;
    const c = chord * (0.55 + 0.6 * Math.sin(Math.PI * (0.15 + f * 0.75))) * (f > 0.9 ? Math.sqrt(Math.max(0.05, (1 - f) * 10)) : 1);
    const th = c * (0.22 - f * 0.12);
    const pitch = Math.atan2(radius * 0.55, r * 3.2);
    const ring = [];
    const m = 10;
    for (let i = 0; i < m; i++) {
      const a = (i / m) * Math.PI * 2;
      const x0 = Math.cos(a) * c * 0.5, z0 = Math.sin(a) * th * 0.5;
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      ring.push(new THREE.Vector3(x0 * cp - z0 * sp, r, x0 * sp + z0 * cp));
    }
    rings.push(ring);
  }
  return loftRings(rings, { capEnd: true });
}

function buildGunNest(mats, ventral) {
  const root = new THREE.Group();
  if (ventral) {
    const pod = new THREE.Mesh(new THREE.SphereGeometry(1.9, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), mats.carBody);
    pod.position.y = -0.2;
    root.add(pod);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.09, 6, 24), mats.dark);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.95;
    root.add(ring);
  } else {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.5, 0.7, 20), mats.carBody);
    root.add(base);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.07, 6, 28), mats.dark);
    rail.rotation.x = Math.PI / 2;
    rail.position.y = 1.2;
    root.add(rail);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 4), mats.dark);
      p.position.set(Math.cos(a) * 2.2, 0.8, Math.sin(a) * 2.2);
      p.userData.static = true;
      root.add(p);
    }
  }
  const yaw = new THREE.Group();
  yaw.position.y = ventral ? 0.9 : 0.6;
  root.add(yaw);
  const gunner = new THREE.Mesh(new THREE.CapsuleGeometry(0.38, 0.7, 4, 8), mats.gunner);
  gunner.position.set(0, 0.75, -0.9);
  yaw.add(gunner);
  const pitch = new THREE.Group();
  pitch.position.y = 1.1;
  yaw.add(pitch);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 1.4), mats.dark);
  pitch.add(body);
  for (const s of [-0.22, 0.22]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.2, 8), mats.dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(s, 0.05, 1.6);
    pitch.add(barrel);
  }
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.05, 2.8);
  pitch.add(muzzle);
  mergeStatic(root, (o) => o.userData.static);
  if (ventral) root.rotation.x = Math.PI; // hangs beneath the hull
  return { root, yaw, pitch, muzzle };
}

function beamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uIntensity: { value: 1 }, uLen: { value: 820 } },
    vertexShader: /* glsl */ `
      uniform float uLen;
      varying float vAlong; varying float vEdge; varying float vDist;
      void main(){
        vAlong = position.z / uLen;
        vec3 n = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vEdge = abs(dot(n, normalize(-mv.xyz)));
        vDist = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      varying float vAlong; varying float vEdge; varying float vDist;
      void main(){
        float a = pow(1.0 - clamp(vAlong,0.0,1.0), 1.7) * pow(vEdge, 1.4) * 0.22 * uIntensity;
        a *= smoothstep(2.0, 40.0, vDist);
        gl_FragColor = vec4(vec3(1.0,0.96,0.85)*a, a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export class Zeppelin {
  constructor({ seed = 13, quality = 'high' } = {}) {
    const rnd = mulberry32(seed);
    this.rnd = rnd;
    this.group = new THREE.Group();
    this.group.name = 'Leviathan';
    this.body = new THREE.Group(); // receives storm sway / pitch
    this.group.add(this.body);

    const frames = [];
    for (let x = -L / 2; x <= L / 2 + 0.01; x += FRAME_SPACING) frames.push(x);
    const engineDefs = [];
    SECTION_DEFS.forEach((s, si) => {
      for (const side of [-1, 1]) {
        engineDefs.push({ section: si, side, x: xOf(s.t), theta: Math.PI - side * ENGINE_THETA });
      }
    });
    const tex = paintHull({ L, frames, panels: PANELS, engines: engineDefs, seed });
    const damaged = new Map();
    for (let i = 0; i < 40; i++) {
      const p = Math.floor(rnd() * PANELS), b = 2 + Math.floor(rnd() * 17);
      damaged.set(p * 100 + b, 0.3 + rnd() * 0.4);
    }
    for (const tr of tex.tears) {
      const p = Math.floor(tr.v * PANELS), b = Math.floor((tr.u * L) / FRAME_SPACING);
      damaged.set(p * 100 + b, 1);
    }

    const mats = {
      hull: new THREE.MeshStandardMaterial({
        map: tex.map, roughnessMap: tex.roughnessMap, emissiveMap: tex.emissiveMap,
        emissive: new THREE.Color('#ffb070'), emissiveIntensity: 1.6,
        metalness: 0.5, roughness: 0.58, envMapIntensity: 1.5,
      }),
      fin: new THREE.MeshStandardMaterial({ color: '#a5a9ab', metalness: 0.5, roughness: 0.6 }),
      rudder: new THREE.MeshStandardMaterial({ color: '#6a1e1b', metalness: 0.3, roughness: 0.6 }),
      dark: new THREE.MeshStandardMaterial({ color: '#2a2b2d', metalness: 0.6, roughness: 0.5 }),
      carMetal: new THREE.MeshStandardMaterial({ color: '#5c6064', metalness: 0.75, roughness: 0.4 }),
      prop: new THREE.MeshStandardMaterial({ color: '#5a3a22', metalness: 0.1, roughness: 0.55 }),
      propDisc: new THREE.MeshBasicMaterial({ color: '#2a2622', transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
      porthole: new THREE.MeshStandardMaterial({ color: '#111', emissive: '#ffbb66', emissiveIntensity: 1.2 }),
      gunner: new THREE.MeshStandardMaterial({ color: '#3b3228', roughness: 0.9 }),
      radiator: new THREE.MeshStandardMaterial({ color: '#1b1a19', emissive: '#ff5a10', emissiveIntensity: 0, metalness: 0.4, roughness: 0.6 }),
    };
    const carTex = paintPanelTexture({ base: '#8d9193', seed: seed + 9 });
    carTex.map.repeat.set(2, 2);
    mats.carBody = new THREE.MeshStandardMaterial({ map: carTex.map, metalness: 0.65, roughness: 0.45 });
    addFlutter(mats.hull);
    this.mats = mats;

    // --- hull
    const hull = new THREE.Mesh(buildHullGeometry(rnd, damaged), mats.hull);
    hull.name = 'hull';
    this.body.add(hull);
    this.hull = hull;

    // mooring cone and bow battens
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.6, 16), mats.dark);
    cone.rotation.z = -Math.PI / 2;
    cone.position.x = L / 2 + 0.6;
    this.body.add(cone);

    // ridge catwalk rail along the crest
    const crestPts = [];
    for (let x = -120; x <= 140; x += 5) crestPts.push(new THREE.Vector3(x, radiusAtX(x) + 0.35, 0));
    const crest = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(crestPts), 80, 0.18, 5), mats.dark);
    this.body.add(crest);

    // --- tail fins
    const { fixed, rudder } = finShapes();
    const ext = { depth: 1.0, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.35, bevelSegments: 2, curveSegments: 8 };
    const finGeo = new THREE.ExtrudeGeometry(fixed, ext).translate(0, 0, -0.5);
    const rudGeo = new THREE.ExtrudeGeometry(rudder, { ...ext, depth: 0.7 }).translate(0, 0, -0.35);
    this.controlSurfaces = [];
    for (let k = 0; k < 4; k++) {
      const holder = new THREE.Group();
      holder.rotation.x = (k / 4) * Math.PI * 2;
      const fin = new THREE.Mesh(finGeo, mats.fin);
      holder.add(fin);
      const hinge = new THREE.Group();
      hinge.position.x = -146;
      hinge.add(new THREE.Mesh(rudGeo, mats.rudder));
      holder.add(hinge);
      this.controlSurfaces.push({ hinge, phase: k * 1.3 });
      this.body.add(holder);
    }

    // --- control car
    const gTex = paintPanelTexture({
      base: '#8a8e90', seed: seed + 4,
      windows: [
        ...Array.from({ length: 9 }, (_, i) => [0.05 + i * 0.04, 0.27, 0.03, 0.06]),
        ...Array.from({ length: 9 }, (_, i) => [0.05 + i * 0.04, 0.67, 0.03, 0.06]),
        [0.0, 0.3, 0.06, 0.4, '#ffd7a0'],
      ],
    });
    const gProf = [[11.6, 0.2, 0.3, 0.4], [11, 1.1, 1.2, 0.3], [9.5, 2.2, 2.0, 0.1], [6, 2.6, 2.3, 0], [-2, 2.6, 2.2, 0], [-8, 2.0, 1.8, 0.2], [-11, 0.4, 0.6, 0.8]];
    const gRings = gProf.map(([z, w, h, cy]) => superRing(0, cy, z, w, h, 28, 2.4));
    const gondolaMat = new THREE.MeshStandardMaterial({ map: gTex.map, emissiveMap: gTex.emissiveMap, emissive: '#ffffff', emissiveIntensity: 1.4, metalness: 0.6, roughness: 0.45 });
    gTex.map.repeat.set(1, 1);
    const gondola = new THREE.Mesh(loftRings(gRings, { capStart: true, capEnd: true, vCoords: gProf.map((p) => (11.6 - p[0]) / 22.6) }), gondolaMat);
    const gx = xOf(0.83);
    gondola.rotation.y = Math.PI / 2;
    gondola.position.set(gx, -radiusAtX(gx) - 1.2, 0);
    this.body.add(gondola);
    this.gondola = gondola;

    // --- engine cars
    this.sections = SECTION_DEFS.map((d, i) => ({ ...d, index: i, engines: [], turrets: [], state: 'armoured' }));
    this.engines = [];
    for (const def of engineDefs) {
      const built = buildEngineCar(mats, rnd);
      const mount = new THREE.Group();
      const radial = dirAt(def.theta);
      const center = radial.clone().multiplyScalar(radiusAtX(def.x) + 9).setX(def.x);
      mount.position.copy(center);
      built.car.rotation.y = Math.PI / 2;
      built.car.scale.setScalar(1.3);
      mount.add(built.car);
      this.body.add(mount);
      // struts back to the hull (in airship space)
      for (const dx of [-4, 3.5]) {
        const a = new THREE.Vector3(def.x + dx, center.y + 2.0, center.z * 0.93);
        const b = surfacePoint(def.x + dx * 1.4, def.theta - def.side * 0.2, 0.6);
        this.body.add(strut(a, b, 0.22, mats.dark));
        const b2 = surfacePoint(def.x + dx * 1.1, def.theta + def.side * 0.12, 0.6);
        this.body.add(strut(new THREE.Vector3(def.x + dx, center.y + 1.6, center.z * 0.97), b2, 0.16, mats.dark));
      }
      const gang = strut(new THREE.Vector3(def.x + 1, center.y + 2.4, center.z * 0.95), surfacePoint(def.x + 1, def.theta - def.side * 0.05, 0.5), 0.5, mats.carMetal, 4);
      this.body.add(gang);
      const engine = {
        id: this.engines.length,
        section: def.section,
        side: def.side < 0 ? 'PORT' : 'STARBOARD',
        mount, ...built,
        localCenter: center.clone(),
        worldPos: new THREE.Vector3(),
        hp: 100, maxHp: 100,
        state: 'armoured',
        propSpeed: 9 + rnd(),
        propAngle: rnd() * 6,
        louvreOpen: 0,
        fireAcc: 0, smokeAcc: 0,
        hitFlash: 0,
        tilt: 0,
        radius: 8,
      };
      built.car.traverse((o) => { if (o.isMesh) o.userData.engine = engine; });
      this.engines.push(engine);
      this.sections[def.section].engines.push(engine);
    }

    mergeStatic(this.body, (o) => o.userData.static && o.parent === this.body);

    // --- gun nests
    this.turrets = [];
    const nestDefs = [
      { t: 0.27, ventral: false }, { t: 0.36, ventral: true },
      { t: 0.49, ventral: false }, { t: 0.55, ventral: true },
      { t: 0.68, ventral: false }, { t: 0.74, ventral: true },
      { t: 0.92, ventral: false },
    ];
    for (const nd of nestDefs) {
      const nest = buildGunNest(mats, nd.ventral);
      const x = xOf(nd.t);
      const r = radiusAtX(x);
      nest.root.position.set(x, nd.ventral ? -(r + 0.3) : r - 0.15, 0);
      this.body.add(nest.root);
      let section = 0, best = 9;
      SECTION_DEFS.forEach((s, i) => { if (Math.abs(s.t - nd.t) < best) { best = Math.abs(s.t - nd.t); section = i; } });
      const tur = { ...nest, ventral: nd.ventral, section, hp: 45, maxHp: 45, alive: true, cooldown: 1 + rnd() * 2, burst: 0, worldPos: new THREE.Vector3(), radius: 3.2, aimYaw: 0, aimPitch: 0 };
      this.turrets.push(tur);
      this.sections[section].turrets.push(tur);
    }

    // --- searchlights
    this.searchlights = [];
    const slDefs = [{ t: 0.9, phase: 0 }, { t: 0.2, phase: 2.2 }];
    for (const sd of slDefs) {
      const x = xOf(sd.t);
      const base = new THREE.Group();
      base.position.set(x, -radiusAtX(x) - 0.4, 0);
      const pivot = new THREE.Group();
      base.add(pivot);
      const housing = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.9, 1.8, 16), mats.dark);
      housing.rotation.x = Math.PI / 2;
      pivot.add(housing);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(1.0, 20), new THREE.MeshBasicMaterial({ color: '#fff4d8' }));
      lens.position.z = 0.92;
      pivot.add(lens);
      const len = 820;
      const beamGeo = new THREE.ConeGeometry(68, len, 32, 1, true).translate(0, -len / 2, 0).rotateX(-Math.PI / 2);
      const beam = new THREE.Mesh(beamGeo, beamMaterial());
      beam.renderOrder = 7;
      pivot.add(beam);
      const spot = new THREE.SpotLight('#fff1d6', 0, 900, Math.atan(68 / len) * 1.1, 0.5, 0);
      spot.position.set(0, 0, 1);
      const target = new THREE.Object3D();
      target.position.set(0, 0, 100);
      pivot.add(spot, target);
      spot.target = target;
      this.body.add(base);
      this.searchlights.push({ base, pivot, beam, spot, phase: sd.phase, lock: 0, yaw: 0, pitch: -0.6, halfAngle: Math.atan(68 / len) });
    }

    // --- navigation lights
    const glow = radialTexture(64, [[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]);
    this.blinkers = [];
    const navDefs = [
      { p: surfacePoint(40, Math.PI / 2 + 0.25, -0.3), c: '#36ff6a', s: 7 },
      { p: surfacePoint(40, -Math.PI / 2 - 0.25, -0.3), c: '#ff3030', s: 7 },
      { p: new THREE.Vector3(-163, 0, 0), c: '#ffffff', s: 7 },
      { p: surfacePoint(120, 0, -0.5), c: '#ff2020', s: 10, blink: 0 },
      { p: surfacePoint(-100, 0, -0.5), c: '#ff2020', s: 10, blink: 0.6 },
    ];
    for (const nd of navDefs) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: nd.c, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      sp.position.copy(nd.p);
      sp.scale.setScalar(nd.s);
      this.body.add(sp);
      if (nd.blink !== undefined) this.blinkers.push({ sp, phase: nd.blink });
    }

    // fabric streamers flapping from the tears
    this.streamers = [];
    const streamerMat = new THREE.MeshStandardMaterial({ color: '#9a9c9a', roughness: 0.8, side: THREE.DoubleSide, metalness: 0.2 });
    for (const tr of tex.tears.slice(0, 7)) {
      const geo = new THREE.PlaneGeometry(9, 2.2, 12, 1).translate(-4.5, 0, 0);
      const base = geo.attributes.position.array.slice();
      const m = new THREE.Mesh(geo, streamerMat);
      const theta = tr.v * Math.PI * 2;
      const x = xOf(tr.u);
      m.position.copy(surfacePoint(x, theta, -0.2));
      m.rotation.x = theta;
      this.body.add(m);
      this.streamers.push({ m, base, phase: rnd() * 6 });
    }

    // collision-relevant cached state
    this._inv = new THREE.Matrix4();
    this._tmp = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.speed = 24;
    this.targetSpeed = 24;
    this.pathAngle = 0;
    this.pathRadius = 1700;
    this.altitude = 720;
    this.crippled = 0; // 0..1 blend into the finale drift
    this.spotted = 0;
    this.time = 0;
    this.setPathAngle(0);
  }

  setPathAngle(a) {
    this.pathAngle = a;
    this.group.position.set(Math.cos(a) * this.pathRadius, this.altitude, Math.sin(a) * this.pathRadius);
    this.group.rotation.set(0, Math.atan2(-Math.cos(a), -Math.sin(a)), 0);
    this.group.updateMatrixWorld(true);
  }

  forward(out = new THREE.Vector3()) {
    return out.set(1, 0, 0).applyQuaternion(this.group.quaternion);
  }

  /** World -> airship-local (including sway), for hull tests. */
  toLocal(v, out = new THREE.Vector3()) {
    return out.copy(v).applyMatrix4(this._inv);
  }

  insideHull(local, margin = 0) {
    const t = tOf(local.x);
    if (t < -0.02 || t > 1.01) return false;
    const r = Math.hypot(local.y, local.z);
    if (r < hullRadius(t) + margin) return true;
    // cruciform fins
    if (local.x < -100 && local.x > -165) {
      const span = 32 + margin;
      if ((Math.abs(local.z) < 1.5 + margin && Math.abs(local.y) < span) || (Math.abs(local.y) < 1.5 + margin && Math.abs(local.z) < span)) return true;
    }
    return false;
  }

  /** Returns true if the straight segment between two world points is blocked by the hull. */
  segmentBlocked(a, b, steps = 14) {
    const la = this.toLocal(a, new THREE.Vector3());
    const lb = this.toLocal(b, new THREE.Vector3());
    for (let i = 1; i < steps; i++) {
      this._tmp.lerpVectors(la, lb, i / steps);
      if (this.insideHull(this._tmp, -1.5)) return true;
    }
    return false;
  }

  setSectionState(index, state) {
    const s = this.sections[index];
    s.state = state;
    for (const e of s.engines) if (e.state !== 'disabled') e.state = state === 'exposed' ? 'exposed' : 'armoured';
  }

  update(dt, ctx) {
    this.time += dt;
    const t = this.time;
    this.speed = damp(this.speed, this.targetSpeed, 0.4, dt);

    // follow the patrol circle, with a crippled drift for the finale
    if (this.crippled < 1) this.pathAngle += (this.speed / this.pathRadius) * dt;
    const prev = this.group.position.clone();
    this.group.position.set(Math.cos(this.pathAngle) * this.pathRadius, this.altitude, Math.sin(this.pathAngle) * this.pathRadius);
    const yaw = Math.atan2(-Math.cos(this.pathAngle), -Math.sin(this.pathAngle));
    this.group.rotation.y = yaw + this.crippled * 0.35;
    if (this.crippled > 0) this.altitude -= dt * 3.2 * this.crippled;
    // storm sway: slow pitch and roll on the body
    const sway = 1 + this.crippled * 1.5;
    this.body.rotation.z = (Math.sin(t * 0.21) * 0.018 + Math.sin(t * 0.53 + 1) * 0.008) * sway + this.crippled * 0.09;
    this.body.rotation.x = (Math.sin(t * 0.17 + 2) * 0.02 + Math.sin(t * 0.61) * 0.006) * sway;
    this.body.position.y = Math.sin(t * 0.3) * 2.5;
    this.group.updateMatrixWorld(true);
    this.velocity.subVectors(this.group.position, prev).divideScalar(Math.max(dt, 1e-4));
    this._inv.copy(this.body.matrixWorld).invert();

    for (const cs of this.controlSurfaces) cs.hinge.rotation.y = Math.sin(t * 0.7 + cs.phase) * 0.12 * sway;
    for (const b of this.blinkers) b.sp.material.opacity = (t + b.phase) % 1.4 < 0.18 ? 1 : 0.08;
    for (const s of this.streamers) {
      const p = s.m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const bx = s.base[i * 3], by = s.base[i * 3 + 1];
        const f = -bx / 9;
        p.array[i * 3 + 2] = Math.sin(t * 11 + f * 5 + s.phase) * f * 1.4 + f * 0.6;
        p.array[i * 3 + 1] = by + Math.sin(t * 7 + f * 3) * f * 0.5;
      }
      p.needsUpdate = true;
      s.m.geometry.computeVertexNormals();
    }

    // engines
    for (const e of this.engines) {
      e.mount.getWorldPosition(e.worldPos);
      const target = e.state === 'disabled' ? 0.4 : 9.5;
      e.propSpeed = damp(e.propSpeed, target, e.state === 'disabled' ? 0.5 : 2, dt);
      e.propAngle += e.propSpeed * dt;
      e.prop.rotation.z = e.propAngle;
      e.disc.material.opacity = clamp((e.propSpeed - 3) / 6, 0, 1) * 0.16;
      const open = e.state === 'exposed' ? 1 : 0;
      e.louvreOpen = damp(e.louvreOpen, open, 2.5, dt);
      for (const l of e.louvres) l.rotation.x = e.louvreOpen * 1.35;
      const hot = e.state === 'exposed' ? 2.2 + Math.sin(t * 6 + e.id) * 0.8 : e.state === 'disabled' ? 0.4 + Math.random() * 0.4 : 0;
      e.radiator.material.emissiveIntensity = damp(e.radiator.material.emissiveIntensity, hot * Math.max(e.louvreOpen, e.state === 'disabled' ? 1 : 0), 6, dt) + e.hitFlash * 3;
      e.hitFlash = Math.max(0, e.hitFlash - dt * 6);
      if (e.state === 'disabled') {
        e.tilt = damp(e.tilt, 0.12, 0.8, dt);
        e.mount.rotation.x = e.tilt * (e.side === 'PORT' ? -1 : 1);
      }
      if (ctx?.fx) this._engineFx(e, dt, ctx.fx);
    }

    // searchlights sweep and lock on the intruder
    this.spotted = 0;
    for (const sl of this.searchlights) this._updateSearchlight(sl, dt, ctx?.playerPos);
  }

  _engineFx(e, dt, fx) {
    const ratio = e.hp / e.maxHp;
    const aft = this._tmp.set(-9, 0.5, 0);
    const exhaust = e.mount.localToWorld(aft.clone());
    const wind = this.velocity;
    if (e.state === 'disabled') {
      // burning engine car: flame tongues plus a long, heavy plume dragged aft by the slipstream
      e.fireAcc += dt * 34;
      e.smokeAcc += dt * 16;
      while (e.fireAcc > 1) {
        e.fireAcc -= 1;
        const p = e.mount.localToWorld(new THREE.Vector3((Math.random() - 0.5) * 12, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 3));
        fx.fire.emit({ pos: p, vel: new THREE.Vector3(wind.x * 0.75, 5 + Math.random() * 6, wind.z * 0.75), life: 0.5 + Math.random() * 0.5, size: 3.5, size1: 7, color: [1, 0.72, 0.3, 0.95], color1: [0.9, 0.16, 0.02, 0.0], drag: 1.2 });
      }
      while (e.smokeAcc > 1) {
        e.smokeAcc -= 1;
        const p = e.mount.localToWorld(new THREE.Vector3(-4 + (Math.random() - 0.5) * 6, 2, 0));
        fx.smoke.emit({ pos: p, vel: new THREE.Vector3(wind.x * 0.85, 6, wind.z * 0.85), life: 9 + Math.random() * 4, size: 7, size1: 48, color: [0.07, 0.065, 0.06, 0.95], color1: [0.22, 0.22, 0.23, 0.25], drag: 0.25, buoyancy: 1.2, rotSpeed: 0.25 });
      }
      return;
    }
    if (ratio < 0.7) {
      e.smokeAcc += dt * (ratio < 0.35 ? 22 : 8);
      while (e.smokeAcc > 1) {
        e.smokeAcc -= 1;
        const dark = ratio < 0.35 ? 0.12 : 0.4;
        fx.smoke.emit({ pos: exhaust, vel: new THREE.Vector3(0, 4, 0), life: 4, size: 3, size1: 18, color: [dark, dark, dark, 0.6], color1: [0.3, 0.3, 0.32, 0], drag: 0.7, buoyancy: 1.5, rotSpeed: 0.4 });
        if (ratio < 0.35 && Math.random() < 0.25) fx.fire.emit({ pos: exhaust, vel: new THREE.Vector3((Math.random() - 0.5) * 20, Math.random() * 15, (Math.random() - 0.5) * 20), life: 0.4, size: 0.6, color: [1, 0.8, 0.4, 1], color1: [1, 0.3, 0.05, 0], drag: 0.5 });
      }
    }
  }

  _updateSearchlight(sl, dt, playerPos) {
    const t = this.time;
    let tyaw = Math.sin(t * 0.23 + sl.phase) * 1.4;
    let tpitch = -0.35 - (Math.sin(t * 0.31 + sl.phase * 2) * 0.5 + 0.5) * 0.9;
    sl.base.updateMatrixWorld();
    if (playerPos) {
      const local = sl.base.worldToLocal(playerPos.clone());
      const dist = local.length();
      const pyaw = Math.atan2(local.x, local.z);
      const ppitch = Math.atan2(local.y, Math.hypot(local.x, local.z));
      const fwd = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(-sl.pitch, sl.yaw, 0, 'YXZ'));
      const ang = fwd.angleTo(local.clone().normalize());
      const blocked = ppitch > 0.05;
      if (!blocked && dist < 820 && ang < sl.halfAngle * 1.25) sl.lock = 3.5;
      if (sl.lock > 0 && !blocked && dist < 1000) {
        sl.lock -= dt;
        tyaw = pyaw;
        tpitch = ppitch;
        this.spotted = Math.max(this.spotted, 1);
      } else sl.lock = Math.max(0, sl.lock - dt);
    }
    const rate = sl.lock > 0 ? 1.3 : 0.4;
    const dy = Math.atan2(Math.sin(tyaw - sl.yaw), Math.cos(tyaw - sl.yaw));
    sl.yaw += clamp(dy, -rate * dt, rate * dt);
    sl.pitch += clamp(tpitch - sl.pitch, -rate * dt, rate * dt);
    sl.pitch = clamp(sl.pitch, -1.5, 0.02);
    // Euler X rotates +Z towards -Y for positive angles, so elevation maps to -x
    sl.pivot.rotation.set(-sl.pitch, sl.yaw, 0, 'YXZ');
    sl.spot.intensity = sl.lock > 0 ? 9 : 4;
    sl.beam.material.uniforms.uIntensity.value = 1 + env.uFlash.value * -0.5 + (sl.lock > 0 ? 0.4 : 0);
  }

}
