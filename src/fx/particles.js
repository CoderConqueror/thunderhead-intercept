import * as THREE from 'three';
import { env, GLSL_FOG } from '../core/env.js';

/**
 * CPU-simulated point sprites (smoke, fire, sparks). Sizes are in world metres.
 */
export class ParticleSystem {
  constructor({ max = 3000, texture, atlas = false, additive = false, fog = true } = {}) {
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.c0 = new Float32Array(max * 4);
    this.c1 = new Float32Array(max * 4);
    this.drag = new Float32Array(max);
    this.buoy = new Float32Array(max);
    this.rot = new Float32Array(max);
    this.rotV = new Float32Array(max);
    this.tile = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aColor = new THREE.BufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aRot = new THREE.BufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('aSize', this.aSize);
    geo.setAttribute('aColor', this.aColor);
    geo.setAttribute('aRot', this.aRot);
    geo.setDrawRange(0, 0);
    this.geo = geo;
    this.uniforms = {
      uMap: { value: texture },
      uScale: { value: 800 },
      uAtlas: { value: atlas ? 1 : 0 },
      uFogColor: env.uFogColor,
      uFogDensity: env.uFogDensity,
      uFlash: env.uFlash,
      uFog: { value: fog ? 1 : 0 },
      uAdd: { value: additive ? 1 : 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute float aSize; attribute vec4 aColor; attribute vec2 aRot;
        uniform float uScale;
        varying vec4 vColor; varying vec2 vRot; varying float vDist;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          vDist = -mv.z;
          gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.1), 0.0, 900.0);
          vColor = aColor; vRot = aRot;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform float uAtlas, uFog, uAdd, uFlash;
        varying vec4 vColor; varying vec2 vRot; varying float vDist;
        ${GLSL_FOG}
        void main(){
          vec2 p = gl_PointCoord - 0.5;
          float c = cos(vRot.x), s = sin(vRot.x);
          p = vec2(c*p.x - s*p.y, s*p.x + c*p.y) + 0.5;
          if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) discard;
          if (uAtlas > 0.5) p = (p + vec2(mod(vRot.y,2.0), floor(vRot.y/2.0))) * 0.5;
          vec4 t = texture2D(uMap, p);
          vec3 col = vColor.rgb * (uAtlas > 0.5 ? vec3(0.55 + t.r*0.6) : t.rgb);
          if (uAdd < 0.5) col += vec3(0.5,0.52,0.6) * uFlash * 0.4;
          if (uFog > 0.5) {
            if (uAdd > 0.5) { float d = uFogDensity*vDist; col *= exp(-d*d); }
            else col = applyFog(col, vDist);
          }
          float a = t.a * vColor.a;
          if (a < 0.003) discard;
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 9 : 6;
  }

  emit(o) {
    if (this.count >= this.max) return;
    const i = this.count++;
    const p = o.pos, v = o.vel;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v ? v.x : 0; this.vel[i * 3 + 1] = v ? v.y : 0; this.vel[i * 3 + 2] = v ? v.z : 0;
    this.life[i] = 0;
    this.maxLife[i] = o.life ?? 1;
    this.size0[i] = o.size ?? 1;
    this.size1[i] = o.size1 ?? o.size ?? 1;
    const c0 = o.color ?? [1, 1, 1, 1];
    const c1 = o.color1 ?? c0;
    this.c0.set(c0, i * 4);
    this.c1.set(c1, i * 4);
    this.drag[i] = o.drag ?? 0.5;
    this.buoy[i] = o.buoyancy ?? 0;
    this.rot[i] = o.rot ?? Math.random() * 6.28;
    this.rotV[i] = o.rotSpeed ?? (Math.random() - 0.5);
    this.tile[i] = Math.floor(Math.random() * 4);
  }

