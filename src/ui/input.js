import { clamp } from '../core/utils.js';

/**
 * Unifies keyboard, mouse, gamepad and touch into one control state per frame.
 * Pitch convention follows flight sticks: push forward (W / up) = nose down,
 * unless the "invert" option is enabled.
 */
export class Input {
  constructor(dom) {
    this.dom = dom;
    this.keys = new Set();
    this.mouseFire = false;
    this.look = { yaw: 0, pitch: 0, active: false };
    this.zoom = 0;
    this.mouseSteer = false;
    this.invert = false;
    this.mouse = { x: 0, y: 0 };
    this.touch = { active: false, x: 0, y: 0, fire: false, thrUp: false, thrDown: false };
    this.handlers = {};
    this.pressed = new Set();

    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.pressed.add(e.code);
      this.handlers.key?.(e.code, e);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouseFire = false; });

    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      if (e.button === 0) this.mouseFire = true;
      if (e.button === 2) {
        this.look.active = true;
        this.look.sx = e.clientX;
        this.look.sy = e.clientY;
        this.look.by = this.look.yaw;
        this.look.bp = this.look.pitch;
      }
    });
    addEventListener('pointerup', (e) => {
      if (e.button === 0) this.mouseFire = false;
      if (e.button === 2) this.look.active = false;
    });
    addEventListener('pointermove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      if (this.look.active) {
        this.look.yaw = this.look.by - (e.clientX - this.look.sx) * 0.006;
        this.look.pitch = clamp(this.look.bp + (e.clientY - this.look.sy) * 0.005, -1.2, 1.2);
      }
    });
    dom.addEventListener('wheel', (e) => {
      this.zoom = clamp(this.zoom + Math.sign(e.deltaY) * 0.12, -0.5, 1.5);
    }, { passive: true });
  }

  on(name, fn) {
    this.handlers[name] = fn;
  }

  consume(code) {
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    return had;
  }

  endFrame() {
    this.pressed.clear();
  }

  read() {
    const k = (c) => this.keys.has(c);
    let pitch = 0, roll = 0, yaw = 0, throttle = 0;
    if (k('KeyW') || k('ArrowUp')) pitch -= 1;
    if (k('KeyS') || k('ArrowDown')) pitch += 1;
    if (k('KeyA') || k('ArrowLeft')) roll -= 1;
    if (k('KeyD') || k('ArrowRight')) roll += 1;
    if (k('KeyQ')) yaw -= 1;
    if (k('KeyE')) yaw += 1;
    if (k('ShiftLeft') || k('ShiftRight') || k('KeyR')) throttle += 1;
    if (k('KeyF') || k('ControlLeft')) throttle -= 1;
    let fire = k('Space') || this.mouseFire || this.touch.fire;
    const boost = false;

    // mouse steering: cursor offset from screen centre acts as a stick
    if (this.mouseSteer && !this.look.active) {
      const s = Math.min(innerWidth, innerHeight) * 0.32;
      const dx = (this.mouse.x - innerWidth / 2) / s;
      const dy = (this.mouse.y - innerHeight / 2) / s;
      const dz = (v) => (Math.abs(v) < 0.06 ? 0 : clamp(v - Math.sign(v) * 0.06, -1, 1));
      roll += dz(dx);
      pitch += dz(dy) * -1; // cursor above centre = nose up
    }

    // touch stick
    if (this.touch.active) {
      roll += this.touch.x;
      pitch += -this.touch.y;
    }
    if (this.touch.thrUp) throttle += 1;
    if (this.touch.thrDown) throttle -= 1;

    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
      roll += dz(gp.axes[0] || 0);
      pitch += dz(gp.axes[1] || 0); // stick forward (negative axis) = nose down
      if (gp.axes.length > 3) {
        const lx = dz(gp.axes[2] || 0), ly = dz(gp.axes[3] || 0);
        if (lx || ly) {
          this.look.yaw = -lx * 2.4;
          this.look.pitch = ly * 1.0;
          this.look.pad = true;
        } else if (this.look.pad) {
          this.look.yaw = this.look.pitch = 0;
          this.look.pad = false;
        }
      }
      if (gp.buttons[7]?.pressed || gp.buttons[0]?.pressed) fire = true;
      if (gp.buttons[5]?.pressed) yaw += 1;
      if (gp.buttons[4]?.pressed) yaw -= 1;
      if (gp.buttons[12]?.pressed) throttle += 1;
      if (gp.buttons[13]?.pressed || gp.buttons[6]?.pressed) throttle -= 1;
    }

    // keyboard W/S follow stick convention (W = nose down); "invert" flips it
    if (this.invert) pitch = -pitch;
    return {
      pitch: clamp(pitch, -1, 1),
      roll: clamp(roll, -1, 1),
      yaw: clamp(yaw, -1, 1),
      throttle: clamp(throttle, -1, 1),
      fire,
      boost,
    };
  }

  /** Builds the on-screen stick, fire and throttle buttons for touch / pointer-only play. */
  buildTouchUI(root) {
    const wrap = document.createElement('div');
    wrap.className = 'touch-ui';
    wrap.innerHTML = `
      <div class="stick" data-stick><div class="knob"></div></div>
      <button class="tbtn fire" data-fire aria-label="Fire guns">FIRE</button>
      <div class="thr-pad">
        <button class="tbtn small" data-up aria-label="Throttle up">THR +</button>
        <button class="tbtn small" data-down aria-label="Throttle down">THR −</button>
      </div>`;
    root.appendChild(wrap);
    const stick = wrap.querySelector('[data-stick]');
    const knob = stick.querySelector('.knob');
    let id = null;
    const move = (e) => {
      const r = stick.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const rad = r.width / 2;
      let dx = (e.clientX - cx) / rad, dy = (e.clientY - cy) / rad;
      const l = Math.hypot(dx, dy);
      if (l > 1) { dx /= l; dy /= l; }
      this.touch.x = dx;
      this.touch.y = -dy;
      knob.style.transform = `translate(${dx * rad * 0.6}px, ${dy * rad * 0.6}px)`;
    };
    stick.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      stick.setPointerCapture(id);
      this.touch.active = true;
      move(e);
      e.preventDefault();
    });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.touch.active = false;
      this.touch.x = this.touch.y = 0;
      knob.style.transform = '';
    };
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
    const hold = (sel, key) => {
      const b = wrap.querySelector(sel);
      b.addEventListener('pointerdown', (e) => { this.touch[key] = true; b.setPointerCapture(e.pointerId); e.preventDefault(); });
      const up = () => (this.touch[key] = false);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
    };
    hold('[data-fire]', 'fire');
    hold('[data-up]', 'thrUp');
    hold('[data-down]', 'thrDown');
    this.touchUI = wrap;
    return wrap;
  }
}
