/**
 * Zero-asset procedural Web Audio synthesizer for Rooftop Sumo (Party Animals style).
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  private chargeOsc: OscillatorNode | null = null;
  private chargeGain: GainNode | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.45, this.ctx.currentTime, 0.02);
    }
    if (muted) {
      this.stopCharge();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public startCharge(): void {
    if (this.muted || !this.ctx || !this.masterGain || this.chargeOsc) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, t);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(0.14, t + 0.06);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);

    this.chargeOsc = osc;
    this.chargeGain = gain;
  }

  public updateCharge(ratio: number): void {
    if (!this.ctx || !this.chargeOsc || !this.chargeGain) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const freq = 170 + clamped * 410;
    this.chargeOsc.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.03);
    this.chargeGain.gain.setTargetAtTime(0.08 + clamped * 0.12, this.ctx.currentTime, 0.03);
  }

  public stopCharge(): void {
    if (!this.chargeOsc || !this.chargeGain || !this.ctx) {
      this.chargeOsc = null;
      this.chargeGain = null;
      return;
    }
    const t = this.ctx.currentTime;
    const osc = this.chargeOsc;
    const gain = this.chargeGain;
    this.chargeOsc = null;
    this.chargeGain = null;

    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(Math.max(0.001, gain.gain.value), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    osc.stop(t + 0.06);
  }

  public playPunchSwing(heavy: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = heavy ? 1.8 : 2.6;
      filter.frequency.setValueAtTime(heavy ? 360 : 720, t);
      filter.frequency.exponentialRampToValueAtTime(heavy ? 1280 : 2100, t + (heavy ? 0.14 : 0.08));

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(heavy ? 0.28 : 0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.16 : 0.1));

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start(t);
      src.stop(t + (heavy ? 0.17 : 0.11));
    }

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(heavy ? 240 : 390, t);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 110 : 180, t + (heavy ? 0.12 : 0.065));
    g.gain.setValueAtTime(heavy ? 0.16 : 0.09, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.13 : 0.075));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + (heavy ? 0.14 : 0.08));
  }

  public playPunchHit(heavy: boolean, causedKO: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;

    // Crisp meaty open-palm sumo slap crack (NOT a hollow balloon pop!)
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(heavy || causedKO ? 780 : 1220, t);
      filter.Q.value = 0.95;

      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(heavy || causedKO ? 0.38 : 0.26, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.095 : 0.068));

      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.1);
    }

    // Deep weighted human chest/body thump
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(heavy || causedKO ? 155 : 195, t);
    thud.frequency.exponentialRampToValueAtTime(heavy || causedKO ? 40 : 62, t + (heavy ? 0.16 : 0.09));
    thudGain.gain.setValueAtTime(heavy || causedKO ? 0.52 : 0.34, t);
    thudGain.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.18 : 0.11));
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(t);
    thud.stop(t + (heavy ? 0.19 : 0.12));

    // Comedic human "OOF!" breathy chest-hit vocal drop
    const oof = this.ctx.createOscillator();
    const oofFilter = this.ctx.createBiquadFilter();
    const oofGain = this.ctx.createGain();
    oof.type = 'sawtooth';
    oof.frequency.setValueAtTime(heavy || causedKO ? 168 : 210, t + 0.015);
    oof.frequency.exponentialRampToValueAtTime(heavy || causedKO ? 72 : 118, t + (heavy ? 0.18 : 0.11));
    oofFilter.type = 'bandpass';
    oofFilter.frequency.setValueAtTime(520, t);
    oofFilter.Q.value = 2.4;
    oofGain.gain.setValueAtTime(0.001, t + 0.01);
    oofGain.gain.linearRampToValueAtTime(heavy || causedKO ? 0.2 : 0.12, t + 0.03);
    oofGain.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.19 : 0.12));
    oof.connect(oofFilter);
    oofFilter.connect(oofGain);
    oofGain.connect(this.masterGain);
    oof.start(t + 0.01);
    oof.stop(t + (heavy ? 0.2 : 0.13));

    // Comedic dizzy KO bell-wobble (only on full knockdown!)
    if (causedKO) {
      const bell = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const bg = this.ctx.createGain();

      bell.type = 'triangle';
      bell.frequency.setValueAtTime(420, t + 0.04);
      bell.frequency.exponentialRampToValueAtTime(290, t + 0.3);
      lfo.frequency.value = 22;
      lfoGain.gain.value = 32;
      lfo.connect(lfoGain);
      lfoGain.connect(bell.frequency);

      bg.gain.setValueAtTime(0.001, t + 0.02);
      bg.gain.linearRampToValueAtTime(0.18, t + 0.05);
      bg.gain.exponentialRampToValueAtTime(0.001, t + 0.32);

      bell.connect(bg);
      bg.connect(this.masterGain);
      lfo.start(t + 0.02);
      bell.start(t + 0.02);
      lfo.stop(t + 0.33);
      bell.stop(t + 0.33);
    }
  }

  public playBodyThud(intensity = 0.7): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const p = Math.max(0.2, Math.min(1.25, intensity));

    // Heavy 160kg concrete slam thump
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(112 + p * 26, t);
    sub.frequency.exponentialRampToValueAtTime(34, t + 0.16);
    subGain.gain.setValueAtTime(0.46 * p, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(t);
    sub.stop(t + 0.2);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(380 + p * 180, t);
      filter.frequency.exponentialRampToValueAtTime(95, t + 0.14);

      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.26 * p, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.16);
    }
  }

  public playGrab(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    // Cute plush squish pop
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, t);
    osc.frequency.exponentialRampToValueAtTime(520, t + 0.06);
    osc.frequency.exponentialRampToValueAtTime(380, t + 0.11);
    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  public playLift(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    // Playful ascending "Hup!" boing when hoisting overhead
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(290, t);
    osc.frequency.exponentialRampToValueAtTime(680, t + 0.14);
    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  public playThrow(isOverhead: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.4;
      filter.frequency.setValueAtTime(420, t);
      filter.frequency.exponentialRampToValueAtTime(2200, t + 0.18);

      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(isOverhead ? 0.34 : 0.24, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.21);

      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.22);
    }

    // Energetic YEET pitch sweep
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isOverhead ? 250 : 280, t);
    osc.frequency.exponentialRampToValueAtTime(isOverhead ? 880 : 620, t + 0.16);
    gain.gain.setValueAtTime(isOverhead ? 0.28 : 0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.19);
  }

  public playDash(): void {
    this.stopCharge();
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.6;
      filter.frequency.setValueAtTime(520, t);
      filter.frequency.exponentialRampToValueAtTime(1950, t + 0.14);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.17);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.18);
    }

    const pop = this.ctx.createOscillator();
    const popGain = this.ctx.createGain();
    pop.type = 'sine';
    pop.frequency.setValueAtTime(220, t);
    pop.frequency.exponentialRampToValueAtTime(540, t + 0.08);
    popGain.gain.setValueAtTime(0.2, t);
    popGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    pop.connect(popGain);
    popGain.connect(this.masterGain);
    pop.start(t);
    pop.stop(t + 0.1);
  }

  public playImpact(intensity = 0.7): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const power = Math.max(0.25, Math.min(1.2, intensity));

    // Heavy meaty body-to-body slam thump (zero rubber balloon boing!)
    const bonk = this.ctx.createOscillator();
    const bonkGain = this.ctx.createGain();
    bonk.type = 'sine';
    bonk.frequency.setValueAtTime(145 + power * 45, t);
    bonk.frequency.exponentialRampToValueAtTime(38, t + 0.17);
    bonkGain.gain.setValueAtTime(0.52 * power, t);
    bonkGain.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
    bonk.connect(bonkGain);
    bonkGain.connect(this.masterGain);
    bonk.start(t);
    bonk.stop(t + 0.2);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(640 + power * 240, t);
      filter.Q.value = 0.85;

      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.3 * power, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.13);
    }
  }

  public playTileWarn(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(640, t);
    osc.frequency.setValueAtTime(510, t + 0.05);
    gain.gain.setValueAtTime(0.055, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  public playTileFall(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, t);
    filter.frequency.exponentialRampToValueAtTime(90, t + 0.24);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.26);
  }

  public playKO(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(780, t);
    osc.frequency.exponentialRampToValueAtTime(135, t + 0.5);

    gain.gain.setValueAtTime(0.26, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.52);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.54);
  }

  public playTaikoStart(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    // Iconic deep Japanese Sumo Taiko double-drum strike ("DON... DOOON!")
    [
      { offset: 0, startHz: 118, endHz: 52, gain: 0.34, dur: 0.22 },
      { offset: 0.16, startHz: 102, endHz: 42, gain: 0.5, dur: 0.42 },
    ].forEach((hit) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hit.startHz, t + hit.offset);
      osc.frequency.exponentialRampToValueAtTime(hit.endHz, t + hit.offset + hit.dur);
      g.gain.setValueAtTime(0.001, t + hit.offset);
      g.gain.linearRampToValueAtTime(hit.gain, t + hit.offset + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + hit.offset + hit.dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t + hit.offset);
      osc.stop(t + hit.offset + hit.dur + 0.02);
    });
  }

  public playGuardBlock(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, t);
    osc.frequency.exponentialRampToValueAtTime(95, t + 0.085);
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  public playParry(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    // Crisp Japanese blade/bell golden parry ring!
    [987.77, 1479.98, 2217.46].forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t + idx * 0.015);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.04, t + 0.28);
      g.gain.setValueAtTime(0.001, t + idx * 0.015);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.28 : 0.16, t + idx * 0.015 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t + idx * 0.015);
      osc.stop(t + 0.36);
    });
  }

  public playShikoStomp(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    // Massive Yokozuna seismic earthquake sub-bass + concrete roar!
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(135, t);
    sub.frequency.exponentialRampToValueAtTime(28, t + 0.48);
    subG.gain.setValueAtTime(0.68, t);
    subG.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
    sub.connect(subG);
    subG.connect(this.masterGain);
    sub.start(t);
    sub.stop(t + 0.54);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(540, t);
      filter.frequency.exponentialRampToValueAtTime(85, t + 0.38);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.48, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.42);
    }

    // Heroic brassy taiko chime overtone
    const horn = this.ctx.createOscillator();
    const hg = this.ctx.createGain();
    horn.type = 'sawtooth';
    horn.frequency.setValueAtTime(220, t + 0.02);
    horn.frequency.exponentialRampToValueAtTime(330, t + 0.22);
    const hf = this.ctx.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 900;
    hg.gain.setValueAtTime(0.16, t + 0.02);
    hg.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    horn.connect(hf);
    hf.connect(hg);
    hg.connect(this.masterGain);
    horn.start(t + 0.02);
    horn.stop(t + 0.34);
  }

  public playPowerUp(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const notes = [587.33, 739.99, 880, 1174.66];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const start = t + idx * 0.055;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.22, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  public playExplosion(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const boom = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(160, t);
    boom.frequency.exponentialRampToValueAtTime(32, t + 0.36);
    bg.gain.setValueAtTime(0.62, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    boom.connect(bg);
    bg.connect(this.masterGain);
    boom.start(t);
    boom.stop(t + 0.42);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(480, t);
      filter.frequency.exponentialRampToValueAtTime(110, t + 0.32);
      filter.Q.value = 0.7;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.45, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.35);
    }
  }

  public playWindGust(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 3.2;
    filter.frequency.setValueAtTime(280, t);
    filter.frequency.exponentialRampToValueAtTime(780, t + 0.45);
    filter.frequency.exponentialRampToValueAtTime(320, t + 1.15);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.24, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 1.25);
  }

  public playCountdownTick(isGo: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    if (isGo) {
      this.playTaikoStart();
      return;
    }
    const t = this.ctx.currentTime;
    // Crisp Japanese Sumo Hyoshigi wooden clapper tick!
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1120, t);
    osc.frequency.exponentialRampToValueAtTime(680, t + 0.055);
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.08);
  }

  public playVictory(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const start = t + idx * 0.085;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.36);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * 0.3);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }
}
