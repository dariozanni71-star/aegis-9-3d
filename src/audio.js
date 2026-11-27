// Motor de audio procedural Sci-Fi (Web Audio API: turbina iónica + blasters Star Wars + explosiones)
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.noiseBuffer = null;

    // Multi-layer sci-fi ion thruster nodes
    this.humOscA = null;
    this.humOscB = null;
    this.whineOsc = null;
    this.humGain = null;
    this.whineGain = null;
    this.jetSource = null;
    this.jetFilter = null;
    this.jetGain = null;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.48;
    this.master.connect(this.ctx.destination);

    // Precompute 2.0s pink-ish noise buffer for smooth ion jet & explosions
    const sampleRate = this.ctx.sampleRate;
    const len = Math.floor(sampleRate * 2.0);
    this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
    }

    // === LAYER 1: Deep harmonic ion reactor hum (detuned sine fifth, zero combustion buzz) ===
    this.humOscA = this.ctx.createOscillator();
    this.humOscA.type = 'sine';
    this.humOscA.frequency.value = 88;

    this.humOscB = this.ctx.createOscillator();
    this.humOscB.type = 'triangle';
    this.humOscB.frequency.value = 132.4; // slight detune creates hypnotic sci-fi phasing

    const humFilter = this.ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 260;

    this.humGain = this.ctx.createGain();
    this.humGain.gain.value = 0.0;

    this.humOscA.connect(humFilter);
    this.humOscB.connect(humFilter);
    humFilter.connect(this.humGain);
    this.humGain.connect(this.master);
    this.humOscA.start();
    this.humOscB.start();

    // === LAYER 2: Smooth plasma jet air-stream (bandpass filtered noise) ===
    this.jetSource = this.ctx.createBufferSource();
    this.jetSource.buffer = this.noiseBuffer;
    this.jetSource.loop = true;

    this.jetFilter = this.ctx.createBiquadFilter();
    this.jetFilter.type = 'bandpass';
    this.jetFilter.frequency.value = 480;
    this.jetFilter.Q.value = 1.9;

    this.jetGain = this.ctx.createGain();
    this.jetGain.gain.value = 0.0;

    this.jetSource.connect(this.jetFilter);
    this.jetFilter.connect(this.jetGain);
    this.jetGain.connect(this.master);
    this.jetSource.start();

    // === LAYER 3: Subtle high-tech turbine whine (rises smoothly with speed & turbo) ===
    this.whineOsc = this.ctx.createOscillator();
    this.whineOsc.type = 'sine';
    this.whineOsc.frequency.value = 310;

    this.whineGain = this.ctx.createGain();
    this.whineGain.gain.value = 0.0;

    this.whineOsc.connect(this.whineGain);
    this.whineGain.connect(this.master);
    this.whineOsc.start();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.48, this.ctx.currentTime, 0.04);
    }
  }

  updateEngine(speedRatio, isBoosting, active) {
    if (!this.ctx || !this.humGain) return;
    const now = this.ctx.currentTime;
    if (!active) {
      this.humGain.gain.setTargetAtTime(0.0, now, 0.14);
      this.jetGain.gain.setTargetAtTime(0.0, now, 0.14);
      this.whineGain.gain.setTargetAtTime(0.0, now, 0.14);
      return;
    }

    const s = Math.max(0, Math.min(1.5, speedRatio));
    const boostAdd = isBoosting ? 1 : 0;

    // Harmonic reactor rises gently in pitch
    const baseFreq = 82 + s * 34 + boostAdd * 26;
    this.humOscA.frequency.setTargetAtTime(baseFreq, now, 0.09);
    this.humOscB.frequency.setTargetAtTime(baseFreq * 1.503, now, 0.09);
    this.humGain.gain.setTargetAtTime(0.07 + s * 0.05 + boostAdd * 0.05, now, 0.1);

    // Plasma jet whoosh opens up cleanly when accelerating or boosting
    this.jetFilter.frequency.setTargetAtTime(360 + s * 520 + boostAdd * 680, now, 0.08);
    this.jetGain.gain.setTargetAtTime(0.045 + s * 0.075 + boostAdd * 0.12, now, 0.08);

    // Subtle sci-fi turbine shimmer
    this.whineOsc.frequency.setTargetAtTime(280 + s * 220 + boostAdd * 280, now, 0.1);
    this.whineGain.gain.setTargetAtTime(0.012 + s * 0.014 + boostAdd * 0.025, now, 0.1);
  }

  // Star Wars inspired multi-layer sci-fi blaster shot
  playLaser() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;

    // 1. Resonant laser body with FM shimmer (classic sci-fi "pew-kzzh")
    const carrier = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    carrier.type = 'triangle';
    carrier.frequency.setValueAtTime(1950 * jitter, now);
    carrier.frequency.exponentialRampToValueAtTime(340 * jitter, now + 0.085);
    carrier.frequency.exponentialRampToValueAtTime(125 * jitter, now + 0.19);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(72 * jitter, now);
    modGain.gain.setValueAtTime(210, now);
    modGain.gain.exponentialRampToValueAtTime(18, now + 0.18);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400 * jitter, now);
    filter.frequency.exponentialRampToValueAtTime(420 * jitter, now + 0.18);
    filter.Q.value = 3.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.20);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);

    carrier.start(now);
    mod.start(now);
    carrier.stop(now + 0.21);
    mod.stop(now + 0.21);

    // 2. Crisp plasma snap transient (initial bolt discharge crack)
    if (this.noiseBuffer) {
      const snap = this.ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const snapFilter = this.ctx.createBiquadFilter();
      snapFilter.type = 'highpass';
      snapFilter.frequency.setValueAtTime(2200, now);
      const snapGain = this.ctx.createGain();
      snapGain.gain.setValueAtTime(0.22, now);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

      snap.connect(snapFilter);
      snapFilter.connect(snapGain);
      snapGain.connect(this.master);
      snap.start(now);
      snap.stop(now + 0.05);
    }

    // 3. Tight low-end punch so cannons feel powerful on phone speakers
    const punch = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(175, now);
    punch.frequency.exponentialRampToValueAtTime(52, now + 0.08);
    punchGain.gain.setValueAtTime(0.24, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    punch.connect(punchGain);
    punchGain.connect(this.master);
    punch.start(now);
    punch.stop(now + 0.09);
  }

  playExplosion(scale = 1.0) {
    if (!this.ctx || this.muted || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = 0.5 + scale * 0.35;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620 * scale, now);
    filter.frequency.exponentialRampToValueAtTime(60, now + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.68, 0.38 * scale), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    noise.start(now);
    noise.stop(now + dur);

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + dur * 0.72);
    subGain.gain.setValueAtTime(0.42, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.72);

    sub.connect(subGain);
    subGain.connect(this.master);
    sub.start(now);
    sub.stop(now + dur * 0.75);
  }

  playHit() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playPickup() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 880, 1046.5].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }
}
