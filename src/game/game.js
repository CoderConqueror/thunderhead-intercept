import * as THREE from 'three';
import { clamp, damp, lerp, createNoise2D } from '../core/utils.js';
import { env } from '../core/env.js';

const SIM_DT = 1 / 60;
const BULLET_SPEED = 820;
const ENEMY_BULLET_SPEED = 540;
const CONVERGENCE = 210;
const PLAYER_RADIUS = 4.2;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function segSphere(p0, p1, center, r) {
  _a.subVectors(p1, p0);
  _b.subVectors(center, p0);
  const len2 = _a.lengthSq();
  const t = len2 > 0 ? clamp(_b.dot(_a) / len2, 0, 1) : 0;
  _c.copy(p0).addScaledVector(_a, t);
  return _c.distanceToSquared(center) <= r * r ? _c.clone() : null;
}

const RADIO = {
  intro: [
    ['Thunderhead-7, the airship <b>Leviathan</b> is inside the squall line and heading for the coast.', 'CONTROL'],
    ['Six engine cars in three sections. Her stern crew are cycling the <b>AFT</b> radiators. Their shutters are open.', 'CONTROL'],
    ['Put rounds into the glowing radiators. Armoured cars will just bounce your fire.', 'CONTROL'],
  ],
  engineDown: ['Engine car burning! Good shooting, Seven.', 'That one is finished: prop is windmilling.', 'Scratch one engine. She is losing way.', 'Direct hit on the radiator block!'],
  sectionDown: {
    0: 'AFT section is dead. They are opening the <b>MIDSHIP</b> shutters to keep headway.',
    1: 'MIDSHIP cars silenced. Only the <b>FORWARD</b> pair is driving her now.',
  },
  lowHp: 'You are trailing smoke, Seven! Break off past 1 km and nurse her back.',
  spotted: 'Searchlight has you! Jink out of the beam!',
  armour: 'Those cars are still shuttered. Work the highlighted section.',
};

export class Game {
  constructor(deps) {
    Object.assign(this, deps);
    this.state = 'title';
    this.bullets = [];
    this.lookAt = new THREE.Vector3();
    this.camOffset = new THREE.Vector3(0, 4, -15);
    this.camUp = new THREE.Vector3(0, 1, 0);
    this.horizonLock = true;
    this.camMode = deps.params.cam || 'chase';
    this.shake = 0;
    this.noise = createNoise2D(77);
    this.time = 0;
    this.acc = 0;
    this.attractAngle = 0;
    this.cine = { timer: 0, pos: new THREE.Vector3() };
    this.lights = deps.lights;
    this.messageCooldown = {};
    this.stats = {};
    this.flags = {};
    this.health = 100;
    this.heat = 0;
    this.overheated = false;
    this.gunTimer = 0;
    this.gunIdx = 0;
    this.alive = true;
    this.deathTimer = 0;
    this.finaleTimer = 0;
    this.tmpV = new THREE.Vector3();
    this.planeVel = new THREE.Vector3();
    this.checkpoint = null;
    this.autopilotOn = !!deps.params.autopilot;
    this.god = !!deps.params.god;
    this.timescale = deps.params.timescale || 1;
    this._resetZeppelin();
    this._placePlayer(true);
  }

  // ---------------------------------------------------------------- setup
  _resetZeppelin(keep = null) {
    const z = this.zep;
    z.crippled = 0;
    z.altitude = 720;
    z.setPathAngle(0);
    z.speed = z.targetSpeed = 24;
    for (const e of z.engines) {
      e.hp = e.maxHp;
      e.state = 'armoured';
      e.tilt = 0;
      e.mount.rotation.x = 0;
      e.louvreOpen = 0;
    }
    for (const t of z.turrets) {
      t.alive = true;
      t.hp = t.maxHp;
      t.pitch.rotation.z = 0;
      t.cooldown = 1 + Math.random() * 2;
    }
    z.sections.forEach((s) => (s.state = 'armoured'));
    if (keep) {
      // restore a checkpoint (engines that were already destroyed stay destroyed)
      z.pathAngle = keep.pathAngle;
      keep.engines.forEach((st, i) => {
        const e = z.engines[i];
        e.hp = st.hp;
        e.state = st.state;
        if (st.state === 'disabled') e.tilt = 0.12;
      });
      keep.turrets.forEach((alive, i) => (z.turrets[i].alive = alive));
      keep.sections.forEach((st, i) => (z.sections[i].state = st));
    }
    this._updateZepSpeed();
  }

  _placePlayer(initial = false) {
    const z = this.zep;
    z.group.updateMatrixWorld(true);
    const f = z.forward(new THREE.Vector3());
    const right = new THREE.Vector3().crossVectors(f, UP).normalize();
    const p = z.group.position.clone().addScaledVector(f, initial ? -1100 : -900).addScaledVector(right, 420).add(new THREE.Vector3(0, 120, 0));
    const look = z.group.position.clone().addScaledVector(f, -60);
    this.fm.reset(p, look);
    this.camOffset.set(0, 4, -15).applyQuaternion(this.fm.quat);
    this.plane.root.visible = true;
  }

  _currentSection() {
    return this.zep.sections.findIndex((s) => s.state !== 'disabled');
  }

