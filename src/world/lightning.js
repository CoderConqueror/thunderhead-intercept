import * as THREE from 'three';
import { env } from '../core/env.js';

/**
 * Lightning strikes: branching bolts drawn into a ribbon batch, a flicker envelope that
 * drives every storm shader plus a directional flash light, and a thunder callback.
 */
export class Lightning {
  constructor({ ribbons, light, rnd, onThunder }) {
    this.ribbons = ribbons;
    this.light = light;
    this.rnd = rnd;
    this.onThunder = onThunder;
    this.timer = 3.5;
    this.bolts = [];
    this.flash = 0;
    this.pending = [];
    this.forced = null;
  }

  strike(center, { visible = true, dist = null } = {}) {
    const r = this.rnd;
    const a = r() * Math.PI * 2;
    const d = dist ?? 1400 + r() * 3200;
    const top = new THREE.Vector3(center.x + Math.cos(a) * d, 1500 + r() * 250, center.z + Math.sin(a) * d);
    const toSea = r() < 0.65;
    const bottom = toSea
      ? new THREE.Vector3(top.x + (r() - 0.5) * 500, 0, top.z + (r() - 0.5) * 500)
      : new THREE.Vector3(top.x + (r() - 0.5) * 1800, 700 + r() * 600, top.z + (r() - 0.5) * 1800);
    const segs = [];
    const build = (p0, p1, depth, width) => {
      const pts = [p0, p1];
      let disp = p0.distanceTo(p1) * 0.22;
      for (let it = 0; it < 6; it++) {
        const out = [pts[0]];
        for (let i = 0; i < pts.length - 1; i++) {
          const m = pts[i].clone().lerp(pts[i + 1], 0.5);
          m.x += (r() - 0.5) * disp; m.y += (r() - 0.5) * disp * 0.4; m.z += (r() - 0.5) * disp;
          out.push(m, pts[i + 1]);
        }
        pts.splice(0, pts.length, ...out);
        disp *= 0.55;
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const f = i / pts.length;
        segs.push([pts[i], pts[i + 1], width * (1 - f * 0.6)]);
        if (depth < 2 && r() < 0.06) {
          const dir = pts[i + 1].clone().sub(pts[i]).normalize();
          const len = p0.distanceTo(p1) * (0.15 + r() * 0.25);
          const end = pts[i].clone().add(new THREE.Vector3(dir.x + (r() - 0.5) * 1.6, dir.y * 0.8 - 0.3, dir.z + (r() - 0.5) * 1.6).normalize().multiplyScalar(len));
          build(pts[i], end, depth + 1, width * 0.45);
        }
      }
    };
    if (visible) build(top, bottom, 0, 7);
    this.bolts.push({ segs, t: 0, life: 0.55 + r() * 0.3, pattern: [1, 0.25, 0.9, 0.1, 0.6], pos: top.clone().lerp(bottom, 0.4) });
    env.uFlashPos.value.copy(top.clone().lerp(bottom, 0.3));
    const camDist = center.distanceTo(top);
    this.pending.push({ t: Math.min(camDist / 343, 7), power: Math.max(0.25, 1 - camDist / 6000) });
  }

  update(dt, camPos) {
    this.timer -= dt;
    if (this.timer <= 0) {
      const visible = this.rnd() < 0.7;
      this.strike(camPos, { visible });
      this.timer = 4 + this.rnd() * 9;
    }
    let flash = 0;
    this.ribbons.begin();
    for (const b of this.bolts) {
      b.t += dt;
      const k = b.t / b.life;
      const idx = Math.min(b.pattern.length - 1, Math.floor(k * b.pattern.length));
      const amp = b.pattern[idx] * (1 - k * 0.6);
      flash = Math.max(flash, amp * (b.segs.length ? 1 : 0.55));
      for (const [p, q, w] of b.segs) {
        this.ribbons.push(p, q, w * 3, w * 3, 0.55 * amp, 0.6 * amp, 1.0 * amp, 0.35);
        this.ribbons.push(p, q, w * 0.7, w * 0.7, 1.0 * amp, 1.0 * amp, 1.0 * amp, 1.0);
      }
    }
    this.ribbons.end();
    this.bolts = this.bolts.filter((b) => b.t < b.life);
    this.flash = flash;
    env.uFlash.value = flash;
    if (this.light) {
      this.light.intensity = flash * 7;
      this.light.position.copy(env.uFlashPos.value);
    }
    for (const p of this.pending) {
      p.t -= dt;
      if (p.t <= 0) this.onThunder?.(p.power);
    }
    this.pending = this.pending.filter((p) => p.t > 0);
  }
}
