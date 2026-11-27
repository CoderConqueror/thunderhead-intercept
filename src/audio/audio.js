/**
 * Fully synthesised soundscape (no samples): rotary engine, wind and rain bed,
 * machine-gun bursts, impacts, distant airship engines, explosions and thunder.
 */
export class StormAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.started = false;
  }

  start() {
    if (this.started) {
      this.ctx?.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.started = true;
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.8 : 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    // shared noise buffer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.97 * b0 + 0.03 * w;
      d[i] = w * 0.6 + b0 * 2.5;
    }
    this.noiseBuf = buf;

    // biplane engine: two detuned saws through a lowpass, AM'd at firing frequency
    this.eng = ctx.createGain();
    this.eng.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    lp.Q.value = 2;
    this.engLp = lp;
    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'square';
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    this.am = ctx.createGain();
    this.amOsc = ctx.createOscillator();
    this.amOsc.type = 'square';
    const amDepth = ctx.createGain();
    amDepth.gain.value = 0.45;
    this.amOsc.connect(amDepth).connect(this.am.gain);
    this.am.gain.value = 0.55;
    this.osc1.connect(lp);
    this.osc2.connect(g2).connect(lp);
    lp.connect(this.am).connect(this.eng).connect(this.master);
    this.osc1.start();
    this.osc2.start();
    this.amOsc.start();

    // wind + rain bed
    this.wind = this._noiseLoop('bandpass', 500, 0.6);
    this.rain = this._noiseLoop('highpass', 3500, 0.3);

    // distant airship engines: low drone
    this.drone = ctx.createGain();
    this.drone.gain.value = 0;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 180;
    this.droneOsc = ctx.createOscillator();
    this.droneOsc.type = 'sawtooth';
    this.droneOsc.frequency.value = 38;
    const dOsc2 = ctx.createOscillator();
    dOsc2.type = 'sawtooth';
    dOsc2.frequency.value = 38.7;
    this.droneOsc.connect(dlp);
    dOsc2.connect(dlp);
    dlp.connect(this.drone).connect(this.master);
    this.droneOsc.start();
    dOsc2.start();
  }

  _noiseLoop(type, freq, q) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.master);
    src.start();
    return { g, f };
  }

  _burst({ freq = 1200, type = 'bandpass', q = 1, dur = 0.08, gain = 0.4, attack = 0.002, decayFreq = null, delay = 0, rate = 1 }) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = rate;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (decayFreq) f.frequency.exponentialRampToValueAtTime(decayFreq, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  gun() {
    if (!this.ctx || !this.enabled) return;
    // muzzle blast body, supersonic crack, and a low chest thump from a pitch-dropping sine
    this._burst({ freq: 1100, q: 0.7, dur: 0.08, gain: 0.85, decayFreq: 280 });
    this._burst({ freq: 3200, type: 'highpass', q: 0.5, dur: 0.035, gain: 0.32 });
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(170, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.06);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.7, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.09);
  }

  enemyGun(dist) {
    const g = Math.max(0, 0.25 * (1 - dist / 900));
    if (g > 0.01) this._burst({ freq: 600, q: 1, dur: 0.06, gain: g, decayFreq: 250, delay: dist / 343 * 0.3 });
  }

  hit(metal = true) {
    if (!this.ctx || !this.enabled) return;
    if (metal) this._burst({ freq: 2600, q: 8, dur: 0.12, gain: 0.25, decayFreq: 1800 });
    else this._burst({ freq: 400, q: 1, dur: 0.1, gain: 0.2 });
  }

  ricochet() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(2400 + Math.random() * 800, t);
    o.frequency.exponentialRampToValueAtTime(700, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.3);
  }

  damage() {
    this._burst({ freq: 700, q: 2, dur: 0.18, gain: 0.45, decayFreq: 200 });
    this._burst({ freq: 3200, q: 4, dur: 0.1, gain: 0.2 });
  }

  explosion(dist = 300, big = true) {
    const gain = Math.max(0.15, (big ? 1.1 : 0.6) * (1 - dist / 2500));
    const delay = Math.min(3, dist / 343);
    this._burst({ freq: 900, type: 'lowpass', q: 0.7, dur: big ? 3.2 : 1.4, gain, attack: 0.01, decayFreq: 60, delay, rate: 0.6 });
    this._burst({ freq: 2200, type: 'bandpass', q: 0.6, dur: 0.5, gain: gain * 0.5, delay });
  }

  thunder(power = 1) {
    const g = 0.25 + power * 0.75;
    this._burst({ freq: 2500, type: 'lowpass', q: 0.5, dur: 0.6, gain: g * 0.6, attack: 0.005, decayFreq: 400, rate: 0.9 });
    this._burst({ freq: 300, type: 'lowpass', q: 0.8, dur: 5 + power * 2, gain: g, attack: 0.25, decayFreq: 40, rate: 0.5 });
    this._burst({ freq: 140, type: 'lowpass', q: 1.2, dur: 4, gain: g * 0.7, attack: 0.6, delay: 0.5, rate: 0.4 });
  }

  update({ rpm = 0.8, speed = 50, droneLevel = 0, rainLevel = 1, active = true }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const k = 0.08;
    const base = 52 + rpm * 70;
    this.osc1.frequency.setTargetAtTime(base, t, k);
    this.osc2.frequency.setTargetAtTime(base * 1.503, t, k);
    this.amOsc.frequency.setTargetAtTime(base / 2, t, k);
    this.engLp.frequency.setTargetAtTime(380 + rpm * 900, t, k);
    this.eng.gain.setTargetAtTime(active ? 0.08 + rpm * 0.1 : 0, t, 0.2);
    this.wind.g.gain.setTargetAtTime(active ? 0.05 + Math.min(1, speed / 110) * 0.22 : 0.08, t, 0.3);
    this.wind.f.frequency.setTargetAtTime(300 + speed * 9, t, 0.3);
    this.rain.g.gain.setTargetAtTime(0.06 * rainLevel, t, 0.5);
    this.drone.gain.setTargetAtTime(droneLevel * 0.35, t, 0.4);
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.05);
  }
}
