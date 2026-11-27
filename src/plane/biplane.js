import * as THREE from 'three';
import { loftRings, superRing, makeCanvas, mulberry32, createNoise2D, mergeStatic } from '../core/utils.js';
import { propBladeGeometry } from '../zeppelin/zeppelin.js';

/*
 * "Thunderhead-7": a generic single-seat rotary-engined biplane fighter of the late 1910s
 * type (twin synchronised guns, staggered wings, wire-braced two-bay structure).
 * Local frame: +Z forward, +Y up, +X = port (left) wing. Units: metres. Span ~8.6 m.
 */

function fabricTexture({ top, bottom, ribs = 0, seed = 1, emblem = false, text = null, w = 1024, h = 512, horizontal = false }) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const rnd = mulberry32(seed);
  const { fbm } = createNoise2D(seed);
  // top half (v 0.5..1 around the section) and bottom half; layout depends on caller
  g.fillStyle = bottom;
  g.fillRect(0, 0, w, h);
  // wing: top surface is v 0..0.5. fuselage: top is centred on v 0.5, belly at 0/1
  g.fillStyle = top;
  if (horizontal) g.fillRect(0, 0, w, h * 0.5);
  else g.fillRect(0, h * 0.14, w, h * 0.72);
  const img = g.getImageData(0, 0, w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const n = (fbm(x / 60, y / 40, 3) - 0.5) * 34 + (rnd() - 0.5) * 6;
      const i = (y * w + x) * 4;
      img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n * 0.8;
    }
  }
  g.putImageData(img, 0, 0);
  if (ribs) {
    for (let k = 0; k <= ribs; k++) {
      const x = (k / ribs) * w;
      g.fillStyle = 'rgba(255,255,230,0.10)';
      g.fillRect(x - 3, 0, 6, h);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(x + 3, 0, 2, h);
    }
  }
  // oil and exhaust staining
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(25,20,12,${0.03 + rnd() * 0.05})`;
    g.beginPath();
    g.ellipse(rnd() * w, rnd() * h, 10 + rnd() * 50, 4 + rnd() * 16, 0, 0, Math.PI * 2);
    g.fill();
  }
  const roundel = (x, y, r, flip) => {
    g.save();
    g.translate(x, y);
    if (flip) g.scale(1, -1);
    g.fillStyle = '#1b2a4a'; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e8e2cc'; g.beginPath(); g.arc(0, 0, r * 0.72, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#c9a227';
    g.beginPath();
    g.moveTo(r * 0.12, -r * 0.62); g.lineTo(-r * 0.28, r * 0.08); g.lineTo(-r * 0.02, r * 0.08);
    g.lineTo(-r * 0.14, r * 0.62); g.lineTo(r * 0.3, -r * 0.1); g.lineTo(r * 0.04, -r * 0.1);
    g.closePath(); g.fill();
    g.restore();
  };
  if (emblem) {
    for (const ex of [0.16, 0.84]) {
      roundel(ex * w, h * 0.25, h * 0.14, false);
      roundel(ex * w, h * 0.75, h * 0.11, true);
    }
  }
  if (text) text(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Wing loft: span along X, airfoil in YZ, leading edge at +Z. uv.x = span, uv.y = around (top = 0..0.5). */
function wingGeometry(span, chord, { dihedral = 0, thickness = 0.085, tipRound = 0.55, washout = 0.03 } = {}) {
  const rings = [];
  const vCoords = [];
  const ns = 32;
  const na = 22;
  for (let s = 0; s <= ns; s++) {
    const f = s / ns;
    const x = (f - 0.5) * span;
    const ax = Math.abs(x);
    const edge = span / 2 - tipRound;
    let c = chord;
    let zOff = 0;
    if (ax > edge) {
      const k = Math.min(1, (ax - edge) / tipRound);
      const shrink = Math.sqrt(Math.max(0.015, 1 - k * k));
      c = chord * shrink;
      zOff = -(chord - c) * 0.35;
    }
    const y = ax * Math.tan(dihedral);
    const twist = (ax / (span / 2)) * washout;
    const ring = [];
    for (let i = 0; i < na; i++) {
      // walk trailing edge -> top -> leading edge -> bottom -> trailing edge
      const a = (i / na) * Math.PI * 2;
      const xi = 0.5 + 0.5 * Math.cos(a); // 1 at TE (a=0), 0 at LE (a=pi)
      const upper = Math.sin(a) >= 0;
      const tShape = 5 * thickness * (0.2969 * Math.sqrt(xi) - 0.126 * xi - 0.3516 * xi * xi + 0.2843 * xi ** 3 - 0.1036 * xi ** 4);
      const camber = 0.04 * Math.sin(Math.PI * xi) * 0.9;
      const yy = (upper ? camber + tShape : camber - tShape * 0.55) * c;
      let zz = (0.5 - xi) * c + zOff;
      const cy = Math.cos(twist), sy = Math.sin(twist);
      const ry = yy * cy + zz * sy, rz = -yy * sy + zz * cy;
      ring.push(new THREE.Vector3(x, y + ry, rz));
    }
    rings.push(ring);
    vCoords.push(f);
  }
  return loftRings(rings, { capStart: true, capEnd: true, vCoords, flip: true });
}

function strut(a, b, r, mat) {
  const d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 6), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

function flatSurface(points, thickness, mat) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.length === 4) shape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else shape.lineTo(p[0], p[1]);
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 1, curveSegments: 10 });
  g.translate(0, 0, -thickness / 2);
  return new THREE.Mesh(g, mat);
}

export function createBiplane() {
  const root = new THREE.Group();
  root.name = 'Thunderhead-7';
  const visual = new THREE.Group(); // gets small vibration offsets
  root.add(visual);

  const wingTex = fabricTexture({ top: '#5b6136', bottom: '#b7ab86', ribs: 28, seed: 4, emblem: true, horizontal: true });
  const fuseTex = fabricTexture({
    top: '#4b5230', bottom: '#a99d78', seed: 8, w: 1024, h: 512,
    text: (g, w, h) => {
      // around: 0 bottom, .25 port side, .5 top, .75 starboard side. along: 0 nose -> 1 tail
      const mark = (y, flipV, flipH) => {
        g.save();
        g.translate(w * 0.55, y);
        g.scale(flipH ? -1 : 1, flipV ? -1 : 1);
        g.fillStyle = '#e8e2cc';
        g.font = 'bold 64px Georgia, serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('T H - 7', 0, 0);
        g.restore();
        g.save();
        g.translate(w * 0.8, y);
        g.fillStyle = '#1b2a4a'; g.beginPath(); g.arc(0, 0, 44, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#e8e2cc'; g.beginPath(); g.arc(0, 0, 32, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#c9a227'; g.beginPath(); g.arc(0, 0, 12, 0, Math.PI * 2); g.fill();
        g.restore();
      };
      mark(h * 0.25, true, false);
      mark(h * 0.75, false, true);
      // cowl-to-cockpit aluminium panel band
      g.fillStyle = 'rgba(160,165,168,0.9)';
      g.fillRect(0, 0, w * 0.1, h);
      g.fillStyle = 'rgba(0,0,0,0.3)';
      for (let k = 0; k < 6; k++) g.fillRect(0, (k / 6) * h, w * 0.1, 2);
      // tail band
      g.fillStyle = '#e8e2cc';
      g.fillRect(w * 0.9, 0, w * 0.03, h);
      g.fillStyle = '#8c1d18';
      g.fillRect(w * 0.93, 0, w * 0.03, h);
    },
  });
  fuseTex.flipY = false;
  wingTex.flipY = false;

  const M = {
    wing: new THREE.MeshStandardMaterial({ map: wingTex, roughness: 0.78, metalness: 0.02 }),
    fuse: new THREE.MeshStandardMaterial({ map: fuseTex, roughness: 0.7, metalness: 0.05 }),
    alu: new THREE.MeshStandardMaterial({ color: '#b9bcbe', metalness: 0.9, roughness: 0.32 }),
    steel: new THREE.MeshStandardMaterial({ color: '#2b2d30', metalness: 0.8, roughness: 0.45 }),
    wood: new THREE.MeshStandardMaterial({ color: '#7a4a26', metalness: 0.0, roughness: 0.45 }),
    strutWood: new THREE.MeshStandardMaterial({ color: '#5a4630', roughness: 0.6 }),
    rubber: new THREE.MeshStandardMaterial({ color: '#151515', roughness: 0.9 }),
    leather: new THREE.MeshStandardMaterial({ color: '#4a2d19', roughness: 0.75 }),
    tail: new THREE.MeshStandardMaterial({ color: '#5b6136', roughness: 0.75 }),
    rudder: new THREE.MeshStandardMaterial({ color: '#8c1d18', roughness: 0.65 }),
    glass: new THREE.MeshStandardMaterial({ color: '#9fb6c4', transparent: true, opacity: 0.3, metalness: 0.2, roughness: 0.05 }),
    scarf: new THREE.MeshStandardMaterial({ color: '#d8d0c0', roughness: 0.9, side: THREE.DoubleSide }),
    skin: new THREE.MeshStandardMaterial({ color: '#c49a7a', roughness: 0.7 }),
  };

  // --- fuselage (nose -> tail, rings CCW lofted towards -Z face outwards)
  const prof = [
    [1.2, 0.56, 0.57, 0.0, 2.0], [0.7, 0.52, 0.58, 0.02, 2.4], [-0.2, 0.47, 0.56, 0.03, 2.9],
    [-1.2, 0.4, 0.48, 0.06, 3.2], [-2.4, 0.28, 0.35, 0.12, 3.2], [-3.5, 0.15, 0.2, 0.2, 3.0],
    [-4.15, 0.05, 0.08, 0.24, 2.6], [-4.3, 0.015, 0.02, 0.25, 2.4],
  ];
  const fRings = prof.map(([z, w, h, cy, e]) => superRing(0, cy, z, w, h, 28, e));
  const fuselage = new THREE.Mesh(loftRings(fRings, { capEnd: true, vCoords: prof.map((p) => (1.2 - p[0]) / 5.5) }), M.fuse);
  visual.add(fuselage);
  // --- cowling and rotary engine
  const cowlPts = [];
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 0.5;
    cowlPts.push(new THREE.Vector2(0.62 - (1 - Math.cos(a)) * 0.12, 0.62 + Math.sin(a) * 0.12));
  }
  cowlPts.unshift(new THREE.Vector2(0.6, -0.05));
  cowlPts.push(new THREE.Vector2(0.38, 0.72));
  const cowl = new THREE.Mesh(new THREE.LatheGeometry(cowlPts, 36), M.alu);
  cowl.material.side = THREE.DoubleSide;
  cowl.rotation.x = Math.PI / 2;
  cowl.position.z = 1.15;
  visual.add(cowl);
  const engine = new THREE.Group();
  engine.position.z = 1.72;
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2;
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.38, 8), M.steel);
    cyl.position.set(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0);
    cyl.rotation.z = a - Math.PI / 2;
    engine.add(cyl);
  }
  const crank = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.22, 14), M.steel);
  crank.rotation.x = Math.PI / 2;
  engine.add(crank);
  visual.add(engine);
  const cowlDark = new THREE.Mesh(new THREE.CircleGeometry(0.58, 24), M.steel);
  cowlDark.position.z = 1.55;
  visual.add(cowlDark);

  // --- propeller (two-blade laminated wood)
  const prop = new THREE.Group();
  prop.position.z = 1.98;
  const blade = propBladeGeometry(1.32, 0.2, 0.12);
  for (let k = 0; k < 2; k++) {
    const b = new THREE.Mesh(blade, M.wood);
    b.rotation.z = k * Math.PI;
    prop.add(b);
  }
  const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.2, 12), M.steel);
  boss.rotation.x = Math.PI / 2;
  prop.add(boss);
  const discMat = new THREE.MeshBasicMaterial({ color: '#4b3420', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const disc = new THREE.Mesh(new THREE.RingGeometry(0.15, 1.3, 40), discMat);
  disc.position.z = 0.02;
  prop.add(disc);
  visual.add(prop);

  // --- wings (two-bay, staggered)
  const upper = new THREE.Mesh(wingGeometry(8.6, 1.45, { dihedral: 0.015 }), M.wing);
  upper.position.set(0, 1.42, 0.62);
  visual.add(upper);
  const lower = new THREE.Mesh(wingGeometry(8.0, 1.35, { dihedral: 0.065 }), M.wing);
  lower.position.set(0, -0.42, 0.18);
  visual.add(lower);

  // ailerons on the upper wing (hinged on the rear spar)
  const ailerons = [];
  for (const s of [1, -1]) {
    const hinge = new THREE.Group();
    hinge.position.set(s * 2.3, 1.43, 0.0);
    const ail = flatSurface([[0, 0], [1.45 * s, 0], [1.45 * s, -0.36], [0, -0.36]], 0.04, M.wing);
    ail.rotation.x = Math.PI / 2;
    ail.position.y = 0.0;
    hinge.add(ail);
    visual.add(hinge);
    ailerons.push({ hinge, side: s });
  }

  // interplane and cabane struts
  for (const s of [1, -1]) {
    for (const x of [2.0, 3.55]) {
      for (const dz of [0.32, -0.42]) {
        const yLo = -0.42 + x * Math.tan(0.065);
        visual.add(strut(new THREE.Vector3(s * x, yLo + 0.05, 0.18 + dz), new THREE.Vector3(s * (x + 0.04), 1.4, 0.62 + dz), 0.035, M.strutWood));
      }
    }
    for (const dz of [0.5, -0.35]) visual.add(strut(new THREE.Vector3(s * 0.32, 0.5, 0.45 + dz * 0.6), new THREE.Vector3(s * 0.62, 1.38, 0.62 + dz), 0.03, M.steel));
  }
  // rigging wires
  const wirePts = [];
  const W = (a, b) => wirePts.push(...a, ...b);
  for (const s of [1, -1]) {
    for (const dz of [0.32, -0.42]) {
      W([s * 0.4, -0.35, 0.18 + dz], [s * 2.0, 1.38, 0.62 + dz]);
      W([s * 0.6, 1.38, 0.62 + dz], [s * 2.0, -0.3, 0.18 + dz]);
      W([s * 2.0, -0.3, 0.18 + dz], [s * 3.55, 1.38, 0.62 + dz]);
      W([s * 2.0, 1.38, 0.62 + dz], [s * 3.55, -0.2, 0.18 + dz]);
    }
    W([s * 0.3, -0.5, -3.6], [s * 1.3, 0.22, -3.75]);
  }
  const wires = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3)),
    new THREE.LineBasicMaterial({ color: '#1c1c1c' })
  );
  visual.add(wires);

  // --- tailplane, elevators, fin and rudder
  const stab = flatSurface([[-1.55, 0], [1.55, 0], [1.4, -0.45, 1.0, -0.5], [-1.0, -0.5], [-1.4, -0.45, -1.55, 0]], 0.05, M.tail);
  stab.rotation.x = Math.PI / 2;
  stab.position.set(0, 0.22, -3.45);
  visual.add(stab);
  const elevator = new THREE.Group();
  elevator.position.set(0, 0.22, -3.95);
  const elev = flatSurface([[-1.5, 0], [1.5, 0], [1.4, -0.38, 0.9, -0.42], [0.12, -0.42], [0.12, -0.2], [-0.12, -0.2], [-0.12, -0.42], [-0.9, -0.42], [-1.4, -0.38, -1.5, 0]], 0.04, M.tail);
  elev.rotation.x = Math.PI / 2;
  elevator.add(elev);
  visual.add(elevator);
  const fin = flatSurface([[0, 0], [0.75, 0], [0.1, 0.62, -0.05, 0.62], [0, 0.6]], 0.05, M.tail);
  fin.rotation.y = Math.PI / 2;
  fin.position.set(0, 0.25, -4.2);
  fin.rotation.y = -Math.PI / 2;
  visual.add(fin);
  const rudder = new THREE.Group();
  rudder.position.set(0, 0.2, -4.2);
  const rud = flatSurface([[0, -0.15], [0, 0.82], [-0.35, 0.8, -0.55, 0.45], [-0.55, 0.0], [-0.4, -0.18, 0, -0.15]], 0.045, M.rudder);
  rud.rotation.y = -Math.PI / 2;
  rud.position.z = 0;
  rudder.add(rud);
  visual.add(rudder);
  // rudder stripes are part of the material colour; add a pale leading stripe
  const stripe = flatSurface([[0, -0.1], [0, 0.8], [-0.12, 0.8], [-0.12, -0.12]], 0.05, new THREE.MeshStandardMaterial({ color: '#e8e2cc', roughness: 0.7 }));
  stripe.rotation.y = -Math.PI / 2;
  rudder.add(stripe);

  // --- undercarriage
  for (const s of [1, -1]) {
    const axle = new THREE.Vector3(s * 0.78, -1.32, 0.75);
    visual.add(strut(new THREE.Vector3(s * 0.32, -0.45, 1.0), axle, 0.035, M.steel));
    visual.add(strut(new THREE.Vector3(s * 0.32, -0.45, 0.2), axle, 0.035, M.steel));
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.08, 10, 24), M.rubber);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.copy(axle).setX(s * 0.88);
    visual.add(wheel);
    const hubcap = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.06, 20), M.fuse);
    hubcap.rotation.z = Math.PI / 2;
    hubcap.position.copy(wheel.position);
    visual.add(hubcap);
  }
  visual.add(strut(new THREE.Vector3(-0.88, -1.32, 0.75), new THREE.Vector3(0.88, -1.32, 0.75), 0.03, M.steel));
  visual.add(strut(new THREE.Vector3(0, -0.05, -3.7), new THREE.Vector3(0, -0.42, -3.95), 0.03, M.steel));

  // --- cockpit, windscreen, pilot, guns
  const coaming = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.06, 8, 20), M.leather);
  coaming.rotation.x = Math.PI / 2;
  coaming.scale.set(1, 1.35, 1);
  coaming.position.set(0, 0.6, -0.65);
  visual.add(coaming);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.34, 20), new THREE.MeshBasicMaterial({ color: '#0a0a0a' }));
  hole.rotation.x = -Math.PI / 2;
  hole.scale.set(1, 1.35, 1);
  hole.position.set(0, 0.585, -0.65);
  visual.add(hole);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.22), M.glass);
  screen.position.set(0, 0.74, -0.18);
  screen.rotation.x = -0.4;
  visual.add(screen);
  const pilot = new THREE.Group();
  pilot.position.set(0, 0.62, -0.72);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.25, 4, 10), M.leather);
  torso.position.y = 0.05;
  pilot.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), M.leather);
  head.position.y = 0.42;
  pilot.add(head);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8, 0, Math.PI), M.skin);
  face.position.set(0, 0.38, 0.05);
  pilot.add(face);
  const goggles = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 6, 16, Math.PI), M.steel);
  goggles.position.set(0, 0.45, 0.04);
  goggles.rotation.set(0, 0, Math.PI);
  pilot.add(goggles);
  visual.add(pilot);
  // scarf: a ribbon whose vertices are animated in update()
  const scarfGeo = new THREE.PlaneGeometry(0.9, 0.09, 10, 1).translate(-0.45, 0, 0);
  scarfGeo.rotateY(-Math.PI / 2);
  const scarfBase = scarfGeo.attributes.position.array.slice();
  const scarf = new THREE.Mesh(scarfGeo, M.scarf);
  scarf.position.set(0.05, 0.98, -0.82);
  visual.add(scarf);

  const guns = [];
  for (const s of [-0.17, 0.17]) {
    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.9, 10), M.steel);
    jacket.rotation.x = Math.PI / 2;
    jacket.position.set(s, 0.66, 0.42);
    visual.add(jacket);
    const breech = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.13, 0.42), M.steel);
    breech.position.set(s, 0.65, -0.12);
    visual.add(breech);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(s, 0.66, 0.9);
    visual.add(muzzle);
    guns.push(muzzle);
  }

  // exhaust stain ring + glow (used for hit sparks reference)
  const exhaust = new THREE.Object3D();
  exhaust.position.set(0, -0.45, 1.2);
  visual.add(exhaust);

  // bake the bolted-together airframe into one mesh per material (control surfaces, prop,
  // rotary engine, pilot and scarf stay separate because they move)
  const moving = new Set([prop, engine, elevator, rudder, pilot, scarf, screen, ...ailerons.map((a) => a.hinge)]);
  mergeStatic(visual, (o) => o.parent === visual && !moving.has(o));

  const state = { propAngle: 0, time: 0 };
  return {
    root,
    visual,
    pilot,
    scarf,
    guns,
    exhaust,
    materials: M,
    update(dt, { rpm = 1, pitch = 0, roll = 0, yaw = 0, speed = 50, damage = 0 }) {
      state.time += dt;
      state.propAngle += dt * (8 + rpm * 70);
      prop.rotation.z = state.propAngle;
      engine.rotation.z = state.propAngle; // rotary engine: cylinders spin with the prop
      discMat.opacity = Math.min(0.16, rpm * 0.2);
      for (const b of prop.children) if (b.geometry === blade) b.visible = rpm < 0.25 || Math.sin(state.time * 120) > -0.2;
      for (const a of ailerons) a.hinge.rotation.x = roll * 0.35 * a.side;
      elevator.rotation.x = -pitch * 0.4;
      rudder.rotation.y = -yaw * 0.4;
      // scarf flutter
      const p = scarfGeo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const along = -scarfBase[i * 3 + 2] / 0.9;
        p.array[i * 3] = scarfBase[i * 3] + Math.sin(state.time * 22 + along * 9) * 0.08 * along;
        p.array[i * 3 + 1] = scarfBase[i * 3 + 1] + Math.sin(state.time * 17 + along * 6) * 0.05 * along - along * 0.06;
      }
      p.needsUpdate = true;
      // engine vibration
      const vib = 0.004 + damage * 0.01;
      visual.position.set((Math.random() - 0.5) * vib, (Math.random() - 0.5) * vib, 0);
      M.fuse.color.setScalar(1 - damage * 0.35);
    },
  };
}