  _updateZepSpeed() {
    const alive = this.zep.engines.filter((e) => e.state !== 'disabled').length;
    this.zep.targetSpeed = 6 + alive * 3;
  }

  start({ fromCheckpoint = false } = {}) {
    this.hud.closeScreens();
    this.hud.clearRadio();
    this.fx.smoke.clear();
    this.fx.fire.clear();
    this.fx.debris.clear();
    this.bullets.length = 0;
    if (fromCheckpoint && this.checkpoint) this._resetZeppelin(this.checkpoint);
    else {
      this._resetZeppelin();
      this.stats = { time: 0, shots: 0, hits: 0, taken: 0, turrets: 0, sorties: 1 };
      const skip = this.params.section || 0;
      for (let s = 0; s < Math.min(skip, 3); s++) {
        for (const e of this.zep.sections[s].engines) { e.hp = 0; e.state = 'disabled'; e.tilt = 0.12; }
        this.zep.sections[s].state = 'disabled';
      }
    }
    if (fromCheckpoint) this.stats.sorties++;
    this._placePlayer(!fromCheckpoint);
    this.health = 100;
    this.heat = 0;
    this.overheated = false;
    this.alive = true;
    this.deathTimer = 0;
    this.finaleTimer = 0;
    this.flags = {};
    this.state = 'playing';
    this.hud.setVisible(true);
    const cur = this._currentSection();
    if (cur >= 0) {
      this.zep.setSectionState(cur, 'exposed');
      if (!fromCheckpoint && cur === 0) RADIO.intro.forEach(([t, f]) => this.hud.radio(t, f));
      else this.hud.radio(`Back in the fight. The <b>${this.zep.sections[cur].name}</b> shutters are open.`, 'CONTROL');
      this.hud.banner('INTERCEPT', `Disable the ${this.zep.sections[cur].name} engine cars`);
    } else {
      this._beginFinale();
    }
    this._updateZepSpeed();
    this._objective();
    this.audio.start();
  }

  _objective() {
    const i = this._currentSection();
    if (i < 0) {
      this.hud.setObjective('The Leviathan is crippled');
      return;
    }
    const s = this.zep.sections[i];
    const left = s.engines.filter((e) => e.state !== 'disabled').length;
    this.hud.setObjective(`Disable the <b>${s.name}</b> engine cars <span class="count">${left} remaining</span>`);
  }

  _saveCheckpoint() {
    const z = this.zep;
    this.checkpoint = {
      pathAngle: z.pathAngle,
      engines: z.engines.map((e) => ({ hp: e.state === 'disabled' ? 0 : e.hp, state: e.state === 'disabled' ? 'disabled' : 'armoured' })),
      turrets: z.turrets.map((t) => t.alive),
      sections: z.sections.map((s) => (s.state === 'disabled' ? 'disabled' : 'armoured')),
    };
  }

  // ---------------------------------------------------------------- loop
  frame(dt) {
    this.acc += Math.min(dt, 0.1) * this.timescale;
    let steps = 0;
    const maxSteps = Math.max(4, Math.ceil(this.timescale * 4));
    while (this.acc >= SIM_DT && steps < maxSteps) {
      this.step(SIM_DT);
      this.acc -= SIM_DT;
      steps++;
    }
    if (steps === maxSteps) this.acc = 0;
    const vdt = dt * this.timescale;
    this.fx.smoke.update(vdt, env.uWind.value);
    this.fx.fire.update(vdt, null);
    this.fx.debris.update(vdt, (p) => this.fx.smoke.emit({ pos: p, vel: _a.set(0, 2, 0), life: 2.5, size: 2, size1: 9, color: [0.1, 0.1, 0.1, 0.6], color1: [0.2, 0.2, 0.2, 0] }));
    this._updateCamera(dt);
    this._renderBullets();
    this._updateHud(dt);
    for (const l of this.lights) {
      l.userData.life -= vdt;
      l.intensity = Math.max(0, l.userData.life / l.userData.max) ** 2 * l.userData.peak;
    }
  }

