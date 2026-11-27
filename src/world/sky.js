import * as THREE from 'three';
import { env, GLSL_NOISE } from '../core/env.js';

/** Overcast storm dome with a drifting cloud ceiling and lightning glow. */
export function createSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: env.uTime,
      uFlash: env.uFlash,
      uFlashPos: env.uFlashPos,
      uFogColor: env.uFogColor,
      uZenith: { value: new THREE.Color('#141a20') },
      uBreakDir: { value: new THREE.Vector3(0.6, 0.18, -0.78).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir; varying vec3 vWorld;
      void main(){
        vec4 wp = modelMatrix * vec4(position,1.0);
        vWorld = wp.xyz;
        vDir = normalize(wp.xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_Position.z = gl_Position.w; // pin to far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uFlash; uniform vec3 uFlashPos, uFogColor, uZenith, uBreakDir;
      varying vec3 vDir; varying vec3 vWorld;
      ${GLSL_NOISE}
      void main(){
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 horizon = uFogColor * 1.08;
        vec3 col = mix(horizon, uZenith, smoothstep(0.0, 0.55, h));
        // storm ceiling texture, projected onto a high plane
        if (h > 0.0) {
          vec2 uv = d.xz / (h + 0.08) * 1.6 + vec2(uTime*0.004, uTime*0.002);
          float n = fbm(uv);
          float n2 = fbm(uv*2.7 + 4.0);
          float c = smoothstep(0.32, 0.8, n*0.75 + n2*0.35);
          col = mix(col * 1.35, col * 0.55, c);
          // pale rent in the clouds where some weak light leaks through
          float br = pow(max(dot(d, uBreakDir), 0.0), 9.0);
          col += vec3(0.32,0.36,0.38) * br * (1.0 - c*0.6);
        } else {
          col = mix(horizon, uFogColor * 0.55, smoothstep(0.0, -0.25, h));
        }
        // melt into the fog exactly at the horizon so the sea's far edge never shows a seam
        col = mix(uFogColor, col, smoothstep(0.0, 0.14, abs(h)));
        // lightning illuminates the cloud mass around the strike
        vec3 fd = normalize(uFlashPos - cameraPosition);
        float fl = pow(max(dot(d, fd), 0.0), 6.0) * 1.6 + 0.35;
        col += vec3(0.62,0.66,0.9) * uFlash * fl;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(15000, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return {
    mesh,
    update(camera) {
      mesh.position.copy(camera.position);
    },
  };
}