  update(dt, wind) {
    let i = 0;
    while (i < this.count) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) {
        this._kill(i);
        continue;
      }
      const k = Math.exp(-this.drag[i] * dt);
      for (let a = 0; a < 3; a++) {
        const w = wind ? (a === 0 ? wind.x : a === 2 ? wind.z : 0) : 0;
        this.vel[i * 3 + a] = w + (this.vel[i * 3 + a] - w) * k;
      }
      this.vel[i * 3 + 1] += this.buoy[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.rot[i] += this.rotV[i] * dt;
      i++;
    }
    const n = this.count;
    const P = this.aPos.array, S = this.aSize.array, C = this.aColor.array, R = this.aRot.array;
    for (let j = 0; j < n; j++) {
      const t = this.life[j] / this.maxLife[j];
      P[j * 3] = this.pos[j * 3]; P[j * 3 + 1] = this.pos[j * 3 + 1]; P[j * 3 + 2] = this.pos[j * 3 + 2];
      S[j] = this.size0[j] + (this.size1[j] - this.size0[j]) * t;
      const fade = Math.min(1, t * 8) * (1 - t);
      for (let a = 0; a < 3; a++) C[j * 4 + a] = this.c0[j * 4 + a] + (this.c1[j * 4 + a] - this.c0[j * 4 + a]) * t;
      C[j * 4 + 3] = (this.c0[j * 4 + 3] + (this.c1[j * 4 + 3] - this.c0[j * 4 + 3]) * t) * fade * 1.6;
      R[j * 2] = this.rot[j]; R[j * 2 + 1] = this.tile[j];
    }
    this.geo.setDrawRange(0, n);
    this.aPos.needsUpdate = this.aSize.needsUpdate = this.aColor.needsUpdate = this.aRot.needsUpdate = true;
  }

  _kill(i) {
    const last = --this.count;
    if (i === last) return;
    const mv = (arr, s) => { for (let a = 0; a < s; a++) arr[i * s + a] = arr[last * s + a]; };
    mv(this.pos, 3); mv(this.vel, 3); mv(this.c0, 4); mv(this.c1, 4);
    this.life[i] = this.life[last]; this.maxLife[i] = this.maxLife[last];
    this.size0[i] = this.size0[last]; this.size1[i] = this.size1[last];
    this.drag[i] = this.drag[last]; this.buoy[i] = this.buoy[last];
    this.rot[i] = this.rot[last]; this.rotV[i] = this.rotV[last]; this.tile[i] = this.tile[last];
  }

  setViewport(heightPx, camera) {
    this.uniforms.uScale.value = heightPx * 0.5 * camera.projectionMatrix.elements[5];
  }

  clear() {
    this.count = 0;
  }
}

/** Tumbling chunks of girder and engine cowling thrown out by explosions. */
export class Debris {
  constructor(max = 90) {
    const geo = new THREE.BoxGeometry(1, 0.25, 0.6);
    const mat = new THREE.MeshStandardMaterial({ color: 0x3a3632, roughness: 0.7, metalness: 0.5 });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.items = [];
    this.max = max;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this.mesh.count = 0;
  }
  spawn(pos, vel, size = 1) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push({
      p: pos.clone(), v: vel.clone(), r: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      w: new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8),
      s: size * (0.5 + Math.random()), life: 0,
    });
  }
  update(dt, onSmoke) {
    let n = 0;
    this.items = this.items.filter((it) => (it.life += dt) < 9 && it.p.y > 0);
    for (const it of this.items) {
      it.v.y -= 9.8 * dt;
      it.v.multiplyScalar(Math.exp(-0.15 * dt));
      it.p.addScaledVector(it.v, dt);
      it.r.addScaledVector(it.w, dt);
      if (onSmoke && Math.random() < dt * 14) onSmoke(it.p);
      this._q.setFromEuler(this._e.set(it.r.x, it.r.y, it.r.z));
      this._m.compose(it.p, this._q, this._s.setScalar(it.s));
      this.mesh.setMatrixAt(n++, this._m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() {
    this.items.length = 0;
  }
}
