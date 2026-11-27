import * as THREE from 'three';
import { makeCanvas, mulberry32, createNoise2D, clamp } from '../core/utils.js';

/**
 * Paints the doped-fabric skin of the airship: aluminium dope panels, seams, rain streaks,
 * exhaust soot, patched repairs, storm tears and the ship's name. u = length, v = around.
 */
export function paintHull({ L, frames, panels, engines, seed = 5 }) {
  const W = 2048, H = 1024;
  const rnd = mulberry32(seed);
  const { fbm } = createNoise2D(seed + 1);
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const e = makeCanvas(W, H);
  const ge = e.getContext('2d');
  const r = makeCanvas(W / 2, H / 2);
  const gr = r.getContext('2d');

  // base dope with large-scale mottling
  const sw = W / 4, sh = H / 4;
  const small = makeCanvas(sw, sh);
  const sg = small.getContext('2d');
  const img = sg.createImageData(sw, sh);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const n = fbm(x / 35, y / 22, 4);
      const n2 = fbm(x / 4.5, y / 4.5, 2);
      const v = 168 + (n - 0.5) * 46 + (n2 - 0.5) * 12;
      const i = (y * sw + x) * 4;
      img.data[i] = v; img.data[i + 1] = v + 3; img.data[i + 2] = v + 6; img.data[i + 3] = 255;
    }
  }
  sg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(small, 0, 0, W, H);

  const panelH = H / panels;
  const fx = frames.map((x) => (x / L + 0.5) * W);
  // individual panel tone and occasional repaired / replaced panels
  for (let p = 0; p < panels; p++) {
    for (let f = 0; f < fx.length - 1; f++) {
      const tone = (rnd() - 0.5) * 0.16;
      g.fillStyle = tone > 0 ? `rgba(255,255,255,${tone})` : `rgba(20,24,28,${-tone})`;
      g.fillRect(fx[f], p * panelH, fx[f + 1] - fx[f], panelH);
      if (rnd() < 0.035) {
        g.fillStyle = 'rgba(205,200,180,0.35)';
        const w = (fx[f + 1] - fx[f]) * (0.3 + rnd() * 0.4);
        g.fillRect(fx[f] + rnd() * (fx[f + 1] - fx[f] - w), p * panelH + 2, w, panelH - 4);
      }
    }
  }
  // rain streaks running down from the crest on both flanks
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W;
    const side = rnd() < 0.5;
    const y0 = side ? rnd() * H * 0.18 : H - rnd() * H * 0.18;
    const len = 60 + rnd() * 260;
    const a = 0.03 + rnd() * 0.07;
    g.strokeStyle = rnd() < 0.7 ? `rgba(40,46,50,${a})` : `rgba(230,235,240,${a})`;
    g.lineWidth = 1 + rnd() * 2.5;
    g.beginPath();
    g.moveTo(x, y0);
    g.lineTo(x + (rnd() - 0.5) * 6, side ? y0 + len : y0 - len);
    g.stroke();
  }
  // belly grime
  const belly = g.createLinearGradient(0, H * 0.3, 0, H * 0.7);
  belly.addColorStop(0, 'rgba(30,32,30,0)');
  belly.addColorStop(0.5, 'rgba(30,32,30,0.32)');
  belly.addColorStop(1, 'rgba(30,32,30,0)');
  g.fillStyle = belly;
  g.fillRect(0, 0, W, H);
  // exhaust soot trailing aft of each engine car
  for (const en of engines) {
    const x = (en.x / L + 0.5) * W;
    const y = (en.theta / (Math.PI * 2)) * H;
    for (let k = 0; k < 60; k++) {
      const d = rnd() * 520;
      const s = 18 + d * 0.12;
      g.fillStyle = `rgba(18,16,14,${0.05 * (1 - d / 560)})`;
      g.beginPath();
      g.ellipse(x - 40 - d, y + (rnd() - 0.5) * s * 1.4 - d * 0.04 * Math.sign(y - H / 2), s * 1.6, s, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  // longitudinal girders and ring frames
  g.strokeStyle = 'rgba(40,44,48,0.55)';
  g.lineWidth = 1.5;
  for (let p = 0; p <= panels; p++) {
    g.beginPath(); g.moveTo(0, p * panelH); g.lineTo(W, p * panelH); g.stroke();
  }
  for (const x of fx) {
    g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
  }
  // lacing stitches along the girders
  g.strokeStyle = 'rgba(230,230,225,0.12)';
  g.lineWidth = 1;
  for (let p = 0; p <= panels; p++) {
    for (let x = 0; x < W; x += 6) {
      g.beginPath(); g.moveTo(x, p * panelH - 2); g.lineTo(x + 3, p * panelH + 2); g.stroke();
    }
  }
  // storm tears: dark holes with exposed lattice
  const tears = [];
  for (let i = 0; i < 9; i++) {
    const x = 220 + rnd() * (W - 600);
    const y = (rnd() < 0.5 ? 0.08 + rnd() * 0.25 : 0.67 + rnd() * 0.25) * H;
    const w = 26 + rnd() * 60, h = 10 + rnd() * 24;
    tears.push({ u: x / W, v: y / H });
    g.fillStyle = 'rgba(14,14,16,0.92)';
    g.beginPath();
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      const rr = 0.6 + rnd() * 0.5;
      g.lineTo(x + Math.cos(a) * w * rr, y + Math.sin(a) * h * rr);
    }
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(120,110,90,0.8)';
    g.lineWidth = 1.5;
    for (let k = -3; k <= 3; k++) {
      g.beginPath(); g.moveTo(x + k * w * 0.25 - h, y - h); g.lineTo(x + k * w * 0.25 + h, y + h); g.stroke();
      g.beginPath(); g.moveTo(x + k * w * 0.25 + h, y - h); g.lineTo(x + k * w * 0.25 - h, y + h); g.stroke();
    }
  }
  // name on both flanks near the bow. starboard side (v=0.25) reads normally,
  // port side (v=0.75) needs a 180 degree rotation to read left-to-right from outside.
  const name = 'LEVIATHAN';
  const nameX = (0.73) * W;
  g.font = 'bold 54px Georgia, "Times New Roman", serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const drawName = (y, flip) => {
    g.save();
    g.translate(nameX, y);
    if (flip) g.rotate(Math.PI);
    g.scale(1.25, 1);
    g.fillStyle = 'rgba(25,25,30,0.85)';
    g.fillText(name, 0, 0);
    g.restore();
  };
  drawName(H * 0.25 - 6, false);
  drawName(H * 0.75 + 6, true);
  g.font = 'bold 30px Georgia, serif';
  const drawReg = (y, flip) => {
    g.save(); g.translate(0.36 * W, y); if (flip) g.rotate(Math.PI); g.fillStyle = 'rgba(25,25,30,0.7)'; g.fillText('L Z  -  X I I I', 0, 0); g.restore();
  };
  drawReg(H * 0.25, false);
  drawReg(H * 0.75, true);

  // promenade deck windows (emissive) on the lower flanks
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, W, H);
  const winRows = [0.36, 0.64];
  for (const vr of winRows) {
    for (let x = 0.6 * W; x < 0.7 * W; x += 9) {
      const lit = rnd() < 0.8;
      const y = vr * H;
      g.fillStyle = '#1b1c1f';
      g.fillRect(x, y - 6, 6, 12);
      if (lit) {
        ge.fillStyle = `rgba(255,${170 + rnd() * 50},${90 + rnd() * 40},1)`;
        ge.fillRect(x + 1, y - 5, 4, 10);
      }
    }
  }
  // roughness: wetter crest, drier belly
  const rg = gr.createLinearGradient(0, 0, 0, H / 2);
  rg.addColorStop(0, '#5a5a5a'); rg.addColorStop(0.5, '#a0a0a0'); rg.addColorStop(1, '#5a5a5a');
  gr.fillStyle = rg;
  gr.fillRect(0, 0, W / 2, H / 2);

  // canvas y maps straight onto v (= angle around the hull), so disable the default flip
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const emissiveMap = new THREE.CanvasTexture(e);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  const roughnessMap = new THREE.CanvasTexture(r);
  map.flipY = emissiveMap.flipY = roughnessMap.flipY = false;
  return { map, emissiveMap, roughnessMap, tears };
}

