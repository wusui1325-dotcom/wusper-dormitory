// High-craft multi-layered spatial Web Audio synthesizer for Wusper Dormitory
// Features: stereo damped-hall convolution reverb, ping-pong corridor slapback delay,
// analog warmth saturator + master compressor, micro-pitch/filter randomization,
// stereo panning, and dynamic low-level dark dorm ambience during hunt phase.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
    this.reverbSend = null;
    this.delaySend = null;
    this.noiseBuf = null;
    this.lastCoinTs = 0;
    this.lastDoorHitTs = 0;
    this.ambience = null; // { gain, nodes[], active }
    this.ambienceTarget = false;
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this._buildMasterBus();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _buildMasterBus() {
    const ctx = this.ctx;

    // Master input -> subtle warm soft-clipper -> dynamics compressor -> destination
    const master = ctx.createGain();
    master.gain.value = 0.86;

    const shaper = ctx.createWaveShaper();
    shaper.curve = this._makeSoftClipCurve(256, 1.35);
    shaper.oversample = '2x';

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -13;
    comp.knee.value = 18;
    comp.ratio.value = 4.2;
    comp.attack.value = 0.003;
    comp.release.value = 0.16;

    master.connect(shaper);
    shaper.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;

    // Stereo damped-hall convolution reverb (1.45s tail with early reflections)
    const revIn = ctx.createGain();
    revIn.gain.value = 0.34;
    const revPreHp = ctx.createBiquadFilter();
    revPreHp.type = 'highpass';
    revPreHp.frequency.value = 140;

    const convolver = ctx.createConvolver();
    convolver.buffer = this._buildHallImpulse(ctx, 1.45, 2.7);

    const revPostLp = ctx.createBiquadFilter();
    revPostLp.type = 'lowpass';
    revPostLp.frequency.value = 3400;

    revIn.connect(revPreHp);
    revPreHp.connect(convolver);
    convolver.connect(revPostLp);
    revPostLp.connect(master);
    this.reverbSend = revIn;

    // Stereo corridor slapback / ping-pong delay (108ms L / 162ms R)
    const delIn = ctx.createGain();
    delIn.gain.value = 0.24;

    const delL = ctx.createDelay(0.5);
    delL.delayTime.value = 0.108;
    const delR = ctx.createDelay(0.5);
    delR.delayTime.value = 0.162;

    const fbL = ctx.createGain();
    fbL.gain.value = 0.26;
    const fbR = ctx.createGain();
    fbR.gain.value = 0.24;

    const lpL = ctx.createBiquadFilter();
    lpL.type = 'lowpass';
    lpL.frequency.value = 2100;
    const lpR = ctx.createBiquadFilter();
    lpR.type = 'lowpass';
    lpR.frequency.value = 1850;

    const panL = this._makePanner(-0.62);
    const panR = this._makePanner(0.62);

    delIn.connect(delL);
    delL.connect(lpL);
    lpL.connect(panL);
    panL.connect(master);
    lpL.connect(fbL);
    fbL.connect(delR);

    delR.connect(lpR);
    lpR.connect(panR);
    panR.connect(master);
    lpR.connect(fbR);
    fbR.connect(delL);

    this.delaySend = delIn;

    // Reusable 2.5s white noise buffer
    const len = Math.floor(ctx.sampleRate * 2.5);
    const nb = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = nb.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = nb;
  }

  _makeSoftClipCurve(samples, drive) {
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  }

  _buildHallImpulse(ctx, seconds, decay) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, length, rate);
    // Early dorm-corridor reflection taps (ms)
    const earlyTaps = [0.014, 0.027, 0.043, 0.068, 0.095];
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lpState = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        // Progressive high-frequency air absorption
        const alpha = 0.22 + (1 - t) * 0.45;
        lpState = lpState + alpha * (white - lpState);
        data[i] = lpState * env * 0.72;
      }
      for (let k = 0; k < earlyTaps.length; k++) {
        const idx = Math.floor((earlyTaps[k] + (ch * 0.003)) * rate);
        if (idx < length) {
          data[idx] += (ch === 0 ? 1 : -1) * (0.28 / (k + 1));
        }
      }
    }
    return buf;
  }

  _makePanner(panVal = 0) {
    if (typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-0.9, Math.min(0.9, panVal));
      return p;
    }
    return this.ctx.createGain();
  }

  _jitter(val, pct = 0.04) {
    return val * (1 + (Math.random() * 2 - 1) * pct);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted) {
      this._fadeAmbience(false);
    } else if (this.ambienceTarget) {
      this._fadeAmbience(true);
    }
    return this.muted;
  }

  // Subtle dark dormitory corridor ambience during active hunt phase
  setAmbience(active) {
    this.ambienceTarget = !!active;
    if (this.muted || !this.ctx) return;
    this._fadeAmbience(this.ambienceTarget);
  }

  _fadeAmbience(on) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (on && !this.ambience) {
      const ambGain = ctx.createGain();
      ambGain.gain.setValueAtTime(0.0001, now);
      ambGain.connect(this.master);

      // Layer 1: Low distant ventilation/corridor air bed
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuf;
      noise.loop = true;
      const nFilter = ctx.createBiquadFilter();
      nFilter.type = 'bandpass';
      nFilter.frequency.value = 185;
      nFilter.Q.value = 1.4;
      const nGain = ctx.createGain();
      nGain.gain.value = 0.35;
      noise.connect(nFilter);
      nFilter.connect(nGain);
      nGain.connect(ambGain);

      // Slow LFO breathing on the air filter
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.14;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 48;
      lfo.connect(lfoGain);
      lfoGain.connect(nFilter.frequency);

      // Layer 2: Ultra-soft dark sub-fifth tension pad (D1 + A1)
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.value = 55;
      const o2 = ctx.createOscillator();
      o2.type = 'triangle';
      o2.frequency.value = 82.41;
      const oLp = ctx.createBiquadFilter();
      oLp.type = 'lowpass';
      oLp.frequency.value = 160;
      const oGain = ctx.createGain();
      oGain.gain.value = 0.24;
      o1.connect(oLp);
      o2.connect(oLp);
      oLp.connect(oGain);
      oGain.connect(ambGain);

      noise.start(now);
      lfo.start(now);
      o1.start(now);
      o2.start(now);

      this.ambience = { gain: ambGain, nodes: [noise, lfo, o1, o2] };
    }

    if (this.ambience) {
      const g = this.ambience.gain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.exponentialRampToValueAtTime(on ? 0.038 : 0.0001, now + (on ? 1.8 : 0.6));
    }
  }

  _voice({
    type = 'sine',
    freq = 440,
    freqEnd = null,
    detune = 0,
    start = 0,
    attack = 0.004,
    dur = 0.2,
    gain = 0.1,
    filterType = null,
    filterFreq = 1800,
    filterEnd = null,
    filterQ = 1,
    pan = 0,
    reverb = 0.16,
    delay = 0,
  }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (freqEnd !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    }
    if (detune) osc.detune.setValueAtTime(detune, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    let chain = osc;
    if (filterType) {
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.setValueAtTime(filterFreq, t0);
      if (filterEnd !== null) {
        f.frequency.exponentialRampToValueAtTime(Math.max(40, filterEnd), t0 + dur);
      }
      f.Q.value = filterQ;
      chain.connect(f);
      chain = f;
    }

    const panner = this._makePanner(pan);
    chain.connect(env);
    env.connect(panner);
    panner.connect(this.master);

    if (reverb > 0 && this.reverbSend) {
      const rs = ctx.createGain();
      rs.gain.value = reverb;
      panner.connect(rs);
      rs.connect(this.reverbSend);
    }
    if (delay > 0 && this.delaySend) {
      const ds = ctx.createGain();
      ds.gain.value = delay;
      panner.connect(ds);
      ds.connect(this.delaySend);
    }

    osc.start(t0);
    osc.stop(t0 + dur + 0.04);
  }

  _noise({
    start = 0,
    attack = 0.002,
    dur = 0.14,
    gain = 0.12,
    filterType = 'bandpass',
    filterFreq = 1200,
    filterEnd = null,
    filterQ = 1.2,
    pan = 0,
    reverb = 0.22,
    delay = 0,
  }) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + start;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(filterFreq, t0);
    if (filterEnd !== null) {
      f.frequency.exponentialRampToValueAtTime(Math.max(50, filterEnd), t0 + dur);
    }
    f.Q.value = filterQ;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const panner = this._makePanner(pan);
    src.connect(f);
    f.connect(env);
    env.connect(panner);
    panner.connect(this.master);

    if (reverb > 0 && this.reverbSend) {
      const rs = ctx.createGain();
      rs.gain.value = reverb;
      panner.connect(rs);
      rs.connect(this.reverbSend);
    }
    if (delay > 0 && this.delaySend) {
      const ds = ctx.createGain();
      ds.gain.value = delay;
      panner.connect(ds);
      ds.connect(this.delaySend);
    }

    const offset = Math.random() * 1.1;
    src.start(t0, offset, dur + 0.04);
  }

  // ---- Layered Architectural & Horror SFX ----

  playUiClick() {
    if (!this.ensure()) return;
    const f = this._jitter(740, 0.035);
    this._voice({ type: 'triangle', freq: f, freqEnd: f * 0.68, dur: 0.045, gain: 0.055, reverb: 0.08 });
    this._voice({ type: 'sine', freq: f * 2.15, dur: 0.032, gain: 0.025, reverb: 0.14 });
    this._noise({ dur: 0.02, gain: 0.03, filterType: 'bandpass', filterFreq: 3100, filterQ: 2.2, reverb: 0.06 });
  }

  playReady(isReady) {
    if (!this.ensure()) return;
    if (isReady) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        const pan = -0.25 + idx * 0.16;
        this._voice({ type: 'triangle', freq: n, start: idx * 0.045, dur: 0.24, gain: 0.068, pan, reverb: 0.34, delay: 0.18 });
        this._voice({ type: 'sine', freq: n * 2, start: idx * 0.045, dur: 0.15, gain: 0.024, pan: -pan, reverb: 0.38 });
      });
    } else {
      this._voice({ type: 'triangle', freq: 523.25, freqEnd: 415.3, dur: 0.14, gain: 0.055, pan: -0.15, reverb: 0.18 });
      this._voice({ type: 'sine', freq: 392, freqEnd: 311.13, start: 0.045, dur: 0.16, gain: 0.048, pan: 0.15, reverb: 0.22 });
    }
  }

  playBedClaim() {
    if (!this.ensure()) return;
    // Heavy dorm door latch + deadbolt snap
    this._noise({ dur: 0.055, gain: 0.13, filterType: 'bandpass', filterFreq: 1850, filterQ: 2.8, reverb: 0.28, delay: 0.14 });
    this._voice({ type: 'sine', freq: 145, freqEnd: 48, dur: 0.15, gain: 0.15, reverb: 0.22 });
    this._noise({ start: 0.075, dur: 0.04, gain: 0.11, filterType: 'highpass', filterFreq: 2600, reverb: 0.2 });
    // Warm sanctuary chord (D4 - F#4 - A4 - D5)
    const chord = [293.66, 369.99, 440.0, 587.33];
    chord.forEach((n, i) => {
      this._voice({
        type: 'triangle',
        freq: n,
        detune: (i % 2 ? 4 : -4),
        start: 0.11 + i * 0.04,
        attack: 0.012,
        dur: 0.42,
        gain: 0.052,
        pan: -0.3 + i * 0.2,
        reverb: 0.46,
        delay: 0.22,
      });
    });
  }

  playBuild() {
    if (!this.ensure()) return;
    const base = this._jitter(175, 0.05);
    // Low structural seat thump
    this._voice({ type: 'sine', freq: base, freqEnd: 62, dur: 0.12, gain: 0.14, reverb: 0.2 });
    // Mechanical ratchet lock-in
    this._noise({ dur: 0.04, gain: 0.085, filterType: 'bandpass', filterFreq: this._jitter(2100, 0.08), filterQ: 2.4, reverb: 0.16 });
    this._noise({ start: 0.055, dur: 0.032, gain: 0.065, filterType: 'bandpass', filterFreq: 3200, filterQ: 3.0, reverb: 0.18 });
    // Crisp confirmation fifth
    this._voice({ type: 'triangle', freq: 523.25, start: 0.04, dur: 0.14, gain: 0.06, pan: -0.18, reverb: 0.26 });
    this._voice({ type: 'sine', freq: 783.99, start: 0.08, dur: 0.18, gain: 0.055, pan: 0.18, reverb: 0.32, delay: 0.14 });
  }

  playUpgrade() {
    if (!this.ensure()) return;
    // Sub-harmonic foundation
    this._voice({ type: 'sine', freq: 130.81, freqEnd: 196.0, dur: 0.34, gain: 0.09, reverb: 0.24 });
    // Detuned ascending arpeggio + glass shimmer overtones
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((n, idx) => {
      const pan = -0.32 + idx * 0.22;
      this._voice({ type: 'triangle', freq: n, detune: -5, start: idx * 0.042, dur: 0.26, gain: 0.055, pan, reverb: 0.38, delay: 0.22 });
      this._voice({ type: 'triangle', freq: n, detune: 5, start: idx * 0.042, dur: 0.26, gain: 0.042, pan: -pan, reverb: 0.38 });
      this._voice({ type: 'sine', freq: n * 2, start: idx * 0.042 + 0.01, dur: 0.18, gain: 0.022, pan, reverb: 0.45 });
    });
    this._noise({ start: 0.12, dur: 0.09, gain: 0.035, filterType: 'highpass', filterFreq: 5200, reverb: 0.35 });
  }

  playRepair() {
    if (!this.ensure()) return;
    // Dual mechanical wrench ratchet bursts
    this._noise({ dur: 0.045, gain: 0.095, filterType: 'bandpass', filterFreq: 1650, filterQ: 3.2, pan: -0.2, reverb: 0.2 });
    this._noise({ start: 0.075, dur: 0.05, gain: 0.09, filterType: 'bandpass', filterFreq: 2150, filterQ: 3.5, pan: 0.2, reverb: 0.22 });
    // Rising energy stabilization hum
    this._voice({ type: 'sawtooth', freq: 180, freqEnd: 360, dur: 0.28, gain: 0.045, filterType: 'lowpass', filterFreq: 900, filterEnd: 2200, reverb: 0.3 });
    this._voice({ type: 'triangle', freq: 587.33, start: 0.14, dur: 0.24, gain: 0.06, reverb: 0.36, delay: 0.18 });
  }

  playCoinTick(isPower = false) {
    const now = performance.now();
    if (now - this.lastCoinTs < 420) return;
    this.lastCoinTs = now;
    if (!this.ensure()) return;
    const pan = (Math.random() * 2 - 1) * 0.32;
    if (isPower) {
      const f = this._jitter(987.77, 0.03);
      this._voice({ type: 'sine', freq: f, dur: 0.11, gain: 0.022, pan, reverb: 0.28 });
      this._voice({ type: 'triangle', freq: f * 1.5, start: 0.02, dur: 0.09, gain: 0.014, pan: -pan, reverb: 0.32 });
    } else {
      const f = this._jitter(1174.66, 0.035);
      this._voice({ type: 'sine', freq: f, dur: 0.1, gain: 0.024, pan, reverb: 0.25 });
      this._voice({ type: 'sine', freq: f * 1.498, start: 0.025, dur: 0.12, gain: 0.016, pan: -pan, reverb: 0.3 });
    }
  }

  playDoorHit(pan = 0) {
    const now = performance.now();
    if (now - this.lastDoorHitTs < 95) return;
    this.lastDoorHitTs = now;
    if (!this.ensure()) return;
    const p = Math.max(-0.75, Math.min(0.75, pan));
    // Layer 1: Deep chest-thump sub impact
    this._voice({ type: 'sine', freq: this._jitter(118, 0.06), freqEnd: 32, dur: 0.19, gain: 0.24, pan: p * 0.5, reverb: 0.28 });
    // Layer 2: Hollow architectural wood/steel door resonance
    this._voice({ type: 'triangle', freq: this._jitter(215, 0.07), freqEnd: 78, dur: 0.12, gain: 0.13, filterType: 'bandpass', filterFreq: 310, filterQ: 2.0, pan: p, reverb: 0.32, delay: 0.2 });
    // Layer 3: Sharp claw/impact transient
    this._noise({ dur: 0.065, gain: 0.17, filterType: 'bandpass', filterFreq: this._jitter(1450, 0.1), filterEnd: 480, filterQ: 1.7, pan: p, reverb: 0.34, delay: 0.22 });
    // Layer 4: High metallic door-frame rattle
    this._noise({ start: 0.022, dur: 0.085, gain: 0.065, filterType: 'highpass', filterFreq: 3200, pan: p, reverb: 0.3 });
  }

  playDoorBreak() {
    if (!this.ensure()) return;
    // Sub shockwave
    this._voice({ type: 'sine', freq: 135, freqEnd: 24, dur: 0.56, gain: 0.3, reverb: 0.45, delay: 0.25 });
    this._voice({ type: 'sawtooth', freq: 92, freqEnd: 36, dur: 0.48, gain: 0.14, filterType: 'lowpass', filterFreq: 420, filterEnd: 110, reverb: 0.48 });
    // 3 staggered cascading debris / wood-steel shatter bursts
    this._noise({ dur: 0.28, gain: 0.24, filterType: 'bandpass', filterFreq: 980, filterEnd: 210, filterQ: 0.9, pan: -0.25, reverb: 0.5, delay: 0.3 });
    this._noise({ start: 0.04, dur: 0.24, gain: 0.17, filterType: 'highpass', filterFreq: 2400, filterEnd: 900, pan: 0.28, reverb: 0.44, delay: 0.25 });
    this._noise({ start: 0.14, dur: 0.32, gain: 0.13, filterType: 'bandpass', filterFreq: 640, filterEnd: 180, filterQ: 1.4, pan: 0.05, reverb: 0.52 });
    // Dark dissonant brass sting
    this._voice({ type: 'sawtooth', freq: 146.83, start: 0.05, dur: 0.55, gain: 0.07, filterType: 'lowpass', filterFreq: 680, pan: -0.3, reverb: 0.58 });
    this._voice({ type: 'sawtooth', freq: 155.56, start: 0.05, dur: 0.55, gain: 0.065, filterType: 'lowpass', filterFreq: 640, pan: 0.3, reverb: 0.58 });
  }

  playHuntStart() {
    if (!this.ensure()) return;
    // Cinematic horror brass swell (detuned sawtooth + sub-octave)
    this._voice({ type: 'sawtooth', freq: 73.42, freqEnd: 65.41, detune: -9, attack: 0.1, dur: 1.35, gain: 0.14, filterType: 'lowpass', filterFreq: 260, filterEnd: 920, filterQ: 2.2, pan: -0.28, reverb: 0.62, delay: 0.3 });
    this._voice({ type: 'sawtooth', freq: 73.42, freqEnd: 65.41, detune: 9, attack: 0.1, dur: 1.35, gain: 0.14, filterType: 'lowpass', filterFreq: 260, filterEnd: 920, filterQ: 2.2, pan: 0.28, reverb: 0.62, delay: 0.3 });
    this._voice({ type: 'sine', freq: 36.71, attack: 0.08, dur: 1.4, gain: 0.22, reverb: 0.4 });
    // Metallic dorm corridor warning bell (inharmonic overtones)
    [415.3, 622.25, 868.0].forEach((f, idx) => {
      this._voice({ type: 'triangle', freq: f, start: 0.12 + idx * 0.02, dur: 0.85, gain: 0.048 / (idx + 1), pan: -0.3 + idx * 0.3, reverb: 0.68, delay: 0.35 });
    });
    this._noise({ start: 0.04, dur: 0.9, attack: 0.18, gain: 0.075, filterType: 'bandpass', filterFreq: 520, filterEnd: 240, filterQ: 1.8, reverb: 0.55 });
  }

  playHunterLevelUp() {
    if (!this.ensure()) return;
    // Sub drop + ascending dark power chord + gong ring
    this._voice({ type: 'sine', freq: 92, freqEnd: 38, dur: 0.65, gain: 0.24, reverb: 0.45 });
    const chord = [130.81, 196.0, 261.63, 311.13];
    chord.forEach((n, i) => {
      this._voice({
        type: 'sawtooth',
        freq: n,
        detune: i % 2 ? 7 : -7,
        start: i * 0.06,
        attack: 0.03,
        dur: 0.62,
        gain: 0.07,
        filterType: 'lowpass',
        filterFreq: 1400,
        filterEnd: 460,
        pan: -0.35 + i * 0.23,
        reverb: 0.56,
        delay: 0.28,
      });
    });
    this._noise({ start: 0.06, dur: 0.34, gain: 0.11, filterType: 'bandpass', filterFreq: 1900, filterEnd: 620, filterQ: 2.2, reverb: 0.52 });
  }

  playHunterSkill() {
    if (!this.ensure()) return;
    // Visceral distorted roar + stereo formant sweep + static whip
    this._voice({ type: 'sawtooth', freq: 112, freqEnd: 42, detune: -11, dur: 0.52, gain: 0.15, filterType: 'bandpass', filterFreq: 980, filterEnd: 170, filterQ: 3.4, pan: -0.32, reverb: 0.52, delay: 0.28 });
    this._voice({ type: 'sawtooth', freq: 118, freqEnd: 46, detune: 11, dur: 0.52, gain: 0.15, filterType: 'bandpass', filterFreq: 1150, filterEnd: 210, filterQ: 3.4, pan: 0.32, reverb: 0.52, delay: 0.28 });
    this._voice({ type: 'sine', freq: 74, freqEnd: 28, dur: 0.48, gain: 0.24, reverb: 0.35 });
    this._noise({ dur: 0.32, gain: 0.18, filterType: 'bandpass', filterFreq: 2600, filterEnd: 420, filterQ: 1.5, reverb: 0.48, delay: 0.3 });
  }

  playKill() {
    if (!this.ensure()) return;
    // Deep sub impact
    this._voice({ type: 'sine', freq: 120, freqEnd: 28, dur: 0.72, gain: 0.28, reverb: 0.48 });
    // Hollow bell toll (fundamental + minor third + inharmonic bell partial)
    [220.0, 261.63, 466.16, 659.25].forEach((f, idx) => {
      this._voice({
        type: idx === 0 ? 'triangle' : 'sine',
        freq: f,
        start: 0.02 + idx * 0.015,
        dur: 0.95 - idx * 0.12,
        gain: 0.08 / (idx * 0.65 + 1),
        pan: -0.3 + idx * 0.2,
        reverb: 0.68,
        delay: 0.34,
      });
    });
    this._noise({ start: 0.04, dur: 0.45, gain: 0.15, filterType: 'bandpass', filterFreq: 760, filterEnd: 180, filterQ: 1.4, reverb: 0.55 });
  }

  playMinionSpawn() {
    if (!this.ensure()) return;
    // Spectral whisper sweep + dissonant minor-second swell
    this._noise({ dur: 0.58, attack: 0.08, gain: 0.11, filterType: 'bandpass', filterFreq: 1850, filterEnd: 540, filterQ: 3.2, pan: -0.25, reverb: 0.62, delay: 0.32 });
    this._voice({ type: 'triangle', freq: 293.66, freqEnd: 220.0, start: 0.06, attack: 0.05, dur: 0.54, gain: 0.08, pan: -0.28, reverb: 0.56, delay: 0.26 });
    this._voice({ type: 'sine', freq: 311.13, freqEnd: 233.08, start: 0.09, attack: 0.05, dur: 0.54, gain: 0.075, pan: 0.28, reverb: 0.56, delay: 0.26 });
    this._voice({ type: 'sine', freq: 110, freqEnd: 65, dur: 0.45, gain: 0.14, reverb: 0.42 });
  }

  playMysteryRoll() {
    if (!this.ensure()) return;
    // Mechanical tumbler ticks -> sparkling harmonic reveal
    for (let i = 0; i < 5; i++) {
      this._voice({
        type: 'triangle',
        freq: 480 + i * 115,
        start: i * 0.052,
        dur: 0.06,
        gain: 0.058,
        pan: -0.3 + i * 0.15,
        reverb: 0.22,
      });
    }
    const reveal = [587.33, 739.99, 880.0, 1174.66];
    reveal.forEach((n, idx) => {
      this._voice({ type: 'sine', freq: n, start: 0.28 + idx * 0.03, dur: 0.38, gain: 0.052, pan: -0.3 + idx * 0.2, reverb: 0.48, delay: 0.25 });
    });
  }

  playVictory(won) {
    if (!this.ensure()) return;
    if (won) {
      const notes = [293.66, 369.99, 440.0, 587.33, 739.99];
      notes.forEach((n, i) => {
        this._voice({ type: 'triangle', freq: n, start: i * 0.075, attack: 0.015, dur: 0.85, gain: 0.065, pan: -0.35 + i * 0.17, reverb: 0.56, delay: 0.28 });
        this._voice({ type: 'sine', freq: n * 2, start: i * 0.075 + 0.02, dur: 0.55, gain: 0.022, pan: 0.35 - i * 0.17, reverb: 0.58 });
      });
    } else {
      const notes = [293.66, 261.63, 220.0, 174.61];
      notes.forEach((n, i) => {
        this._voice({ type: 'sawtooth', freq: n, start: i * 0.11, attack: 0.025, dur: 0.75, gain: 0.055, filterType: 'lowpass', filterFreq: 720, pan: -0.25 + i * 0.16, reverb: 0.58, delay: 0.25 });
      });
    }
  }

  playBellToll() {
    if (!this.ensure()) return;
    // Deep bronze temple bell harmonic strike
    const partials = [220, 443, 668, 912];
    partials.forEach((f, idx) => {
      this._voice({
        type: 'sine',
        freq: f,
        start: idx * 0.008,
        attack: 0.006,
        dur: 1.05 - idx * 0.18,
        gain: 0.075 / (idx * 0.8 + 1),
        pan: -0.15 + idx * 0.1,
        reverb: 0.72,
        delay: 0.30,
      });
    });
  }

  playWaveClear() {
    if (!this.ensure()) return;
    const notes = [329.63, 392.0, 493.88, 659.25];
    notes.forEach((n, i) => {
      this._voice({ type: 'triangle', freq: n, start: i * 0.07, attack: 0.015, dur: 0.52, gain: 0.058, pan: -0.25 + i * 0.16, reverb: 0.45, delay: 0.22 });
    });
  }

  playPing() {
    if (!this.ensure()) return;
    this._voice({ type: 'sine', freq: 740, start: 0, attack: 0.006, dur: 0.14, gain: 0.065, reverb: 0.28 });
    this._voice({ type: 'sine', freq: 987.77, start: 0.08, attack: 0.006, dur: 0.22, gain: 0.058, reverb: 0.35 });
  }
}

export const sound = new SoundEngine();
