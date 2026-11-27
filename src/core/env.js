import * as THREE from 'three';

/** Uniforms shared by every custom storm shader (sky, ocean, clouds, rain, fx). */
export const env = {
  uTime: { value: 0 },
  uFlash: { value: 0 },
  uFlashPos: { value: new THREE.Vector3(0, 1500, 0) },
  uFogColor: { value: new THREE.Color('#3a444c') },
  uFogDensity: { value: 0.00032 },
  uWind: { value: new THREE.Vector3(-9, 0, 4) },
};

export const GLSL_NOISE = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec2(1.7,9.2); a*=0.5;} return s; }
`;

export const GLSL_FOG = /* glsl */ `
uniform vec3 uFogColor; uniform float uFogDensity;
vec3 applyFog(vec3 col, float dist){ float f = 1.0 - exp(-uFogDensity*uFogDensity*dist*dist); return mix(col, uFogColor, clamp(f,0.0,1.0)); }
`;
