// Procedural Web Audio API sound effects (atmospheric old dormitory, zero external audio deps)
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  tone(freq, dur, type = 'sine', vol = 0.08, endFreq = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur);
  }

  playDoorHit() {
    this.tone(110, 0.12, 'triangle', 0.14, 48);
  }

  playDoorBreak() {
    this.tone(140, 0.35, 'sawtooth', 0.16, 36);
  }

  playBuild() {
    this.tone(320, 0.09, 'triangle', 0.09, 480);
  }

  playUpgrade() {
    this.tone(420, 0.08, 'triangle', 0.08, 560);
    setTimeout(() => this.tone(620, 0.12, 'sine', 0.08, 760), 65);
  }

  playBedClaim() {
    this.tone(240, 0.14, 'sine', 0.1, 360);
    setTimeout(() => this.tone(360, 0.18, 'sine', 0.09, 440), 90);
  }

  playHuntStart() {
    this.tone(92, 0.85, 'sawtooth', 0.14, 58);
    setTimeout(() => this.tone(138, 0.65, 'triangle', 0.11, 72), 200);
  }

  playHunterSkill() {
    this.tone(180, 0.32, 'sawtooth', 0.12, 70);
  }

  playHunterLevelUp() {
    this.tone(160, 0.25, 'sawtooth', 0.1, 240);
    setTimeout(() => this.tone(240, 0.3, 'sawtooth', 0.1, 320), 140);
  }

  playKill() {
    this.tone(220, 0.4, 'sawtooth', 0.14, 55);
  }
}

export const sound = new SoundEngine();
