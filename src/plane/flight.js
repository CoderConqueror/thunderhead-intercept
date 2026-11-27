import * as THREE from 'three';
import { clamp, damp, createNoise2D } from '../core/utils.js';

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/**
 * Arcade flight model tuned for a light rotary biplane: thrust/drag equilibrium around
 * 65 m/s at full throttle, energy trade on climbs and dives, a soft stall below ~27 m/s,
 * coordinated bank-to-turn, storm turbulence and an optional wing-levelling assist.
 */
export class FlightModel {
  constructor() {
    this.pos = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.velocity = new THREE.Vector3();
    this.speed = 55;
    this.throttle = 0.8;
    this.stall = 0;
    this.assist = true;
    // flight-envelope limits (realistic mode): no inverted flight, no loops
    this.envelope = true;
    this.limits = { bank: THREE.MathUtils.degToRad(70), up: THREE.MathUtils.degToRad(50), down: THREE.MathUtils.degToRad(-45) };
    this.elevation = 0;
    this.forward = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.bank = 0;
    this.noise = createNoise2D(31);
    this.t = 0;
    this.gForce = 1;
    this.turbulence = 1;
    this.smoothed = { pitch: 0, roll: 0, yaw: 0 };
  }

  reset(pos, lookAt) {
    this.pos.copy(pos);
    const m = new THREE.Matrix4().lookAt(lookAt, pos, Y); // object convention: +Z towards target
    this.quat.setFromRotationMatrix(m);
    this.speed = 58;
    this.throttle = 0.8;
    this.stall = 0;
    this._axes();
  }

  _axes() {
    this.forward.copy(Z).applyQuaternion(this.quat);
    this.up.copy(Y).applyQuaternion(this.quat);
    this.right.copy(X).applyQuaternion(this.quat).negate();
    // full-range bank (+ = right wing down), 180 deg when inverted
    this.bank = Math.atan2(-this.right.y, this.up.y);
    this.elevation = Math.asin(clamp(this.forward.y, -1, 1));
  }

  step(dt, input, wind) {
    this.t += dt;
    const s = this.smoothed;
    // control smoothing keeps keyboard input from feeling digital
    s.pitch = damp(s.pitch, input.pitch, 9, dt);
    s.roll = damp(s.roll, input.roll, 10, dt);
    s.yaw = damp(s.yaw, input.yaw, 6, dt);
    if (input.throttleSet !== undefined) this.throttle = input.throttleSet;
    this.throttle = clamp(this.throttle + (input.throttle || 0) * dt * 0.6, 0, 1);

    this._axes();
    // control authority grows with dynamic pressure: sluggish when slow, crisp at cruise
    const eff = clamp(this.speed / 50, 0.25, 1.15) * (1 - this.stall * 0.6);
    // rates sized for a light WW1-era biplane (~90 deg/s roll, ~50 deg/s pitch at cruise)
    let pitchRate = s.pitch * 0.95 * eff;
    let rollRate = s.roll * 1.6 * eff;
    const yawRate = s.yaw * 0.45 * eff;

    // wing-levelling assist when the stick is centred
    let assistRoll = 0;
    if (this.assist && Math.abs(input.roll) < 0.05 && Math.abs(this.bank) < 1.35 && this.up.y > 0) {
      assistRoll = -this.bank * 0.9;
    }

    // stall: nose falls through towards the velocity of gravity
    const stallSpeed = 27;
    this.stall = damp(this.stall, this.speed < stallSpeed ? 1 : 0, 3, dt);
    if (this.stall > 0.05) {
      pitchRate -= this.stall * 0.9 * Math.max(0, this.forward.y + 0.6);
    }

    // flight envelope: bank and pitch soften towards their limits, then push back
    const limited = this.envelope && !input.free;
    if (limited) {
      const L = this.limits;
      const bank = this.bank;
      const soft = 0.4; // radians over which authority fades before the limit
      if (rollRate * bank > 0) rollRate *= clamp((L.bank - Math.abs(bank)) / soft, 0, 1);
      if (Math.abs(bank) > L.bank) assistRoll -= (bank - Math.sign(bank) * L.bank) * 3.5;
      const cb = Math.max(0.3, Math.cos(bank));
      const el = this.elevation;
      // nose-up rate raises the nose by roughly pitchRate * cos(bank)
      if (pitchRate > 0 && el > 0) pitchRate *= clamp((L.up - el) / soft, 0, 1);
      if (pitchRate < 0 && el < 0) pitchRate *= clamp((el - L.down) / soft, 0, 1);
      if (el > L.up) pitchRate -= ((el - L.up) * 3) / cb;
      if (el < L.down) pitchRate += ((L.down - el) * 3) / cb;
    }

    // turbulence from the storm
    const n = this.noise;
    const tb = this.turbulence * (0.6 + this.speed / 120);
    const tp = (n.noise(this.t * 0.9, 1.3) - 0.5) * 0.22 * tb;
    const tr = (n.noise(this.t * 1.1, 7.1) - 0.5) * 0.35 * tb;
    const ty = (n.noise(this.t * 0.7, 3.7) - 0.5) * 0.1 * tb;

    // local-axis rotations: nose up = -X, roll right = +Z, yaw right = -Y
    _q.setFromAxisAngle(X, -(pitchRate + tp) * dt);
    this.quat.multiply(_q);
    _q.setFromAxisAngle(Z, (rollRate + assistRoll + tr) * dt);
    this.quat.multiply(_q);
    _q.setFromAxisAngle(Y, -(yawRate + ty) * dt);
    this.quat.multiply(_q);
    // coordinated turn: banking swings the heading around world up
    this._axes();
    const turn = this.right.y * 1.05 * clamp(this.speed / 50, 0.4, 1.2) * Math.max(0, this.up.y + 0.3);
    _q.setFromAxisAngle(Y, turn * dt);
    this.quat.premultiply(_q);
    this.quat.normalize();
    this._axes();

    // energy: thrust, drag, gravity along the flight path
    const thrust = this.throttle * 26.5 + (input.boost ? 9 : 0);
    const drag = 0.0062 * this.speed * this.speed;
    const gravity = 9.81 * this.forward.y;
    this.speed = clamp(this.speed + (thrust - drag - gravity) * dt, 8, 135);

    this.velocity.copy(this.forward).multiplyScalar(this.speed);
    // lift deficit when banked or slow makes the aircraft sink
    const liftLoss = (1 - Math.max(0, this.up.y)) * 5 + this.stall * 14;
    this.velocity.y -= liftLoss;
    if (wind) this.velocity.addScaledVector(wind, 0.35);
    this.velocity.y += (n.noise(this.t * 0.5, 11) - 0.5) * 5 * tb;
    this.pos.addScaledVector(this.velocity, dt);
    this.gForce = 1 + Math.abs(pitchRate) * this.speed / 9.81 * 0.5;
  }
}

