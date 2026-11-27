import * as THREE from 'three';
import { env } from '../core/env.js';
import { mulberry32 } from '../core/utils.js';

/** Wind-driven rain streaks that wrap around the camera entirely on the GPU. */
export function createRain(count = 5000) {
  const rnd = mulberry32(99);
  const seeds = new Float32Array(count * 2 * 3);
  const ends = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = rnd(), y = rnd(), z = rnd();
    for (let k = 0; k < 2; k++) {
      seeds.set([x, y, z], (i * 2 + k) * 3);
      ends[i * 2 + k] = k;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: env.uTime,
      uFlash: env.uFlash,
      uWind: env.uWind,
      uCamVel: { value: new THREE.Vector3() },
      uBox: { value: 140 },
      uIntensity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aEnd;
      uniform float uTime, uBox; uniform vec3 uWind, uCamVel;
      varying float vEnd; varying float vFade;
      void main(){
        vec3 vel = uWind*1.6 + vec3(0.0, -32.0, 0.0);
        vec3 p = position * uBox + vel * uTime * (0.85 + position.x*0.3);
        vec3 rel = mod(p - cameraPosition, uBox) - uBox*0.5;
        vec3 streak = (vel - uCamVel) * 0.022;
        vec3 wp = cameraPosition + rel - streak * aEnd;
        vEnd = aEnd;
        vFade = 1.0 - smoothstep(uBox*0.25, uBox*0.5, length(rel));
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFlash, uIntensity;
      varying float vEnd; varying float vFade;
      void main(){
        float a = (1.0 - vEnd) * 0.32 * vFade * uIntensity;
        vec3 c = vec3(0.62,0.68,0.75) + vec3(0.6,0.6,0.7)*uFlash;
        gl_FragColor = vec4(c, a);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  return {
    mesh,
    setCameraVelocity(v) {
      mat.uniforms.uCamVel.value.copy(v);
    },
  };
}