  step(dt) {
    this.time += dt;
    const z = this.zep;
    const fm = this.fm;
    const playing = this.state === 'playing';
    const flying = playing || this.state === 'finale' || this.state === 'free' || this.state === 'title';

    // --- pilot input
    let input = { pitch: 0, roll: 0, yaw: 0, throttle: 0, fire: false };
    if (this.state === 'title' || this.autopilotOn) {
      const tgt = this._autoTarget();
      input = this.autopilot.control(fm, tgt.pos, z.velocity, (p) => z.insideHull(z.toLocal(p, _b), 30));
    } else if (playing || this.state === 'free') {
      input = this.input.read();
    }
    if (this.state === 'finale') {
      input = { pitch: clamp((900 - fm.pos.y) * 0.01, -0.4, 0.4) + 0.15, roll: clamp((0.45 - fm.bank) * 2, -1, 1), yaw: 0, throttleSet: 0.7, fire: false };
    }
    if (!this.alive) input = { pitch: -0.3, roll: 0.8, yaw: 0.3, throttle: -1, fire: false, free: true };
    this.lastInput = input;

    if (flying || this.state === 'dying') {
      fm.turbulence = 1 + z.crippled * 0.5;
      fm.step(dt, input, env.uWind.value);
    }
    z.update(dt, { fx: this.fx, playerPos: playing ? fm.pos : null });

    // --- guns
    this.gunTimer -= dt;
    this.heat = Math.max(0, this.heat - dt * (this.overheated ? 0.45 : 0.3));
    if (this.overheated && this.heat < 0.3) this.overheated = false;
    if (input.fire && this.alive && !this.overheated && this.gunTimer <= 0 && this.state !== 'finale') this._firePlayer();

    // --- enemy gunners
    if (playing) this._updateTurrets(dt);

    // --- projectiles
    this._updateBullets(dt);

    // --- hazards
    if ((playing || this.state === 'free') && this.alive) {
      if (fm.pos.y < 3) this._crash('You ditched into the storm sea.');
      else if (z.insideHull(z.toLocal(fm.pos, _b), 3)) this._crash('You collided with the Leviathan.');
      // regeneration when well clear of the airship
      const dist = fm.pos.distanceTo(z.group.position);
      this.sinceHit = (this.sinceHit || 0) + dt;
      if (this.health < 100 && this.sinceHit > 5) this.health = Math.min(100, this.health + dt * (dist > 1000 ? 6 : 0.8));
      if (dist > 4200) {
        this.flags.boundary = true;
      } else this.flags.boundary = false;
      if (this.flags.boundary) {
        // gently steer back into the storm cell
        const back = z.group.position.clone().sub(fm.pos).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(fm.forward, back);
        fm.quat.slerp(q.multiply(fm.quat), dt * 0.4);
      }
    }
    if (this.state === 'dying' || (!this.alive && this.state !== 'failed')) {
      this.deathTimer += dt;
      if (Math.random() < 0.6) this._planeFireFx();
      if (fm.pos.y < 3 || this.deathTimer > 4.5) this._fail('Your aircraft went down in flames.');
    }

    // --- finale progression
    if (this.state === 'finale') {
      this.finaleTimer += dt;
      z.crippled = Math.min(1, this.finaleTimer / 9);
      if (Math.random() < dt * 2.2 && this.finaleTimer < 9) {
        const x = (Math.random() - 0.5) * 260;
        const p = z.body.localToWorld(new THREE.Vector3(x, (Math.random() - 0.5) * 30, (Math.random() < 0.5 ? -1 : 1) * 22));
        this._explosion(p, 0.6);
      }
      if (this.finaleTimer > 10 && !this.flags.completeShown) this._complete();
    }
    if (playing) this.stats.time += dt;

    // atmospheric drama: occasional strike right beside the airship
    this.flags.closeStrike = (this.flags.closeStrike ?? 25) - dt;
    if (this.flags.closeStrike <= 0) {
      this.lightning.strike(z.group.position, { dist: 380 + Math.random() * 500 });
      this.flags.closeStrike = 30 + Math.random() * 30;
    }
  }

  _autoTarget() {
    const z = this.zep;
    const cur = this._currentSection();
    let best = null;
    if (cur >= 0) {
      for (const e of z.sections[cur].engines) {
        if (e.state === 'disabled') continue;
        const d = e.worldPos.distanceTo(this.fm.pos);
        if (!best || d < best.d) best = { pos: e.worldPos, d };
      }
    }
    if (!best) best = { pos: z.group.position.clone().add(new THREE.Vector3(0, 120, 0)), d: 0 };
    if (this.state === 'title') {
      // keep the demo pilot away from the hull: aim slightly outboard
      return { pos: best.pos.clone().add(new THREE.Vector3(0, -15, 0)) };
    }
    return best;
  }

  // ---------------------------------------------------------------- weapons
  _firePlayer() {
    const fm = this.fm;
    this.gunTimer = 1 / 16;
    this.gunIdx ^= 1;
    const muzzle = this.plane.guns[this.gunIdx].getWorldPosition(new THREE.Vector3());
    const conv = fm.pos.clone().addScaledVector(fm.forward, CONVERGENCE);
    const dir = conv.sub(muzzle).normalize();
    dir.x += (Math.random() - 0.5) * 0.006;
    dir.y += (Math.random() - 0.5) * 0.006;
    dir.z += (Math.random() - 0.5) * 0.006;
    dir.normalize();
    const vel = dir.multiplyScalar(BULLET_SPEED).add(fm.velocity);
    this.bullets.push({ pos: muzzle.clone(), prev: muzzle.clone(), vel, life: 1.4, owner: 'player', tracer: true, demo: this.state === 'title' });
    this.heat += 0.028;
    if (this.heat >= 1) {
      this.overheated = true;
      this.hud.radio('Guns overheated! Ease off the trigger.', 'GUNS', true);
    }
    if (this.state !== 'title') this.stats.shots++;
    this.fx.fire.emit({ pos: muzzle, vel: fm.velocity, life: 0.06, size: 0.9, size1: 0.4, color: [1, 0.85, 0.5, 1], color1: [1, 0.5, 0.1, 0] });
    if (this.state !== 'title') this.audio.gun();
  }

