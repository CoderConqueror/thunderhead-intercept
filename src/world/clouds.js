import * as THREE from 'three';
import { env, GLSL_FOG } from '../core/env.js';
import { mulberry32 } from '../core/utils.js';

/**
 * Thousands of square metres of storm cloud drawn as camera-facing billboards in a
 * single instanced draw call. Instances are depth-sorted on the CPU every few frames.
 */
export function createClouds(atlas, { seed = 11, density = 1 } = {}) {
  const rnd = mulberry32(seed);
  const puffs = [];
  // billboards must never dip into the sea, or their edges cut a hard line
  const add = (x, y, z, s, shade, alpha, aspect = 1) =>
    puffs.push({ x, y: Math.max(y, s * aspect * 0.55 + 20), z, s, aspect, shade, alpha, rot: rnd() * Math.PI * 2, tile: Math.floor(rnd() * 4), d: 0 });

  const n = (k) => Math.round(k * density);
  // low deck that hides the sea in patches
  for (let i = 0; i < n(240); i++) {
    const a = rnd() * Math.PI * 2, r = 400 + Math.sqrt(rnd()) * 6500;
    add(Math.cos(a) * r, 300 + rnd() * 140, Math.sin(a) * r, 420 + rnd() * 380, 0.55 + rnd() * 0.25, 0.9, 0.6);
  }
  // cumulonimbus towers ringing the arena
  for (let t = 0; t < n(26); t++) {
    const a = (t / n(26)) * Math.PI * 2 + rnd() * 0.2, r = 3400 + rnd() * 3000;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    const h = 1500 + rnd() * 1300;
    const k = 10 + Math.floor(rnd() * 6);
    for (let i = 0; i < k; i++) {
      const f = i / k;
      const sp = 500 * (1 - f * 0.5);
      add(cx + (rnd() - 0.5) * sp, 300 + f * h, cz + (rnd() - 0.5) * sp, 650 + rnd() * 600 - f * 150, 0.45 + f * 0.45, 1.0);
    }
  }
  // ragged scud at combat altitude
  for (let i = 0; i < n(150); i++) {
    const a = rnd() * Math.PI * 2, r = 300 + Math.sqrt(rnd()) * 3600;
    add(Math.cos(a) * r, 480 + rnd() * 720, Math.sin(a) * r, 140 + rnd() * 240, 0.6 + rnd() * 0.3, 0.55, 0.7);
  }
  // heavy ceiling
  for (let i = 0; i < n(110); i++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 6500;
    add(Math.cos(a) * r, 1550 + rnd() * 250, Math.sin(a) * r, 900 + rnd() * 700, 0.38 + rnd() * 0.2, 0.95, 0.5);
  }

  const count = puffs.length;
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.getAttribute('position'));
  geo.setAttribute('uv', base.getAttribute('uv'));
  const iPos = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  const iParam = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4); // scale, aspect, rot, tile
  const iLook = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2); // shade, alpha
  iPos.setUsage(THREE.DynamicDrawUsage);
  iParam.setUsage(THREE.DynamicDrawUsage);
  iLook.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', iPos);
  geo.setAttribute('iParam', iParam);
  geo.setAttribute('iLook', iLook);
  geo.instanceCount = count;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: atlas },
      uTime: env.uTime,
      uFlash: env.uFlash,
      uFlashPos: env.uFlashPos,
      uFogColor: env.uFogColor,
      uFogDensity: env.uFogDensity,
    },
    vertexShader: /* glsl */ `
      attribute vec3 iPos; attribute vec4 iParam; attribute vec2 iLook;
      uniform float uTime; uniform vec3 uFlashPos; uniform float uFlash;
      varying vec2 vUv; varying vec2 vLocal; varying float vShade; varying float vAlpha; varying float vDist; varying float vFlash; varying float vH;
      void main(){
        vec4 mv = viewMatrix * vec4(iPos, 1.0);
        float c = cos(iParam.z), s = sin(iParam.z);
        vec2 corner = position.xy * vec2(iParam.x, iParam.x*iParam.y);
        corner = vec2(c*corner.x - s*corner.y, s*corner.x + c*corner.y);
        mv.xy += corner;
        float tile = iParam.w;
        vUv = (uv + vec2(mod(tile,2.0), floor(tile/2.0))) * 0.5;
        vLocal = position.xy;
        vShade = iLook.x; vDist = -mv.z;
        // fade puffs that are about to swallow the camera
        vAlpha = iLook.y * smoothstep(iParam.x*0.15, iParam.x*0.6, -mv.z);
        vFlash = uFlash * exp(-distance(iPos, uFlashPos) / 1400.0);
        vH = iPos.y;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv; varying vec2 vLocal; varying float vShade; varying float vAlpha; varying float vDist; varying float vFlash; varying float vH;
      ${GLSL_FOG}
      void main(){
        vec4 t = texture2D(uMap, vUv);
        float a = t.a * vAlpha;
        if (a < 0.01) discard;
        float lit = t.r * vShade * (0.75 + 0.35*smoothstep(-0.5, 0.5, vLocal.y));
        vec3 col = mix(vec3(0.17,0.19,0.22), vec3(0.62,0.66,0.7), lit);
        col *= mix(0.7, 1.0, smoothstep(250.0, 1300.0, vH));
        col += vec3(0.75,0.78,1.0) * vFlash * (0.4 + t.r);
        col = applyFog(col, vDist);
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;

  const order = puffs.slice();
  let frame = 0;
  const wind = env.uWind.value;
  function write() {
    for (let i = 0; i < count; i++) {
      const p = order[i];
      iPos.array[i * 3] = p.x;
      iPos.array[i * 3 + 1] = p.y;
      iPos.array[i * 3 + 2] = p.z;
      iParam.array[i * 4] = p.s;
      iParam.array[i * 4 + 1] = p.aspect;
      iParam.array[i * 4 + 2] = p.rot;
      iParam.array[i * 4 + 3] = p.tile;
      iLook.array[i * 2] = p.shade;
      iLook.array[i * 2 + 1] = p.alpha;
    }
    iPos.needsUpdate = iParam.needsUpdate = iLook.needsUpdate = true;
  }
  write();
  return {
    mesh,
    puffs,
    update(camera, dt) {
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      for (const p of puffs) {
        p.x += wind.x * 0.25 * dt;
        p.z += wind.z * 0.25 * dt;
        p.rot += dt * 0.004;
        // keep the field wrapped around the arena centre
        if (p.x < -7000) p.x += 14000; else if (p.x > 7000) p.x -= 14000;
        if (p.z < -7000) p.z += 14000; else if (p.z > 7000) p.z -= 14000;
      }
      if (frame++ % 3 === 0) {
        for (const p of order) {
          const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
          p.d = dx * dx + dy * dy + dz * dz;
        }
        order.sort((a, b) => b.d - a.d);
      }
      write();
    },
  };
}
