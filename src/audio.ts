export class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private chargeOsc: OscillatorNode | null = null;
  private chargeGain: GainNode | null = null;
  private laserOsc: OscillatorNode | null = null;
  private laserGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.stopContinuous();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  updateContinuous(mode: "idle" | "charging" | "supercharging" | "laser", chargeLevel: number): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") {
      this.stopContinuous();
      return;
    }

    if (mode === "charging" || mode === "supercharging") {
      this.stopLaser();
      this.ensureChargeNodes();
      if (this.chargeOsc && this.chargeGain) {
        const now = this.ctx.currentTime;
        const baseFreq = mode === "supercharging" ? 135 : 95;
        this.chargeOsc.frequency.setTargetAtTime(baseFreq + chargeLevel * 220, now, 0.04);
        this.chargeGain.gain.setTargetAtTime(0.03 + chargeLevel * 0.06, now, 0.04);
      }
      return;
    }

    if (mode === "laser") {
      this.stopCharge();
      this.ensureLaserNodes();
      if (this.laserOsc && this.laserGain) {
        const now = this.ctx.currentTime;
        this.laserOsc.frequency.setTargetAtTime(160 + Math.sin(now * 28) * 18, now, 0.02);
        this.laserGain.gain.setTargetAtTime(0.055, now, 0.03);
      }
      return;
    }

    this.stopContinuous();
  }

  playExplosion(power = 1, desktopStyle = false): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.4, Math.min(2, power));

    // Sub-bass impact drop
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = "sine";
    subOsc.frequency.setValueAtTime(140 * clamped, now);
    subOsc.frequency.exponentialRampToValueAtTime(28, now + 0.36);

    subGain.gain.setValueAtTime(0.32 * Math.min(1.4, clamped), now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    subOsc.connect(subGain);
    subGain.connect(this.ctx.destination);
    subOsc.start(now);
    subOsc.stop(now + 0.43);

    // Filtered noise burst for crumbling debris
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1600 * clamped, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.45);

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.24 * Math.min(1.5, clamped), now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(this.ctx.destination);
      noise.start(now);
      noise.stop(now + 0.5);

      // Extra high-frequency glass/LCD shatter transient in desktop mode
      if (desktopStyle) {
        const glass = this.ctx.createBufferSource();
        glass.buffer = this.noiseBuffer;

        const hp = this.ctx.createBiquadFilter();
        hp.type = "bandpass";
        hp.frequency.setValueAtTime(3400, now);
        hp.frequency.exponentialRampToValueAtTime(1100, now + 0.25);
        hp.Q.value = 1.4;

        const glassGain = this.ctx.createGain();
        glassGain.gain.setValueAtTime(0.2 * Math.min(1.4, clamped), now);
        glassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

        glass.connect(hp);
        hp.connect(glassGain);
        glassGain.connect(this.ctx.destination);
        glass.start(now);
        glass.stop(now + 0.3);
      }
    }
  }

  playHammerGlass(power = 1): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.5, Math.min(1.8, power));

    // Heavy hammer strike thud
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = "triangle";
    thud.frequency.setValueAtTime(115 * clamped, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    thudGain.gain.setValueAtTime(0.32, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    thud.connect(thudGain);
    thudGain.connect(this.ctx.destination);
    thud.start(now);
    thud.stop(now + 0.2);

    // High-frequency crisp tempered glass shatter crackle
    if (this.noiseBuffer) {
      const burst = this.ctx.createBufferSource();
      burst.buffer = this.noiseBuffer;

      const hp = this.ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(2400, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      burst.connect(hp);
      hp.connect(gain);
      gain.connect(this.ctx.destination);
      burst.start(now);
      burst.stop(now + 0.24);
    }

    // Staggered glass shard tinkles
    for (let i = 0; i < 5; i++) {
      const delay = 0.015 + i * 0.028 + Math.random() * 0.02;
      const tinkle = this.ctx.createOscillator();
      const tGain = this.ctx.createGain();
      tinkle.type = "sine";
      tinkle.frequency.setValueAtTime(2400 + Math.random() * 3200, now + delay);
      tGain.gain.setValueAtTime(0.055, now + delay);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.09);
      tinkle.connect(tGain);
      tGain.connect(this.ctx.destination);
      tinkle.start(now + delay);
      tinkle.stop(now + delay + 0.1);
    }
  }

  playBeep(freq = 660, duration = 0.08): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  private ensureChargeNodes(): void {
    if (!this.ctx || this.chargeOsc) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.value = 100;
    gain.gain.value = 0.0001;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 600;

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    this.chargeOsc = osc;
    this.chargeGain = gain;
  }

  private ensureLaserNodes(): void {
    if (!this.ctx || this.laserOsc) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "square";
    osc.frequency.value = 160;
    gain.gain.value = 0.0001;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 480;
    filter.Q.value = 2.5;

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    this.laserOsc = osc;
    this.laserGain = gain;
  }

  private stopCharge(): void {
    if (this.chargeGain && this.ctx) {
      this.chargeGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.03);
    }
    if (this.chargeOsc) {
      const osc = this.chargeOsc;
      this.chargeOsc = null;
      this.chargeGain = null;
      setTimeout(() => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // ignore already stopped
        }
      }, 90);
    }
  }

  private stopLaser(): void {
    if (this.laserGain && this.ctx) {
      this.laserGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.03);
    }
    if (this.laserOsc) {
      const osc = this.laserOsc;
      this.laserOsc = null;
      this.laserGain = null;
      setTimeout(() => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // ignore already stopped
        }
      }, 90);
    }
  }

  private stopContinuous(): void {
    this.stopCharge();
    this.stopLaser();
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}
