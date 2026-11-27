import * as THREE from 'three';
import { env, GLSL_NOISE, GLSL_FOG } from '../core/env.js';

/** Storm swell: analytic Gerstner-style waves on a camera-following grid. */
export function createOcean() {
  const size = 22000;
  const geo = new THREE.PlaneGeometry(size, size, 220, 220);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: env.uTime,
      uFlash: env.uFlash,
      uFlashPos: env.uFlashPos,
      uFogColor: env.uFogColor,
      uFogDensity: env.uFogDensity,
      uOffset: { value: new THREE.Vector2() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec2 uOffset;
      varying vec3 vWorld; varying float vCrest;
      vec3 wave(vec2 p, vec2 dir, float len, float amp, float speed, inout vec3 tang, inout vec3 bin){
        float k = 6.2831/len; float f = k*(dot(dir,p) - speed*uTime);
        float q = 0.55;
        tang += vec3(-q*dir.x*dir.x*amp*k*sin(f), dir.x*amp*k*cos(f), -q*dir.x*dir.y*amp*k*sin(f));
        bin  += vec3(-q*dir.x*dir.y*amp*k*sin(f), dir.y*amp*k*cos(f), -q*dir.y*dir.y*amp*k*sin(f));
        return vec3(q*dir.x*amp*cos(f), amp*sin(f), q*dir.y*amp*cos(f));
      }
      void main(){
        vec3 p = position + vec3(uOffset.x, 0.0, uOffset.y);
        vec3 t = vec3(1,0,0), b = vec3(0,0,1);
        vec3 d = vec3(0);
        d += wave(p.xz, normalize(vec2(1.0,0.35)), 210.0, 3.4, 13.0, t, b);
        d += wave(p.xz, normalize(vec2(0.8,-0.6)), 120.0, 1.9, 9.5, t, b);
        d += wave(p.xz, normalize(vec2(-0.3,1.0)), 64.0, 0.9, 7.0, t, b);
        d += wave(p.xz, normalize(vec2(0.2,0.9)), 33.0, 0.45, 5.0, t, b);
        p += d;
        vCrest = d.y;
        vWorld = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p,1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uFlash; uniform vec3 uFlashPos;
      varying vec3 vWorld; varying float vCrest;
      ${GLSL_NOISE}
      ${GLSL_FOG}
      void main(){
        vec2 q = vWorld.xz*0.045;
        float e = 0.6;
        float h0 = fbm(q + uTime*0.05);
        float hx = fbm(q + vec2(e*0.05,0.0) + uTime*0.05);
        float hz = fbm(q + vec2(0.0,e*0.05) + uTime*0.05);
        vec3 dx = dFdx(vWorld), dz = dFdy(vWorld);
        vec3 n = normalize(cross(dz, dx));
        if (n.y < 0.0) n = -n;
        n = normalize(n + vec3((h0-hx)*14.0, 0.0, (h0-hz)*14.0));
        vec3 v = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
        vec3 deep = vec3(0.025,0.06,0.065);
        vec3 skyc = uFogColor * 1.25;
        vec3 col = mix(deep, skyc, 0.08 + fres*0.75);
        // wind-blown foam on the crests
        float foam = smoothstep(2.6, 5.2, vCrest + (fbm(vWorld.xz*0.02 - uTime*0.12)-0.5)*5.0);
        foam *= smoothstep(0.35, 0.75, fbm(vWorld.xz*0.09 + uTime*0.2));
        col = mix(col, vec3(0.55,0.6,0.6), foam*0.65);
        vec3 fd = normalize(uFlashPos - vWorld);
        vec3 hv = normalize(fd + v);
        col += vec3(0.7,0.75,1.0) * uFlash * (0.15 + pow(max(dot(n,hv),0.0), 60.0)*3.0);
        float dist = length(cameraPosition - vWorld);
        col = applyFog(col, dist);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(camera) {
      const snap = size / 220;
      const ox = Math.round(camera.position.x / snap) * snap;
      const oz = Math.round(camera.position.z / snap) * snap;
      mat.uniforms.uOffset.value.set(ox, oz);
    },
  };
}
