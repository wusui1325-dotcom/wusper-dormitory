// Multi-layered procedural Web Audio synthesizer with algorithmic room reverb & master dynamics
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.dryBus = null;
    this.wetBus = null;
    this.noiseBuf = null;
    this.muted = false;
    this.lastDoorHitTs = 0;
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.setupGraph();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setupGraph() {
    const ctx = this.ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 4.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;

    const master = ctx.createGain();
    master.gain.value = 0.85;
    comp.connect(master);
    master.connect(ctx.destination);

    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 0.88;
    this.dryBus.connect(comp);

    // Algorithmic dormitory corridor reverb impulse (0.95s dark damped hall)
    const irLen = Math.floor(ctx.sampleRate * 0.95);
    const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = irBuf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < irLen; i++) {
        const t = i / irLen;
        const env = Math.pow(1 - t, 2.8);
        const white = (Math.random() * 2 - 1) * env;
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * (i < 480 ? 0.25 : 0.7);
      }
    }
    const convolver = ctx.createConvolver();
    convolver.buffer = irBuf;

    this.wetBus = ctx.createGain();
    this.wetBus.gain.value = 0.28;
    convolver.connect(this.wetBus);
    this.wetBus.connect(comp);
    this.reverbIn = convolver;

    // Reusable 1.5s white noise buffer for impacts, splinters, and wind/whooshes
    const nLen = Math.floor(ctx.sampleRate * 1.5);
    this.noiseBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;
  }

  route(node, wetAmt = 0.35) {
    node.connect(this.dryBus);
    if (wetAmt > 0 && this.reverbIn) {
      const send = this.ctx.createGain();
      send.gain.value = wetAmt;
      node.connect(send);
      send.connect(this.reverbIn);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  // Helper: layered oscillator voice with filter + ADSR envelope
  voice({
    freq, endFreq = null, type = 'sine', start = 0, dur = 0.2,
    attack = 0.008, vol = 0.12, filterFreq = null, filterEnd = null,
    filterType = 'lowpass', q = 1.2, detune = 0, wet = 0.3,
  }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (detune) osc.detune.setValueAtTime(detune, t0);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + Math.min(attack, dur * 0.4));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    let out = osc;
    if (filterFreq) {
      const flt = ctx.createBiquadFilter();
      flt.type = filterType;
      flt.Q.value = q;
      flt.frequency.setValueAtTime(filterFreq, t0);
      if (filterEnd) {
        flt.frequency.exponentialRampToValueAtTime(Math.max(40, filterEnd), t0 + dur);
      }
      osc.connect(flt);
      out = flt;
    }

    out.connect(gain);
    this.route(gain, wet);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  // Helper: filtered noise burst for physical transients, splinters, and air movement
  noise({
    start = 0, dur = 0.15, attack = 0.004, vol = 0.12,
    filterType = 'bandpass', freq = 1000, endFreq = null, q = 1.5, wet = 0.3,
  }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + start;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.Q.value = q;
    flt.frequency.setValueAtTime(freq, t0);
    if (endFreq) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + dur);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + Math.min(attack, dur * 0.35));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(flt);
    flt.connect(gain);
    this.route(gain, wet);
    src.start(t0, Math.random() * 0.4, dur + 0.03);
  }

  // 1. Heavy wooden/iron door impact: punchy low thud + rattle transient + hollow body
  playDoorHit() {
    if (!this.ensure()) return;
    const now = performance.now();
    if (now - this.lastDoorHitTs < 75) return;
    this.lastDoorHitTs = now;

    // Sub-bass door frame thud
    this.voice({ freq: 118, endFreq: 42, type: 'triangle', dur: 0.16, attack: 0.003, vol: 0.22, wet: 0.42 });
    // Hollow wood resonance
    this.voice({ freq: 235, endFreq: 145, type: 'sine', dur: 0.11, attack: 0.004, vol: 0.10, wet: 0.35 });
    // Sharp surface impact & iron latch rattle
    this.noise({ dur: 0.075, attack: 0.002, vol: 0.18, filterType: 'bandpass', freq: 920, endFreq: 320, q: 1.8, wet: 0.3 });
    this.noise({ start: 0.015, dur: 0.055, attack: 0.002, vol: 0.07, filterType: 'highpass', freq: 2200, q: 1.0, wet: 0.2 });
  }

  // 2. Door shattered: layered splinter cracks + structural sub-drop + metallic ring
  playDoorBreak() {
    if (!this.ensure()) return;
    this.voice({ freq: 135, endFreq: 28, type: 'sawtooth', dur: 0.48, attack: 0.004, vol: 0.22, filterFreq: 480, filterEnd: 85, wet: 0.6 });
    this.voice({ freq: 82, endFreq: 32, type: 'sine', dur: 0.55, attack: 0.005, vol: 0.24, wet: 0.5 });
    // Splintering bursts
    this.noise({ start: 0, dur: 0.18, attack: 0.002, vol: 0.26, filterType: 'bandpass', freq: 1450, endFreq: 420, q: 1.2, wet: 0.5 });
    this.noise({ start: 0.05, dur: 0.26, attack: 0.004, vol: 0.20, filterType: 'bandpass', freq: 720, endFreq: 180, q: 1.4, wet: 0.55 });
    // Metallic hinge clang
    this.voice({ freq: 615, endFreq: 570, type: 'triangle', start: 0.02, dur: 0.28, attack: 0.003, vol: 0.08, wet: 0.6 });
    this.voice({ freq: 890, endFreq: 810, type: 'sine', start: 0.025, dur: 0.22, attack: 0.003, vol: 0.06, wet: 0.6 });
  }

  // 3. Building placement: mechanical click + solid wood/brass settle + harmonic confirmation
  playBuild() {
    if (!this.ensure()) return;
    this.noise({ dur: 0.045, attack: 0.002, vol: 0.12, filterType: 'bandpass', freq: 1600, endFreq: 800, q: 2.2, wet: 0.18 });
    this.voice({ freq: 195, endFreq: 130, type: 'triangle', dur: 0.09, attack: 0.003, vol: 0.14, wet: 0.25 });
    this.voice({ freq: 392, endFreq: 440, type: 'triangle', start: 0.03, dur: 0.14, attack: 0.006, vol: 0.09, filterFreq: 1800, wet: 0.35 });
    this.voice({ freq: 587, type: 'sine', start: 0.045, dur: 0.16, attack: 0.008, vol: 0.06, wet: 0.4 });
  }

  // 4. Upgrade: ascending brass/chime triad with subtle detuned shimmer
  playUpgrade() {
    if (!this.ensure()) return;
    const notes = [392, 493.88, 587.33, 783.99];
    notes.forEach((f, i) => {
      const t = i * 0.055;
      this.voice({ freq: f, type: 'triangle', start: t, dur: 0.24, attack: 0.006, vol: 0.085, filterFreq: 2600, wet: 0.45 });
      this.voice({ freq: f * 2, type: 'sine', start: t + 0.01, dur: 0.18, attack: 0.008, vol: 0.035, detune: 5, wet: 0.5 });
    });
    this.noise({ start: 0, dur: 0.05, vol: 0.07, filterType: 'highpass', freq: 2400, wet: 0.2 });
  }

  // 5. Bed claim & door lock: heavy deadbolt slide + reassuring warm chord
  playBedClaim() {
    if (!this.ensure()) return;
    // Deadbolt click + wooden shut
    this.noise({ start: 0, dur: 0.05, vol: 0.14, filterType: 'bandpass', freq: 1900, endFreq: 950, q: 2.8, wet: 0.25 });
    this.voice({ freq: 150, endFreq: 68, type: 'triangle', start: 0.02, dur: 0.14, attack: 0.003, vol: 0.16, wet: 0.35 });
    // Warm sanctuary chord (D4 - A4 - D5)
    this.voice({ freq: 293.66, type: 'sine', start: 0.09, dur: 0.36, attack: 0.02, vol: 0.09, wet: 0.5 });
    this.voice({ freq: 440, type: 'triangle', start: 0.13, dur: 0.38, attack: 0.02, vol: 0.07, filterFreq: 1400, wet: 0.55 });
    this.voice({ freq: 587.33, type: 'sine', start: 0.18, dur: 0.42, attack: 0.025, vol: 0.05, wet: 0.6 });
  }

  // 6. Hunt start (30s countdown ends): dark dormitory horn swell + ominous iron bell + sub rumble
  playHuntStart() {
    if (!this.ensure()) return;
    // Deep brass/horn swell (detuned pair)
    this.voice({ freq: 73.42, endFreq: 65.41, type: 'sawtooth', start: 0, dur: 1.35, attack: 0.14, vol: 0.16, filterFreq: 220, filterEnd: 680, q: 2.0, detune: -7, wet: 0.7 });
    this.voice({ freq: 73.42, endFreq: 65.41, type: 'sawtooth', start: 0.02, dur: 1.35, attack: 0.14, vol: 0.14, filterFreq: 240, filterEnd: 620, q: 2.0, detune: 8, wet: 0.7 });
    this.voice({ freq: 146.83, endFreq: 138.59, type: 'triangle', start: 0.1, dur: 1.1, attack: 0.12, vol: 0.10, filterFreq: 900, filterEnd: 350, wet: 0.65 });
    // Iron corridor bell toll
    this.voice({ freq: 220, type: 'sine', start: 0.18, dur: 1.4, attack: 0.005, vol: 0.12, wet: 0.8 });
    this.voice({ freq: 523.25, type: 'sine', start: 0.18, dur: 0.9, attack: 0.005, vol: 0.05, detune: 14, wet: 0.8 });
    // Distant draft whoosh
    this.noise({ start: 0, dur: 0.95, attack: 0.2, vol: 0.10, filterType: 'bandpass', freq: 260, endFreq: 520, q: 1.4, wet: 0.65 });
  }

  // 7. Hunter skill (Frenzy / Shock): visceral roar sweep + sub shockwave
  playHunterSkill() {
    if (!this.ensure()) return;
    this.voice({ freq: 195, endFreq: 52, type: 'sawtooth', dur: 0.42, attack: 0.01, vol: 0.18, filterFreq: 1100, filterEnd: 180, q: 3.2, wet: 0.55 });
    this.voice({ freq: 142, endFreq: 44, type: 'sawtooth', dur: 0.44, attack: 0.015, vol: 0.14, filterFreq: 800, filterEnd: 140, detune: 12, wet: 0.55 });
    this.noise({ start: 0, dur: 0.36, attack: 0.02, vol: 0.20, filterType: 'bandpass', freq: 1200, endFreq: 240, q: 2.0, wet: 0.5 });
  }

  // 8. Hunter level up: dark ascending minor brass + heavy sub impact
  playHunterLevelUp() {
    if (!this.ensure()) return;
    this.voice({ freq: 110, endFreq: 55, type: 'sine', dur: 0.45, attack: 0.006, vol: 0.22, wet: 0.5 });
    const seq = [146.83, 174.61, 220, 293.66];
    seq.forEach((f, i) => {
      const t = i * 0.085;
      this.voice({ freq: f, type: 'sawtooth', start: t, dur: 0.34, attack: 0.015, vol: 0.11, filterFreq: 750 + i * 240, filterEnd: 400, q: 1.8, detune: -5, wet: 0.6 });
      this.voice({ freq: f, type: 'triangle', start: t, dur: 0.34, attack: 0.015, vol: 0.09, detune: 6, wet: 0.55 });
    });
  }

  // 9. Sleeper eliminated: dramatic dissonant strike + sub drop + spectral tail
  playKill() {
    if (!this.ensure()) return;
    this.voice({ freq: 98, endFreq: 34, type: 'sine', dur: 0.6, attack: 0.004, vol: 0.24, wet: 0.6 });
    this.voice({ freq: 233.08, endFreq: 196, type: 'sawtooth', dur: 0.52, attack: 0.005, vol: 0.13, filterFreq: 1300, filterEnd: 260, wet: 0.65 });
    this.voice({ freq: 246.94, endFreq: 207, type: 'triangle', dur: 0.52, attack: 0.005, vol: 0.11, wet: 0.65 });
    this.noise({ start: 0, dur: 0.28, attack: 0.004, vol: 0.18, filterType: 'bandpass', freq: 900, endFreq: 220, q: 1.6, wet: 0.55 });
  }

  // 10. Minion spawn: hollow spectral whisper + eerie minor chime
  playMinionSpawn() {
    if (!this.ensure()) return;
    this.noise({ start: 0, dur: 0.55, attack: 0.12, vol: 0.13, filterType: 'bandpass', freq: 620, endFreq: 1350, q: 3.5, wet: 0.75 });
    this.voice({ freq: 311.13, endFreq: 293.66, type: 'sine', start: 0.06, dur: 0.55, attack: 0.04, vol: 0.09, wet: 0.75 });
    this.voice({ freq: 466.16, endFreq: 440, type: 'triangle', start: 0.12, dur: 0.5, attack: 0.05, vol: 0.06, filterFreq: 1200, wet: 0.75 });
  }

  // 11. Mystery box roll: antique brass lid click + rising suspense chime
  playMysteryRoll() {
    if (!this.ensure()) return;
    this.noise({ start: 0, dur: 0.04, vol: 0.11, filterType: 'highpass', freq: 2100, wet: 0.25 });
    const seq = [330, 440, 554.37, 659.25];
    seq.forEach((f, i) => {
      this.voice({ freq: f, type: 'sine', start: 0.04 + i * 0.05, dur: 0.22, attack: 0.005, vol: 0.08, wet: 0.5 });
    });
  }

  // 12. UI tactile mechanical click & ready toggle
  playUiClick() {
    if (!this.ensure()) return;
    this.noise({ dur: 0.024, attack: 0.001, vol: 0.07, filterType: 'bandpass', freq: 1800, q: 2.2, wet: 0.1 });
    this.voice({ freq: 420, endFreq: 280, type: 'triangle', dur: 0.04, attack: 0.002, vol: 0.05, wet: 0.1 });
  }

  playReady(isReady) {
    if (!this.ensure()) return;
    if (isReady) {
      this.voice({ freq: 440, type: 'triangle', start: 0, dur: 0.14, attack: 0.005, vol: 0.09, filterFreq: 1900, wet: 0.35 });
      this.voice({ freq: 659.25, type: 'sine', start: 0.06, dur: 0.2, attack: 0.006, vol: 0.08, wet: 0.45 });
    } else {
      this.voice({ freq: 440, endFreq: 310, type: 'triangle', start: 0, dur: 0.14, attack: 0.005, vol: 0.08, filterFreq: 1400, wet: 0.3 });
    }
  }
}

export const sound = new SoundEngine();