  _updateTurrets(dt) {
    const z = this.zep;
    const target = this.fm.pos;
    const spotted = z.spotted > 0;
    if (spotted && !this.flags.spottedMsg) {
      this.flags.spottedMsg = true;
      this.hud.radio(RADIO.spotted, 'CONTROL', true);
    }
    for (const t of z.turrets) {
      t.root.getWorldPosition(t.worldPos);
      if (!t.alive) {
        if (Math.random() < dt * 6) this.fx.smoke.emit({ pos: t.worldPos, vel: _a.set(0, 3, 0), life: 3, size: 2, size1: 10, color: [0.12, 0.12, 0.12, 0.5], color1: [0.2, 0.2, 0.2, 0] });
        continue;
      }
      const local = t.root.worldToLocal(target.clone());
      local.y -= t.yaw.position.y + t.pitch.position.y;
      const dist = local.length();
      const yaw = Math.atan2(local.x, local.z);
      const pitch = Math.atan2(local.y, Math.hypot(local.x, local.z));
      const dy = Math.atan2(Math.sin(yaw - t.aimYaw), Math.cos(yaw - t.aimYaw));
      t.aimYaw += clamp(dy, -2.2 * dt, 2.2 * dt);
      t.aimPitch += clamp(clamp(pitch, -0.25, 1.4) - t.aimPitch, -1.6 * dt, 1.6 * dt);
      t.yaw.rotation.y = t.aimYaw;
      t.pitch.rotation.x = -t.aimPitch;
      t.cooldown -= dt;
      if (dist > 700 || pitch < -0.3 || Math.abs(dy) > 0.25) {
        t.burst = 0;
        continue;
      }
      if (t.burst <= 0 && t.cooldown <= 0) {
        const muzzle = t.muzzle.getWorldPosition(new THREE.Vector3());
        if (z.segmentBlocked(muzzle, target)) {
          t.cooldown = 0.5;
          continue;
        }
        t.burst = 0.7 + Math.random() * 0.6;
        t.shotTimer = 0;
      }
      if (t.burst > 0) {
        t.burst -= dt;
        t.shotTimer -= dt;
        if (t.shotTimer <= 0) {
          t.shotTimer = 0.15;
          const muzzle = t.muzzle.getWorldPosition(new THREE.Vector3());
          // lead the target, then scatter
          const tof = muzzle.distanceTo(target) / ENEMY_BULLET_SPEED;
          const aim = target.clone().addScaledVector(this.fm.velocity, tof * 0.85);
          const dir = aim.sub(muzzle).normalize();
          const sections = z.sections.filter((s) => s.state === 'disabled').length;
          const spread = (0.095 + dist / 7000) * (spotted ? 0.65 : 1) * (1 - sections * 0.06);
          dir.x += (Math.random() - 0.5) * spread;
          dir.y += (Math.random() - 0.5) * spread;
          dir.z += (Math.random() - 0.5) * spread;
          dir.normalize();
          this.bullets.push({ pos: muzzle.clone(), prev: muzzle.clone(), vel: dir.multiplyScalar(ENEMY_BULLET_SPEED).add(z.velocity), life: 1.9, owner: 'enemy', tracer: true });
          this.fx.fire.emit({ pos: muzzle, life: 0.07, size: 1.4, size1: 0.6, color: [1, 0.7, 0.35, 1], color1: [1, 0.4, 0.1, 0] });
          this.audio.enemyGun(dist);
        }
        if (t.burst <= 0) t.cooldown = (spotted ? 1.1 : 1.9) + Math.random() * 1.8;
      }
    }
  }

  _updateBullets(dt) {
    const z = this.zep;
    const fm = this.fm;
    const keep = [];
    for (const b of this.bullets) {
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;
      let dead = b.life <= 0 || b.pos.y < 0;
      if (b.pos.y < 0 && b.pos.y > -5) this.fx.smoke.emit({ pos: b.pos, vel: _a.set(0, 6, 0), life: 0.8, size: 1.2, size1: 4, color: [0.7, 0.75, 0.78, 0.6], color1: [0.7, 0.75, 0.78, 0] });
      if (!dead && b.owner === 'player') dead = this._playerBulletHits(b);
      else if (!dead && b.owner === 'enemy' && this.alive && this.state === 'playing') {
        const hit = segSphere(b.prev, b.pos, fm.pos, PLAYER_RADIUS);
        if (hit) {
          dead = true;
          this._playerDamaged(z.spotted ? 2.9 : 2.2, hit);
        }
      }
      if (!dead) keep.push(b);
    }
    this.bullets = keep;
  }

