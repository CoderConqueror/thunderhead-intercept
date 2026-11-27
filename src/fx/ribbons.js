import * as THREE from 'three';
import { env } from '../core/env.js';

/**
 * Immediate-mode batch of glowing camera-facing ribbons (tracers, lightning, beams).
 * Call begin(), push segments, then end() once per frame. One draw call.
 */
export class RibbonBatch {
  constructor(capacity = 3000, { fog = 1 } = {}) {
    this.capacity = capacity;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    this.aStart = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aEnd = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aWidth = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iStart', this.aStart);
    geo.setAttribute('iEnd', this.aEnd);
    geo.setAttribute('iColor', this.aColor);
    geo.setAttribute('iWidth', this.aWidth);
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uFogDensity: env.uFogDensity, uFogScale: { value: fog } },
      vertexShader: /* glsl */ `
        attribute vec3 iStart, iEnd; attribute vec4 iColor; attribute vec2 iWidth;
        varying vec4 vColor; varying vec2 vQ; varying float vDist;
        void main(){
          vec3 p = mix(iStart, iEnd, position.x);
          vec3 dir = iEnd - iStart; dir = length(dir) > 1e-5 ? normalize(dir) : vec3(0,1,0);
          vec3 toCam = normalize(cameraPosition - p);
          vec3 side = cross(dir, toCam);
          side = length(side) > 1e-4 ? normalize(side) : vec3(1,0,0);
          float w = mix(iWidth.x, iWidth.y, position.x);
          p += side * w * position.y;
          vColor = iColor; vQ = position.xy;
          vec4 mv = viewMatrix * vec4(p,1.0);
          vDist = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uFogDensity, uFogScale;
        varying vec4 vColor; varying vec2 vQ; varying float vDist;
        void main(){
          float across = 1.0 - abs(vQ.y);
          float a = pow(across, 1.6) * vColor.a;
          float d = uFogDensity * uFogScale * vDist;
          a *= exp(-d*d);
          gl_FragColor = vec4(vColor.rgb * (0.6 + across*0.8), a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.n = 0;
  }
  begin() {
    this.n = 0;
  }
  push(a, b, w0, w1, r, g, bl, alpha) {
    if (this.n >= this.capacity) return;
    const i = this.n++;
    this.aStart.array.set([a.x, a.y, a.z], i * 3);
    this.aEnd.array.set([b.x, b.y, b.z], i * 3);
    this.aColor.array.set([r, g, bl, alpha], i * 4);
    this.aWidth.array[i * 2] = w0;
    this.aWidth.array[i * 2 + 1] = w1;
  }
  end() {
    this.geo.instanceCount = this.n;
    this.aStart.needsUpdate = this.aEnd.needsUpdate = this.aColor.needsUpdate = this.aWidth.needsUpdate = true;
    this.aStart.clearUpdateRanges(); this.aEnd.clearUpdateRanges(); this.aColor.clearUpdateRanges(); this.aWidth.clearUpdateRanges();
    if (this.n) {
      this.aStart.addUpdateRange(0, this.n * 3);
      this.aEnd.addUpdateRange(0, this.n * 3);
      this.aColor.addUpdateRange(0, this.n * 4);
      this.aWidth.addUpdateRange(0, this.n * 2);
    }
  }
}