/** Generic painted metal / fabric texture for engine cars and the control car. */
export function paintPanelTexture({ base = '#7c7f80', seed = 3, rivets = true, windows = null }) {
  const W = 512, H = 256;
  const rnd = mulberry32(seed);
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + rnd() * 0.04})`;
    g.fillRect(rnd() * W, rnd() * H, 10 + rnd() * 60, 4 + rnd() * 20);
  }
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  for (let x = 0; x < W; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let y = 0; y < H; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  if (rivets) {
    g.fillStyle = 'rgba(0,0,0,0.4)';
    for (let x = 0; x < W; x += 64) for (let y = 0; y < H; y += 6) g.fillRect(x + 2, y, 1.5, 1.5);
  }
  for (let i = 0; i < 80; i++) {
    g.strokeStyle = `rgba(30,25,20,${0.05 + rnd() * 0.1})`;
    g.lineWidth = 1 + rnd() * 2;
    const x = rnd() * W, y = rnd() * H * 0.5;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 4, y + 30 + rnd() * 80); g.stroke();
  }
  let em = null;
  if (windows) {
    const e = makeCanvas(W, H);
    const ge = e.getContext('2d');
    ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
    for (const w of windows) {
      g.fillStyle = '#16181b';
      g.fillRect(w[0] * W, w[1] * H, w[2] * W, w[3] * H);
      ge.fillStyle = w[4] || '#ffb860';
      ge.fillRect(w[0] * W + 1, w[1] * H + 1, w[2] * W - 2, w[3] * H - 2);
    }
    em = new THREE.CanvasTexture(e);
    em.colorSpace = THREE.SRGBColorSpace;
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return { map, emissiveMap: em };
}

export { clamp };