  _playerBulletHits(b) {
    const z = this.zep;
    // engine cars first (they sit outside the hull)
    for (const e of z.engines) {
      const hit = segSphere(b.prev, b.pos, e.worldPos, e.radius);
      if (!hit) continue;
      if (b.demo) {
        this._sparks(hit, 4);
        return true;
      }
      if (e.state === 'exposed') {
        e.hp -= 2.3;
        e.hitFlash = 1;
        this.stats.hits++;
        this._sparks(hit, 7, true);
        this.hud.hit('hit');
        this.audio.hit(true);
        if (e.hp <= 0) this._engineDestroyed(e);
      } else if (e.state === 'armoured') {
        this._sparks(hit, 5);
        this.hud.hit('armour');
        this._throttled('armour', 5, () => this.hud.radio(RADIO.armour, 'CONTROL'));
        if (Math.random() < 0.3) this.audio.ricochet();
      } else {
        this._sparks(hit, 3);
      }
      return true;
    }
    for (const t of z.turrets) {
      if (!t.alive) continue;
      const hit = segSphere(b.prev, b.pos, t.worldPos, t.radius);
      if (!hit) continue;
      this._sparks(hit, 5, true);
      if (b.demo) return true;
      t.hp -= 3;
      this.stats.hits++;
      this.hud.hit('hit');
      this.audio.hit(true);
      if (t.hp <= 0) {
        t.alive = false;
        t.pitch.rotation.x = 0.6;
        t.yaw.rotation.y += 0.8;
        this.stats.turrets++;
        this._explosion(t.worldPos, 0.35);
        this.hud.radio('Gun nest silenced.', 'THUNDERHEAD-7');
      }
      return true;
    }
    // hull: the bullet tears through doped fabric, puffing debris
    const local = z.toLocal(b.pos, _b);
    if (z.insideHull(local, 0)) {
      if (Math.random() < 0.5) {
        this.fx.smoke.emit({ pos: b.pos, vel: z.velocity, life: 1.2, size: 1, size1: 3.5, color: [0.65, 0.66, 0.66, 0.5], color1: [0.5, 0.5, 0.5, 0] });
        if (!b.demo && Math.random() < 0.1) this.audio.hit(false);
      }
      return true;
    }
    return false;
  }