/**
 * Simple pursuit autopilot: attacks a moving point, breaks off before collision,
 * stays clear of the sea, and fires only when the target is in the gun cone.
 */
export class Autopilot {
  constructor() {
    this.mode = 'attack';
    this.timer = 0;
    this.breakDir = new THREE.Vector3();
  }
  control(fm, target, targetVel, hullCheck) {
    const out = { pitch: 0, roll: 0, yaw: 0, fire: false, throttleSet: 0.9 };
    const toT = _v.copy(target).sub(fm.pos);
    const dist = toT.length();
    const lead = dist / 820;
    const aim = target.clone().addScaledVector(targetVel, lead);
    let desired = aim.sub(fm.pos).normalize();
    this.timer -= 1 / 60;
    if (this.mode === 'attack' && dist < 150) {
      this.mode = 'break';
      this.timer = 4.5;
      this.breakDir.copy(fm.forward).setY(0).normalize().applyAxisAngle(Y, Math.random() < 0.5 ? 1.2 : -1.2);
      this.breakDir.y = 0.25;
      this.breakDir.normalize();
    }
    if (this.mode === 'break') {
      desired = this.breakDir.clone();
      if (this.timer <= 0) this.mode = 'attack';
    }
    if (hullCheck && hullCheck(fm.pos.clone().addScaledVector(fm.forward, Math.min(160, fm.speed * 2.2)))) {
      desired = fm.up.clone().add(fm.forward.clone().multiplyScalar(0.2)).normalize();
      desired.y = Math.abs(desired.y) + 0.5;
    }
    if (fm.pos.y < 260) desired.y = Math.max(desired.y, 0.35);
    if (fm.pos.y > 1400) desired.y = Math.min(desired.y, -0.2);
    desired.normalize();
    const inv = fm.quat.clone().invert();
    const local = desired.clone().applyQuaternion(inv);
    const side = -local.x; // + means target is to the right
    const ahead = local.z;
    const targetBank = clamp(Math.atan2(side, Math.max(0.05, ahead + 0.4)) * 1.6, -1.25, 1.25);
    out.roll = clamp((targetBank - fm.bank) * 2.6, -1, 1);
    out.pitch = clamp(local.y * 4 + Math.abs(Math.sin(fm.bank)) * 0.35 * (ahead > 0 ? 1 : 0.4), -1, 1);
    if (ahead < 0) out.pitch = 1;
    out.yaw = clamp(side * 1.5, -1, 1) * 0.5;
    const ang = fm.forward.angleTo(target.clone().sub(fm.pos).normalize());
    out.fire = this.mode === 'attack' && dist < 520 && ang < 0.06;
    out.throttleSet = this.mode === 'attack' && dist < 400 ? 0.65 : 1;
    return out;
  }
}
