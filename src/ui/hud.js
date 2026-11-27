import { clamp } from '../core/utils.js';

const el = (tag, cls, html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

/** DOM heads-up display: mission board, gauges, target brackets, radar, radio and menus. */
export class HUD {
  constructor(root) {
    this.root = el('div', 'hud');
    root.appendChild(this.root);
    this.root.innerHTML = `
      <div class="vignette" data-vig></div>
      <div class="flashhit" data-flashhit></div>
      <section class="panel mission" aria-label="Mission status">
        <div class="kicker">OPERATION THUNDERHEAD</div>
        <div class="objective" data-obj>Intercept the Leviathan</div>
        <div class="sections" data-sections></div>
        <div class="turrets" data-turrets></div>
      </section>
      <section class="panel gauges" aria-label="Flight instruments">
        <div class="g"><span>AIRSPEED</span><b data-speed>0</b><i>km/h</i></div>
        <div class="g"><span>ALTITUDE</span><b data-alt>0</b><i>m</i></div>
        <div class="bar"><span>THROTTLE</span><div class="track"><div class="fill thr" data-thr></div></div></div>
        <div class="bar"><span>GUN HEAT</span><div class="track"><div class="fill heat" data-heat></div></div></div>
        <div class="bar"><span>AIRFRAME</span><div class="track"><div class="fill hp" data-hp></div></div></div>
      </section>
      <canvas class="radar" width="200" height="200" data-radar aria-label="Radar"></canvas>
      <canvas class="adi" width="200" height="200" data-adi aria-label="Attitude indicator"></canvas>
      <canvas class="htape" width="420" height="44" data-htape aria-label="Heading and target bearing"></canvas>
      <div class="crosshair" data-cross><div class="ring"></div><div class="dot"></div><div class="hitx" data-hitx></div></div>
      <div class="steer" data-steer></div>
      <div class="targets" data-targets></div>
      <div class="warning" data-warn></div>
      <div class="radio" data-radio aria-live="polite"></div>
      <div class="banner" data-banner></div>
      <div class="hints" data-hints>WASD fly · SPACE / click fire · SHIFT/F throttle · C camera · hold T track target · ESC menu</div>
      <div class="cambadge" data-cam></div>
    `;
    const q = (s) => this.root.querySelector(`[data-${s}]`);
    this.e = {
      obj: q('obj'), sections: q('sections'), turrets: q('turrets'), speed: q('speed'), alt: q('alt'),
      thr: q('thr'), heat: q('heat'), hp: q('hp'), radar: q('radar'), cross: q('cross'), hitx: q('hitx'),
      targets: q('targets'), warn: q('warn'), radio: q('radio'), banner: q('banner'), vig: q('vig'),
      flashhit: q('flashhit'), steer: q('steer'), hints: q('hints'), cam: q('cam'), adi: q('adi'), htape: q('htape'),
    };
    this.rctx = this.e.radar.getContext('2d');
    this.actx = this.e.adi.getContext('2d');
    this.hctx = this.e.htape.getContext('2d');
    this.targetEls = [];
    this.radioQueue = [];
    this.radioTimer = 0;
    this.hitTimer = 0;
    this.bannerTimer = 0;
    this.damage = 0;
    this.sectionsBuilt = false;
    this.screens = {};
  }

  setVisible(v) {
    this.root.classList.toggle('hidden', !v);
  }

  buildSections(sections) {
    this.e.sections.innerHTML = '';
    this.sectionEls = sections.map((s) => {
      const row = el('div', 'sec');
      row.innerHTML = `<div class="name">${s.name}</div>` + s.engines.map((e) => `<div class="eng" title="${e.side} engine"><div class="engfill"></div><span>${e.side === 'PORT' ? 'P' : 'S'}</span></div>`).join('');
      this.e.sections.appendChild(row);
      return { row, fills: [...row.querySelectorAll('.engfill')], engs: [...row.querySelectorAll('.eng')] };
    });
  }

  updateSections(sections, turrets) {
    sections.forEach((s, i) => {
      const r = this.sectionEls[i];
      r.row.dataset.state = s.state;
      s.engines.forEach((e, k) => {
        r.fills[k].style.transform = `scaleX(${clamp(e.hp / e.maxHp, 0, 1)})`;
        r.engs[k].dataset.state = e.state;
      });
    });
    const alive = turrets.filter((t) => t.alive).length;
    this.e.turrets.textContent = `Gun nests active: ${alive} / ${turrets.length}`;
  }

  setObjective(t) {
    this.e.obj.innerHTML = t;
  }

  gauges({ speed, alt, throttle, heat, overheated, health }) {
    this.e.speed.textContent = Math.round(speed * 3.6);
    this.e.alt.textContent = Math.round(alt);
    this.e.thr.style.transform = `scaleX(${throttle})`;
    this.e.heat.style.transform = `scaleX(${clamp(heat, 0, 1)})`;
    this.e.heat.classList.toggle('over', overheated);
    this.e.hp.style.transform = `scaleX(${clamp(health / 100, 0, 1)})`;
    this.e.hp.classList.toggle('low', health < 35);
  }

  crosshair(x, y, visible) {
    this.e.cross.style.display = visible ? 'block' : 'none';
    this.e.cross.style.transform = `translate(${x}px, ${y}px)`;
  }

  steerCursor(x, y, visible) {
    this.e.steer.style.display = visible ? 'block' : 'none';
    if (visible) this.e.steer.style.transform = `translate(${x}px, ${y}px)`;
  }

  hit(kind = 'hit') {
    this.e.hitx.className = `hitx show ${kind}`;
    this.hitTimer = 0.12;
  }

  /** targets: [{x, y, on, hp, dist, label, angle, kind}] */
  targets(list) {
    // stagger labels of targets that sit close together on screen
    list.forEach((d, i) => {
      d.stack = 0;
      for (let j = 0; j < i; j++) if (Math.abs(list[j].x - d.x) < 140 && Math.abs(list[j].y - d.y) < 40) d.stack = Math.max(d.stack, list[j].stack + 1);
    });
    while (this.targetEls.length < list.length) {
      const t = el('div', 'tgt', '<div class="brk"></div><div class="lbl"></div><div class="tbar"><div></div></div><div class="arrow"></div>');
      this.e.targets.appendChild(t);
      this.targetEls.push({ root: t, lbl: t.querySelector('.lbl'), bar: t.querySelector('.tbar div'), arrow: t.querySelector('.arrow') });
    }
    this.targetEls.forEach((t, i) => {
      const d = list[i];
      if (!d) {
        t.root.style.display = 'none';
        return;
      }
      t.root.style.display = 'block';
      t.root.classList.toggle('off', !d.on);
      t.root.dataset.kind = d.kind || 'engine';
      t.root.style.transform = `translate(${d.x}px, ${d.y}px)`;
      t.lbl.textContent = d.on ? `${d.label} · ${d.dist < 1000 ? Math.round(d.dist) + ' m' : (d.dist / 1000).toFixed(1) + ' km'}` : `${Math.round(d.dist)} m`;
      t.bar.style.transform = `scaleX(${clamp(d.hp, 0, 1)})`;
      t.arrow.style.transform = `rotate(${d.angle}rad)`;
      const s = d.on ? clamp(2600 / Math.max(d.dist, 1), 0.6, 2.2) : 1;
      t.root.style.setProperty('--s', s.toFixed(2));
      t.root.style.setProperty('--stack', d.stack);
    });
  }

  radio(text, from = 'CONTROL', urgent = false) {
    this.radioQueue.push({ text, from, urgent });
  }

  warning(text) {
    this.e.warn.textContent = text || '';
    this.e.warn.style.display = text ? 'block' : 'none';
  }

  banner(text, sub = '', dur = 3.2) {
    this.e.banner.innerHTML = `<div>${text}</div>${sub ? `<small>${sub}</small>` : ''}`;
    this.e.banner.classList.add('show');
    this.bannerTimer = dur;
  }

  damageFlash(amount) {
    this.damage = Math.min(1, this.damage + amount);
  }

  setCameraLabel(t) {
    this.e.cam.textContent = t;
  }

  radar({ planePos, planeHeading, zep, engines, turrets, range = 2400, bullets }) {
    const g = this.rctx;
    const W = 200, C = 100;
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath();
    g.arc(C, C, 96, 0, Math.PI * 2);
    g.fillStyle = 'rgba(12,20,18,0.72)';
    g.fill();
    g.clip();
    g.strokeStyle = 'rgba(160,220,170,0.18)';
    g.lineWidth = 1;
    for (const r of [32, 64, 96]) { g.beginPath(); g.arc(C, C, r, 0, Math.PI * 2); g.stroke(); }
    g.beginPath(); g.moveTo(C, 4); g.lineTo(C, 196); g.moveTo(4, C); g.lineTo(196, C); g.stroke();
    const k = 96 / range;
    const ch = Math.cos(planeHeading), sh = Math.sin(planeHeading);
    const proj = (p) => {
      const dx = p.x - planePos.x, dz = p.z - planePos.z;
      // heading psi = atan2(fwd.x, fwd.z); aircraft right = (-cos psi, sin psi) in xz
      const fc = dx * sh + dz * ch;
      const rc = -dx * ch + dz * sh;
      return [C + rc * k, C - fc * k];
    };
    // airship outline
    const a = proj(zep.bow), b = proj(zep.stern);
    g.strokeStyle = 'rgba(210,225,215,0.85)';
    g.lineCap = 'round';
    g.lineWidth = Math.max(3, 54 * k);
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    for (const e of engines) {
      const p = proj(e.pos);
      g.fillStyle = e.state === 'disabled' ? '#555' : e.state === 'exposed' ? '#ffb347' : '#8fa39a';
      g.beginPath(); g.arc(p[0], p[1], e.state === 'exposed' ? 4 : 2.5, 0, Math.PI * 2); g.fill();
    }
    for (const t of turrets) {
      if (!t.alive) continue;
      const p = proj(t.pos);
      g.fillStyle = '#ff5a4a';
      g.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3);
    }
    g.restore();
    // own aircraft
    g.fillStyle = '#e8f5d0';
    g.beginPath(); g.moveTo(C, C - 7); g.lineTo(C + 5, C + 5); g.lineTo(C, C + 2); g.lineTo(C - 5, C + 5); g.closePath(); g.fill();
    g.fillStyle = 'rgba(200,230,200,0.6)';
    g.font = '10px ui-monospace, Menlo, monospace';
    g.fillText(`${(range / 1000).toFixed(1)} km`, 8, 196);
  }

  /**
   * Artificial horizon plus heading tape. bank: + = right wing down; pitch: nose elevation;
   * heading/bearing: atan2(x, z) in world space; limits: envelope in radians or null.
   */
  attitude({ bank, pitch, heading, bearing, limits, climb }) {
    const D = 180 / Math.PI;
    // ---- attitude indicator
    const g = this.actx;
    const W = 200, C = 100, R = 92;
    const ppd = 2.6; // pixels per degree of pitch
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath(); g.arc(C, C, R, 0, Math.PI * 2); g.clip();
    g.translate(C, C);
    g.rotate(-bank);
    g.translate(0, pitch * D * ppd);
    g.fillStyle = '#3b6a8c'; g.fillRect(-300, -600, 600, 600);
    g.fillStyle = '#5a3f26'; g.fillRect(-300, 0, 600, 600);
    g.strokeStyle = '#f4f1e6'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(-300, 0); g.lineTo(300, 0); g.stroke();
    g.font = '10px ui-monospace, Menlo, monospace';
    g.fillStyle = '#f4f1e6'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.lineWidth = 1.4;
    for (let p = -80; p <= 80; p += 10) {
      if (!p) continue;
      const y = -p * ppd;
      const w = p % 20 === 0 ? 30 : 16;
      g.beginPath(); g.moveTo(-w, y); g.lineTo(w, y); g.stroke();
      if (p % 20 === 0) { g.fillText(Math.abs(p), w + 4, y); }
    }
    if (limits) {
      g.strokeStyle = 'rgba(255,90,72,.85)'; g.setLineDash([4, 3]);
      for (const lim of [limits.up, limits.down]) {
        const y = -lim * D * ppd;
        g.beginPath(); g.moveTo(-44, y); g.lineTo(44, y); g.stroke();
      }
      g.setLineDash([]);
    }
    g.restore();
    // bank scale (fixed to the instrument, pointer rotates with the horizon)
    g.save();
    g.translate(C, C);
    g.strokeStyle = 'rgba(244,241,230,.9)'; g.lineWidth = 2;
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const r = (a - 90) / D;
      const len = a % 30 === 0 ? 11 : 6;
      g.beginPath(); g.moveTo(Math.cos(r) * (R - 2), Math.sin(r) * (R - 2)); g.lineTo(Math.cos(r) * (R - 2 - len), Math.sin(r) * (R - 2 - len)); g.stroke();
    }
    if (limits) {
      g.strokeStyle = '#ff5a48'; g.lineWidth = 4;
      for (const sgn of [-1, 1]) {
        const a0 = (sgn * limits.bank * D - 90) / D;
        g.beginPath(); g.arc(0, 0, R - 4, a0 - 0.05 * sgn, a0 + 0.12 * sgn, sgn < 0); g.stroke();
      }
    }
    // bank pointer
    g.rotate(-bank);
    const over = limits && Math.abs(bank) > limits.bank - 0.05;
    g.fillStyle = over ? '#ff5a48' : '#f2b35a';
    g.beginPath(); g.moveTo(0, -R + 14); g.lineTo(-6, -R + 25); g.lineTo(6, -R + 25); g.closePath(); g.fill();
    g.restore();
    // fixed aircraft symbol
    g.strokeStyle = '#f2b35a'; g.lineWidth = 3.5; g.lineCap = 'round';
    g.beginPath(); g.moveTo(C - 42, C); g.lineTo(C - 14, C); g.lineTo(C - 7, C + 7); g.moveTo(C + 42, C); g.lineTo(C + 14, C); g.lineTo(C + 7, C + 7); g.stroke();
    g.fillStyle = '#f2b35a'; g.beginPath(); g.arc(C, C, 3, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(242,179,90,.5)'; g.lineWidth = 1;
    g.beginPath(); g.arc(C, C, R, 0, Math.PI * 2); g.stroke();
    // readouts
    g.font = '600 11px ui-monospace, Menlo, monospace';
    g.fillStyle = 'rgba(10,14,17,.75)';
    g.fillRect(C - 52, W - 34, 104, 18);
    g.fillStyle = '#e9e4d6'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const vs = Math.round(climb || 0);
    g.fillText(`${Math.round(Math.abs(bank * D))}°${bank > 0.01 ? 'R' : bank < -0.01 ? 'L' : ''} ${pitch >= 0 ? '+' : ''}${Math.round(pitch * D)}° ${vs >= 0 ? '↑' : '↓'}${Math.abs(vs)}`, C, W - 25);

    // ---- heading tape
    const h = this.hctx;
    const TW = 420, TH = 44, TC = TW / 2;
    const ppdH = 3; // pixels per degree
    h.clearRect(0, 0, TW, TH);
    h.fillStyle = 'rgba(10,14,17,.62)';
    h.fillRect(0, 0, TW, 26);
    const hdg = ((heading * D) % 360 + 360) % 360;
    h.strokeStyle = 'rgba(233,228,214,.7)'; h.fillStyle = '#e9e4d6';
    h.font = '600 11px ui-monospace, Menlo, monospace'; h.textAlign = 'center'; h.textBaseline = 'top';
    h.lineWidth = 1;
    const span = TC / ppdH;
    for (let d = Math.ceil((hdg - span) / 5) * 5; d <= hdg + span; d += 5) {
      const x = TC + (d - hdg) * ppdH;
      const dd = ((d % 360) + 360) % 360;
      const major = dd % 30 === 0;
      h.beginPath(); h.moveTo(x, 26); h.lineTo(x, major ? 16 : 21); h.stroke();
      if (major) {
        const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[dd];
        h.fillStyle = card ? '#f2b35a' : '#e9e4d6';
        h.fillText(card || String(dd / 10).padStart(2, '0'), x, 3);
      }
    }
    // target bug: relative bearing, pinned to the tape edge when off-scale
    let rel = ((bearing - heading) * D + 540) % 360 - 180;
    const pinned = Math.abs(rel) > span - 4;
    const bx = TC + clamp(rel, -(span - 4), span - 4) * ppdH;
    h.fillStyle = '#ff9a40';
    h.beginPath();
    if (pinned) {
      const sgn = Math.sign(rel);
      h.moveTo(bx + sgn * 8, 34); h.lineTo(bx - sgn * 4, 28); h.lineTo(bx - sgn * 4, 40);
    } else {
      h.moveTo(bx, 27); h.lineTo(bx - 6, 37); h.lineTo(bx + 6, 37);
    }
    h.closePath(); h.fill();
    h.font = '600 9px ui-monospace, Menlo, monospace';
    if (pinned) { h.textAlign = rel > 0 ? 'right' : 'left'; h.fillText(`TGT ${Math.round(Math.abs(rel))}°`, rel > 0 ? bx - 8 : bx + 8, 30); }
    // lubber line
    h.fillStyle = '#f2b35a';
    h.fillRect(TC - 1, 0, 2, 26);
  }

  update(dt) {
    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      if (this.hitTimer <= 0) this.e.hitx.className = 'hitx';
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.e.banner.classList.remove('show');
    }
    this.radioTimer -= dt;
    if (this.radioTimer <= 0 && this.radioQueue.length) {
      const m = this.radioQueue.shift();
      const line = el('div', `line ${m.urgent ? 'urgent' : ''}`, `<b>${m.from}:</b> ${m.text}`);
      this.e.radio.appendChild(line);
      while (this.e.radio.children.length > 3) this.e.radio.firstChild.remove();
      setTimeout(() => line.classList.add('fade'), 7000);
      setTimeout(() => line.remove(), 8200);
      this.radioTimer = 1.4;
    }
    this.damage = Math.max(0, this.damage - dt * 1.2);
    this.e.flashhit.style.opacity = this.damage.toFixed(2);
  }

  setVignette(lowHealth) {
    this.e.vig.style.opacity = lowHealth.toFixed(2);
  }

  clearRadio() {
    this.radioQueue.length = 0;
    this.e.radio.innerHTML = '';
  }

  // ---------- overlay screens
  screen(name, html, buttons = []) {
    this.closeScreens();
    const s = el('div', `screen screen-${name}`);
    s.innerHTML = `<div class="card">${html}<div class="btns"></div></div>`;
    const bw = s.querySelector('.btns');
    buttons.forEach((b, i) => {
      const btn = el('button', `btn ${i === 0 ? 'primary' : ''}`, b.label);
      btn.addEventListener('click', (e) => { e.stopPropagation(); b.action(); });
      bw.appendChild(btn);
    });
    this.root.parentElement.appendChild(s);
    this.screens[name] = s;
    requestAnimationFrame(() => s.classList.add('show'));
    const first = bw.querySelector('button');
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 50);
    return s;
  }

  closeScreens() {
    for (const k in this.screens) {
      this.screens[k].remove();
      delete this.screens[k];
    }
  }
}
