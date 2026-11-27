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
      flashhit: q('flashhit'), steer: q('steer'), hints: q('hints'), cam: q('cam'),
    };
    this.rctx = this.e.radar.getContext('2d');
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