  _sparks(p, n, hot = false) {
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 40, Math.random() * 30, (Math.random() - 0.5) * 40).add(this.zep.velocity);
      this.fx.fire.emit({ pos: p, vel: v, life: 0.25 + Math.random() * 0.3, size: hot ? 0.6 : 0.4, size1: 0.1, color: [1, 0.9, 0.6, 1], color1: [1, 0.4, 0.1, 0], drag: 2 });
    }
  }

  _engineDestroyed(e) {
    e.hp = 0;
    e.state = 'disabled';
    this._explosion(e.worldPos, 1);
    for (let i = 0; i < 14; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 50, Math.random() * 30 - 5, (Math.random() - 0.5) * 50).add(this.zep.velocity);
      this.fx.debris.spawn(e.worldPos, v, 1.2);
    }
    this.hud.radio(RADIO.engineDown[Math.floor(Math.random() * RADIO.engineDown.length)], 'CONTROL');
    this.hud.banner(`${e.side} ${this.zep.sections[e.section].name} ENGINE DISABLED`, '', 2.4);
    this._updateZepSpeed();
    const s = this.zep.sections[e.section];
    if (s.engines.every((x) => x.state === 'disabled')) {
      s.state = 'disabled';
      const next = this._currentSection();
      if (next >= 0) {
        this._saveCheckpoint();
        this.hud.radio(RADIO.sectionDown[e.section], 'CONTROL');
        this.hud.banner(`${s.name} SECTION DISABLED`, `The ${this.zep.sections[next].name} shutters are opening`, 3.5);
        setTimeout(() => {
          if (this.state === 'playing') {
            this.zep.setSectionState(next, 'exposed');
            this._objective();
          }
        }, 2500);
      } else {
        this._beginFinale();
      }
    }
    this._objective();
  }

  _explosion(p, scale = 1) {
    const zv = this.zep.velocity;
    for (let i = 0; i < 40 * scale; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(10 + Math.random() * 35 * scale).add(zv);
      this.fx.fire.emit({ pos: p, vel: v, life: 0.5 + Math.random() * 0.8, size: 5 * scale, size1: 12 * scale, color: [1, 0.85, 0.45, 1], color1: [0.8, 0.15, 0.02, 0], drag: 2.5 });
    }
    for (let i = 0; i < 18 * scale; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).multiplyScalar(30 * scale).add(zv);
      this.fx.smoke.emit({ pos: p, vel: v, life: 4 + Math.random() * 3, size: 8 * scale, size1: 34 * scale, color: [0.08, 0.07, 0.07, 0.85], color1: [0.2, 0.2, 0.21, 0], drag: 0.9, buoyancy: 2 });
    }
    const l = this.lights.find((x) => x.userData.life <= 0) || this.lights[0];
    l.position.copy(p);
    l.userData.life = l.userData.max = 0.9;
    l.userData.peak = 900 * scale;
    this.shake = Math.max(this.shake, clamp(1 - p.distanceTo(this.camera.position) / 900, 0, 1) * scale);
    this.audio.explosion(p.distanceTo(this.camera.position), scale > 0.5);
  }

  _planeFireFx() {
    const p = this.plane.exhaust.getWorldPosition(new THREE.Vector3());
    this.fx.fire.emit({ pos: p, vel: this.fm.velocity.clone().multiplyScalar(0.7), life: 0.4, size: 1.2, size1: 2.5, color: [1, 0.7, 0.3, 1], color1: [0.8, 0.2, 0.05, 0], drag: 2 });
    this.fx.smoke.emit({ pos: p, vel: this.fm.velocity.clone().multiplyScalar(0.5), life: 3, size: 1.5, size1: 9, color: [0.06, 0.06, 0.06, 0.8], color1: [0.2, 0.2, 0.2, 0], drag: 1.5 });
  }

  _playerDamaged(amount, at) {
    if (this.god) return;
    this.health -= amount;
    this.sinceHit = 0;
    this.stats.taken += amount;
    this.hud.damageFlash(0.35);
    this.shake = Math.max(this.shake, 0.35);
    this.audio.damage();
    this._sparks(at, 4);
    if (this.health < 35 && !this.flags.lowHp) {
      this.flags.lowHp = true;
      this.hud.radio(RADIO.lowHp, 'CONTROL', true);
    }
    if (this.health > 50) this.flags.lowHp = false;
    if (this.health <= 0 && this.alive) {
      this.alive = false;
      this.state = 'dying';
      this.hud.radio('Mayday! Seven is going down!', 'THUNDERHEAD-7', true);
    }
  }

  _crash(msg) {
    if (this.god) {
      // keep demo / test runs going: bounce off instead
      this.fm.pos.y = Math.max(this.fm.pos.y, 10);
      return;
    }
    this.alive = false;
    this._explosion(this.fm.pos.clone(), 0.5);
    this.plane.root.visible = false;
    this._fail(msg);
  }

  _fail(msg) {
    if (this.state === 'failed') return;
    this.state = 'failed';
    this.plane.root.visible = false;
    this.hud.setVisible(false);
    setTimeout(() => {
      this.hud.screen('failed', `<h2>Shot down</h2><p>${msg}</p><p class="muted">Engines disabled: ${this.zep.engines.filter((e) => e.state === 'disabled').length} / 6. The Leviathan keeps the damage you dealt if you relaunch from the checkpoint.</p>`, [
        { label: 'Relaunch', action: () => this.start({ fromCheckpoint: true }) },
        { label: 'Restart mission', action: () => { this.checkpoint = null; this.start(); } },
      ]);
    }, 1400);
    this._saveCheckpoint();
  }

  _beginFinale() {
    this.state = 'finale';
    this.finaleTimer = 0;
    this.cine.timer = 0;
    this.hud.banner('LEVIATHAN CRIPPLED', 'All six engine cars are out', 5);
    this.hud.radio("That's the last of them! She's adrift and losing height. Magnificent work, Seven.", 'CONTROL');
    this.zep.targetSpeed = 2;
  }

  _complete() {
    this.flags.completeShown = true;
    this.state = 'complete';
    const s = this.stats;
    const acc = s.shots ? Math.round((s.hits / s.shots) * 100) : 0;
    const mm = Math.floor(s.time / 60), ss = Math.floor(s.time % 60).toString().padStart(2, '0');
    this.hud.setVisible(false);
    this.hud.screen('complete', `<div class="kicker">MISSION COMPLETE</div><h2>The Leviathan is adrift</h2>
      <div class="stats">
        <div><b>${mm}:${ss}</b><span>time</span></div>
        <div><b>${acc}%</b><span>accuracy</span></div>
        <div><b>${s.turrets}</b><span>gun nests</span></div>
        <div><b>${Math.round(s.taken)}</b><span>damage taken</span></div>
        <div><b>${s.sorties}</b><span>sorties</span></div>
      </div>`, [
      { label: 'Fly again', action: () => { this.checkpoint = null; this.start(); } },
      { label: 'Free flight', action: () => { this.hud.closeScreens(); this.hud.setVisible(true); this.state = 'free'; } },
    ]);
  }

  _throttled(key, sec, fn) {
    const now = this.time;
    if ((this.messageCooldown[key] ?? -1e9) + sec < now) {
      this.messageCooldown[key] = now;
      fn();
    }
  }

  // ---------------------------------------------------------------- camera
  _updateCamera(dt) {
    const cam = this.camera;
    const fm = this.fm;
    const z = this.zep;
    const look = this.input.look;
    if (!look.active && !look.pad) {
      look.yaw = damp(look.yaw, 0, 3, dt);
      look.pitch = damp(look.pitch, 0, 3, dt);
    }
    this.plane.root.position.copy(fm.pos);
    this.plane.root.quaternion.copy(fm.quat);
    this.plane.root.updateMatrixWorld(true);
    const li = this.lastInput || {};
    this.plane.update(dt, { rpm: this.alive ? fm.throttle : 0.1, pitch: li.pitch || 0, roll: li.roll || 0, yaw: li.yaw || 0, speed: fm.speed, damage: 1 - this.health / 100 });

    let mode = this.camMode;
    if (this.state === 'title') mode = 'attract';
    else if (this.state === 'finale' || this.state === 'complete') mode = 'finale';
    else if (this.state === 'failed') mode = 'hold';
    else if (this.input.keys.has('KeyT') && this._currentSection() >= 0) mode = 'target';
    this.activeCam = mode;
    this.plane.pilot.visible = this.plane.scarf.visible = mode !== 'cockpit';
    let fov = 68 + clamp((fm.speed - 50) * 0.18, -6, 10);
    cam.near = mode === 'cockpit' ? 0.12 : 0.6;

    if (mode === 'chase' || mode === 'target') {
      // portrait screens have a narrow horizontal FOV, so pull the chase camera back
      const dist = 14 * (1 + this.input.zoom) * Math.max(1, Math.pow(1 / cam.aspect, 0.7));
      let desired;
      let lookPt;
      if (mode === 'target') {
        const tgt = this._autoTarget().pos;
        const dir = tgt.clone().sub(fm.pos).normalize();
        desired = dir.clone().multiplyScalar(-dist * 1.2).add(new THREE.Vector3(0, 4.5, 0));
        lookPt = tgt.clone().lerp(fm.pos, 0.25);
      } else {
        const back = fm.forward.clone().negate();
        back.applyAxisAngle(fm.up, look.yaw);
        const side = new THREE.Vector3().crossVectors(back, fm.up).normalize();
        back.applyAxisAngle(side, -look.pitch);
        desired = back.multiplyScalar(dist).addScaledVector(fm.up, 3.4 * (1 + this.input.zoom * 0.5));
        const lookDir = fm.forward.clone().applyAxisAngle(fm.up, look.yaw);
        lookPt = fm.pos.clone().addScaledVector(lookDir, 22).addScaledVector(fm.up, 1.5);
      }
      this.camOffset.x = damp(this.camOffset.x, desired.x, 7, dt);
      this.camOffset.y = damp(this.camOffset.y, desired.y, 7, dt);
      this.camOffset.z = damp(this.camOffset.z, desired.z, 7, dt);
      cam.position.copy(fm.pos).add(this.camOffset);
      const upT = new THREE.Vector3().copy(UP).lerp(fm.up, this.horizonLock ? 0.22 : 0.6).normalize();
      this.camUp.lerp(upT, 1 - Math.exp(-6 * dt)).normalize();
      cam.up.copy(this.camUp);
      this.lookAt.lerp(lookPt, 1 - Math.exp(-14 * dt));
      cam.lookAt(this.lookAt);
    } else if (mode === 'cockpit') {
      cam.position.copy(fm.pos).add(new THREE.Vector3(0, 1.08, -0.66).applyQuaternion(fm.quat));
      cam.quaternion.copy(fm.quat).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-look.pitch * 0.8 - 0.05, Math.PI + look.yaw, 0, 'YXZ')));
      cam.up.copy(fm.up);
      fov = 75;
    } else if (mode === 'cinematic') {
      this.cine.timer -= dt;
      if (this.cine.timer <= 0 || this.cine.pos.distanceTo(fm.pos) > 900) {
        this.cine.timer = 6;
        this.cine.pos.copy(fm.pos).addScaledVector(fm.forward, 220 + Math.random() * 120).add(new THREE.Vector3((Math.random() - 0.5) * 120, (Math.random() - 0.2) * 60, (Math.random() - 0.5) * 120));
      }
      cam.position.copy(this.cine.pos);
      cam.up.copy(UP);
      cam.lookAt(fm.pos);
      fov = clamp(2400 / Math.max(30, cam.position.distanceTo(fm.pos)), 12, 60);
    } else if (mode === 'attract') {
      this.attractAngle += dt * 0.05;
      const r = 520;
      const p = z.group.position.clone().add(new THREE.Vector3(Math.cos(this.attractAngle) * r, 70 + Math.sin(this.attractAngle * 0.7) * 50, Math.sin(this.attractAngle) * r));
      cam.position.copy(p);
      cam.up.copy(UP);
      // frame the airship right of centre so the briefing card does not cover it
      const toZ = z.group.position.clone().sub(p).normalize();
      const right = new THREE.Vector3().crossVectors(toZ, UP).normalize();
      const shift = innerWidth > 760 ? 150 : 0;
      cam.lookAt(z.group.position.clone().addScaledVector(right, -shift).add(new THREE.Vector3(0, innerWidth > 760 ? -10 : -70, 0)));
      fov = 55;
    } else if (mode === 'finale') {
      this.attractAngle += dt * 0.08;
      const r = 620;
      const p = z.group.position.clone().add(new THREE.Vector3(Math.cos(this.attractAngle) * r, -40 + Math.sin(this.attractAngle) * 60, Math.sin(this.attractAngle) * r));
      cam.position.lerp(p, this.state === 'complete' ? 1 : 1 - Math.exp(-1.5 * dt));
      cam.up.copy(UP);
      cam.lookAt(z.group.position);
      fov = 50;
    } else if (mode === 'hold') {
      cam.lookAt(fm.pos);
    }
    // shake from hits, explosions and close lightning
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const s = this.shake * this.shake;
    if (s > 0.0001) {
      const t = this.time * 30;
      cam.position.add(new THREE.Vector3(this.noise.noise(t, 1) - 0.5, this.noise.noise(t, 2) - 0.5, this.noise.noise(t, 3) - 0.5).multiplyScalar(s * 3));
    }
    cam.fov = damp(cam.fov, fov, 4, dt);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.rain.setCameraVelocity(mode === 'chase' || mode === 'cockpit' || mode === 'target' ? fm.velocity : z.velocity);
  }

  // ---------------------------------------------------------------- rendering helpers
  _renderBullets() {
    const r = this.fx.tracers;
    r.begin();
    for (const b of this.bullets) {
      if (!b.tracer) continue;
      const len = b.owner === 'player' ? 9 : 14;
      _a.copy(b.vel).normalize();
      const tail = b.pos.clone().addScaledVector(_a, -len);
      if (b.owner === 'player') r.push(tail, b.pos, 0.08, 0.16, 1.0, 0.82, 0.45, 0.9);
      else r.push(tail, b.pos, 0.2, 0.35, 1.0, 0.32, 0.12, 0.95);
    }
    r.end();
  }

  _project(p, out) {
    const cam = this.camera;
    const v = _c.copy(p).project(cam);
    const behind = _b.copy(p).sub(cam.position).dot(cam.getWorldDirection(_a)) < 0;
    out.x = (v.x * 0.5 + 0.5) * innerWidth;
    out.y = (-v.y * 0.5 + 0.5) * innerHeight;
    out.on = !behind && v.x > -1 && v.x < 1 && v.y > -1 && v.y < 1;
    if (!out.on) {
      let dx = v.x, dy = -v.y;
      if (behind) { dx = -dx; dy = -dy; }
      const ang = Math.atan2(dy, dx);
      const mx = innerWidth / 2 - 50, my = innerHeight / 2 - 60;
      const k = Math.min(mx / Math.abs(Math.cos(ang) || 1e-3), my / Math.abs(Math.sin(ang) || 1e-3));
      out.x = innerWidth / 2 + Math.cos(ang) * k;
      out.y = innerHeight / 2 + Math.sin(ang) * k;
      out.angle = ang;
    } else out.angle = 0;
    return out;
  }

  _updateHud(dt) {
    const hud = this.hud;
    hud.update(dt);
    if (this.state === 'title') return;
    const fm = this.fm;
    const z = this.zep;
    hud.updateSections(z.sections, z.turrets);
    hud.gauges({ speed: fm.speed, alt: fm.pos.y, throttle: fm.throttle, heat: this.heat, overheated: this.overheated, health: this.health });
    hud.setVignette(clamp((45 - this.health) / 45, 0, 1) * 0.9);
    const showCross = this.activeCam === 'chase' || this.activeCam === 'cockpit';
    const conv = this._project(fm.pos.clone().addScaledVector(fm.forward, CONVERGENCE), {});
    hud.crosshair(conv.x, conv.y, showCross && conv.on && this.alive);
    hud.steerCursor(this.input.mouse.x, this.input.mouse.y, this.input.mouseSteer && this.state === 'playing');

    const list = [];
    for (const e of z.engines) {
      if (e.state !== 'exposed') continue;
      const p = this._project(e.worldPos, {});
      list.push({ ...p, hp: e.hp / e.maxHp, dist: e.worldPos.distanceTo(fm.pos), label: `${e.side[0]}${e.side.slice(1).toLowerCase()} ${z.sections[e.section].name.toLowerCase()}`, kind: 'engine' });
    }
    for (const t of z.turrets) {
      if (!t.alive) continue;
      const d = t.worldPos.distanceTo(fm.pos);
      if (d > 500) continue;
      const p = this._project(t.worldPos, {});
      if (!p.on) continue;
      list.push({ ...p, hp: t.hp / t.maxHp, dist: d, label: '', kind: 'turret' });
    }
    hud.targets(this.state === 'playing' || this.state === 'free' ? list : []);

    let warn = null;
    if (this.state === 'playing' || this.state === 'free') {
      if (this.overheated) warn = 'GUNS OVERHEATED';
      if (z.spotted) warn = 'SEARCHLIGHT LOCK';
      if (fm.stall > 0.5) warn = 'STALL: NOSE DOWN, POWER UP';
      if (fm.pos.y < 140 && fm.forward.y < 0) warn = 'PULL UP';
      const local = z.toLocal(fm.pos.clone().addScaledVector(fm.forward, fm.speed * 1.4), _b);
      if (z.insideHull(local, 6)) warn = 'COLLISION: BREAK AWAY';
      if (this.flags.boundary) warn = 'LEAVING THE STORM CELL';
    }
    hud.warning(warn);

    const heading = Math.atan2(fm.forward.x, fm.forward.z);
    const zf = z.forward(new THREE.Vector3());
    const tgt = this._autoTarget().pos;
    hud.attitude({
      bank: fm.bank, pitch: fm.elevation, heading,
      bearing: Math.atan2(tgt.x - fm.pos.x, tgt.z - fm.pos.z),
      limits: fm.envelope ? fm.limits : null,
      climb: fm.velocity.y,
    });
    hud.radar({
      planePos: fm.pos, planeHeading: heading,
      zep: { bow: z.group.position.clone().addScaledVector(zf, 160), stern: z.group.position.clone().addScaledVector(zf, -160) },
      engines: z.engines.map((e) => ({ pos: e.worldPos, state: e.state })),
      turrets: z.turrets.map((t) => ({ pos: t.worldPos, alive: t.alive })),
    });

    const drone = z.engines.reduce((s, e) => s + (e.state === 'disabled' ? 0 : 1 / (1 + e.worldPos.distanceTo(this.camera.position) / 220)), 0);
    this.audio.update({ rpm: this.alive ? fm.throttle : 0, speed: fm.speed, droneLevel: clamp(drone / 2, 0, 1), active: this.state !== 'failed' && this.state !== 'complete' });
  }

  // ---------------------------------------------------------------- camera / UI helpers
  cycleCamera() {
    const modes = ['chase', 'cockpit', 'cinematic'];
    this.camMode = modes[(modes.indexOf(this.camMode) + 1) % modes.length];
    this.hud.setCameraLabel({ chase: 'Chase camera', cockpit: 'Cockpit', cinematic: 'Cinematic' }[this.camMode]);
    clearTimeout(this._camLabelT);
    this._camLabelT = setTimeout(() => this.hud.setCameraLabel(''), 1600);
  }
}

export { SIM_DT, lerp };
