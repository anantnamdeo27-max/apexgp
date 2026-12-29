/**
 * Authentic 1.6L V6 Turbo-Hybrid F1 Power Unit Web Audio Synthesizer
 *
 * Models:
 *  - Primary V6 firing frequency: f = (RPM / 60) * 3 (6-cylinder 4-stroke fires 3x per rev)
 *  - Sub-octave exhaust pulse & sawtooth harmonic bank shaped by carbon airbox/exhaust formant filters
 *  - Throttle load & exhaust valve rasp (waveshaper saturation)
 *  - High-pitched turbocharger spool & wastegate flutter
 *  - MGU-K electric whine during ERS deployment and regen braking
 *  - Seamless upshift ignition-cut pop & downshift throttle blip crackles
 *  - Tire scrub / lockup squeal (bandpass-filtered noise scaled by slip)
 *  - Aerodynamic wind rush (scaled by speed^2)
 *  - Kerb rumble vibration
 *  - 5-light race start tones & DRS activation chime
 */
export class F1AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Engine voice nodes
  private oscPrimary: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscHarm: OscillatorNode | null = null;
  private oscPulse: OscillatorNode | null = null;
  private enginePreGain: GainNode | null = null;
  private engineFilter1: BiquadFilterNode | null = null;
  private engineFilter2: BiquadFilterNode | null = null;
  private engineShaper: WaveShaperNode | null = null;
  private engineOutGain: GainNode | null = null;

  // Turbo & ERS nodes
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private ersOsc: OscillatorNode | null = null;
  private ersGain: GainNode | null = null;

  // Noise sources (tire, wind, exhaust rasp)
  private noiseBuffer: AudioBuffer | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private tireFilter: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;

  // Kerb rumble
  private kerbOsc: OscillatorNode | null = null;
  private kerbGain: GainNode | null = null;

  // State
  private initialized = false;
  private muted = false;
  private volume = 0.72;
  private lastGear = 1;
  private boostSmooth = 0;
  private shiftCutTimer = 0;
  private lastThrottle = 0;

  public async init(): Promise<void> {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    const ctx = this.ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.volume;

    // Gentle broadcast limiter/compressor so high-RPM layers stay punchy without clipping
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 14;
    compressor.ratio.value = 4.5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.12;
    this.masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    // Build reusable white noise buffer (2 seconds)
    const bufferSize = ctx.sampleRate * 2;
    this.noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // ---- Engine Core ----
    this.enginePreGain = ctx.createGain();
    this.enginePreGain.gain.value = 0.28;

    this.engineShaper = ctx.createWaveShaper();
    this.engineShaper.curve = this.makeDistortionCurve(32);
    this.engineShaper.oversample = '2x';

    // Dual formant bandpass/peaking filters for unmistakable modern V6 nasal bark
    this.engineFilter1 = ctx.createBiquadFilter();
    this.engineFilter1.type = 'lowpass';
    this.engineFilter1.frequency.value = 1800;
    this.engineFilter1.Q.value = 2.1;

    this.engineFilter2 = ctx.createBiquadFilter();
    this.engineFilter2.type = 'peaking';
    this.engineFilter2.frequency.value = 920;
    this.engineFilter2.Q.value = 1.6;
    this.engineFilter2.gain.value = 8;

    this.engineOutGain = ctx.createGain();
    this.engineOutGain.gain.value = 0.0;

    this.oscPrimary = ctx.createOscillator();
    this.oscPrimary.type = 'sawtooth';
    this.oscPrimary.frequency.value = 180;

    this.oscSub = ctx.createOscillator();
    this.oscSub.type = 'triangle';
    this.oscSub.frequency.value = 90;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.65;

    this.oscHarm = ctx.createOscillator();
    this.oscHarm.type = 'sawtooth';
    this.oscHarm.frequency.value = 360;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.28;

    this.oscPulse = ctx.createOscillator();
    this.oscPulse.type = 'square';
    this.oscPulse.frequency.value = 270;
    const pulseGain = ctx.createGain();
    pulseGain.gain.value = 0.14;

    this.oscPrimary.connect(this.enginePreGain);
    this.oscSub.connect(subGain);
    subGain.connect(this.enginePreGain);
    this.oscHarm.connect(harmGain);
    harmGain.connect(this.enginePreGain);
    this.oscPulse.connect(pulseGain);
    pulseGain.connect(this.enginePreGain);

    this.enginePreGain.connect(this.engineShaper);
    this.engineShaper.connect(this.engineFilter2);
    this.engineFilter2.connect(this.engineFilter1);
    this.engineFilter1.connect(this.engineOutGain);
    this.engineOutGain.connect(this.masterGain);

    this.oscPrimary.start();
    this.oscSub.start();
    this.oscHarm.start();
    this.oscPulse.start();

    // ---- Turbocharger Whistle ----
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2400;
    const turboFilter = ctx.createBiquadFilter();
    turboFilter.type = 'bandpass';
    turboFilter.frequency.value = 3400;
    turboFilter.Q.value = 3.0;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(turboFilter);
    turboFilter.connect(this.turboGain);
    this.turboGain.connect(this.masterGain);
    this.turboOsc.start();

    // ---- MGU-K / ERS Electric Whine ----
    this.ersOsc = ctx.createOscillator();
    this.ersOsc.type = 'triangle';
    this.ersOsc.frequency.value = 700;
    const ersFilter = ctx.createBiquadFilter();
    ersFilter.type = 'bandpass';
    ersFilter.frequency.value = 1400;
    ersFilter.Q.value = 2.0;
    this.ersGain = ctx.createGain();
    this.ersGain.gain.value = 0;
    this.ersOsc.connect(ersFilter);
    ersFilter.connect(this.ersGain);
    this.ersGain.connect(this.masterGain);
    this.ersOsc.start();

    // ---- Aerodynamic Wind Rush ----
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    // ---- Tire Scrub / Lockup Squeal ----
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = this.noiseBuffer;
    tireSrc.loop = true;
    this.tireFilter = ctx.createBiquadFilter();
    this.tireFilter.type = 'bandpass';
    this.tireFilter.frequency.value = 1350;
    this.tireFilter.Q.value = 6.5;
    this.tireGain = ctx.createGain();
    this.tireGain.gain.value = 0;
    tireSrc.connect(this.tireFilter);
    this.tireFilter.connect(this.tireGain);
    this.tireGain.connect(this.masterGain);
    tireSrc.start();

    // ---- Kerb Rumble ----
    this.kerbOsc = ctx.createOscillator();
    this.kerbOsc.type = 'sawtooth';
    this.kerbOsc.frequency.value = 32;
    const kerbLp = ctx.createBiquadFilter();
    kerbLp.type = 'lowpass';
    kerbLp.frequency.value = 150;
    this.kerbGain = ctx.createGain();
    this.kerbGain.gain.value = 0;
    this.kerbOsc.connect(kerbLp);
    kerbLp.connect(this.kerbGain);
    this.kerbGain.connect(this.masterGain);
    this.kerbOsc.start();

    this.initialized = true;
  }

  private makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
    const samples = 256;
    const buf = new ArrayBuffer(samples * 4);
    const curve = new Float32Array(buf);
    const deg = Math.PI / 180;
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public silence(): void {
    if (!this.ctx || !this.initialized) return;
    const t = this.ctx.currentTime;
    this.engineOutGain?.gain.setTargetAtTime(0, t, 0.08);
    this.turboGain?.gain.setTargetAtTime(0, t, 0.08);
    this.ersGain?.gain.setTargetAtTime(0, t, 0.08);
    this.windGain?.gain.setTargetAtTime(0, t, 0.08);
    this.tireGain?.gain.setTargetAtTime(0, t, 0.08);
    this.kerbGain?.gain.setTargetAtTime(0, t, 0.08);
  }

  public update(params: {
    rpm: number;
    maxRpm: number;
    gear: number;
    throttle: number;
    brake: number;
    speedKmh: number;
    ersDeploy: boolean;
    ersRegen: boolean;
    tireSlip: number; // 0..1+
    onKerb: boolean;
    offTrack: boolean;
    active: boolean;
    dt: number;
    cameraMode: string;
  }): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    if (!params.active) {
      this.silence();
      return;
    }

    const ctx = this.ctx;
    const t = ctx.currentTime;
    const rpmClamped = Math.max(3800, Math.min(params.maxRpm + 200, params.rpm));
    const rpmNorm = (rpmClamped - 3800) / (params.maxRpm - 3800);

    // Real 1.6L V6 4-stroke firing frequency: 3 combustion events per revolution
    const fireFreq = (rpmClamped / 60) * 3;

    // Detect shifts for ignition-cut pop / downshift blip
    if (params.gear !== this.lastGear) {
      if (params.gear > this.lastGear && params.gear > 1) {
        this.shiftCutTimer = 0.055;
        this.triggerShiftPop(false);
      } else if (params.gear < this.lastGear && params.gear >= 1) {
        this.triggerShiftPop(true);
      }
      this.lastGear = params.gear;
    }

    // Wastegate lift-off chirp when dropping throttle sharply at high boost
    if (this.lastThrottle > 0.7 && params.throttle < 0.15 && this.boostSmooth > 0.55) {
      this.triggerWastegateFlutter();
    }
    this.lastThrottle = params.throttle;

    // Smooth turbo boost pressure
    const targetBoost = Math.min(1, params.throttle * (0.3 + rpmNorm * 0.85));
    this.boostSmooth += (targetBoost - this.boostSmooth) * Math.min(1, params.dt * 5.2);

    // Ignition cut envelope
    let shiftDuck = 1.0;
    if (this.shiftCutTimer > 0) {
      this.shiftCutTimer -= params.dt;
      shiftDuck = 0.18;
    }

    // Subtle pitch detune for mechanical richness + cockpit resonance
    const isCockpit = params.cameraMode === 'cockpit' || params.cameraMode === 'tcam';
    const filterBase = isCockpit ? 1150 : 1650;

    this.oscPrimary!.frequency.setTargetAtTime(fireFreq, t, 0.012);
    this.oscSub!.frequency.setTargetAtTime(fireFreq * 0.5, t, 0.012);
    this.oscHarm!.frequency.setTargetAtTime(fireFreq * 2.0, t, 0.012);
    this.oscPulse!.frequency.setTargetAtTime(fireFreq * 1.5, t, 0.012); // V6 3rd-half harmonic rasp

    const loadVol = (0.14 + params.throttle * 0.24 + rpmNorm * 0.14) * shiftDuck;
    this.engineOutGain!.gain.setTargetAtTime(loadVol, t, 0.018);

    // Open exhaust filter sharply with throttle & RPM
    const cutoff = filterBase + rpmNorm * 2900 + params.throttle * 1400;
    this.engineFilter1!.frequency.setTargetAtTime(cutoff, t, 0.025);
    this.engineFilter2!.frequency.setTargetAtTime(600 + rpmNorm * 1100, t, 0.03);

    // Turbo spool whistle
    const turboFreq = 2100 + this.boostSmooth * 2600 + rpmNorm * 1200;
    this.turboOsc!.frequency.setTargetAtTime(turboFreq, t, 0.04);
    this.turboGain!.gain.setTargetAtTime(this.boostSmooth * 0.048 * (isCockpit ? 1.25 : 0.85), t, 0.05);

    // MGU-K electric whine
    const ersActive = params.ersDeploy || params.ersRegen;
    const ersTargetVol = params.ersDeploy ? 0.036 : params.ersRegen ? 0.028 : 0.0;
    const ersFreq = 620 + (params.speedKmh / 350) * 1800 + (params.ersDeploy ? 280 : -140);
    this.ersOsc!.frequency.setTargetAtTime(Math.max(280, ersFreq), t, 0.05);
    this.ersGain!.gain.setTargetAtTime(ersActive ? ersTargetVol : 0, t, 0.05);

    // Wind rush scales with v^2
    const speedRatio = Math.max(0, Math.min(1.2, params.speedKmh / 340));
    this.windFilter!.frequency.setTargetAtTime(320 + speedRatio * 1450, t, 0.06);
    this.windGain!.gain.setTargetAtTime(speedRatio * speedRatio * 0.14, t, 0.06);

    // Tire scrub / lockup squeal
    const slipAmt = Math.max(0, Math.min(1, (params.tireSlip - 0.18) * 1.45));
    const speedGate = params.speedKmh > 25 ? 1 : params.speedKmh / 25;
    this.tireFilter!.frequency.setTargetAtTime(1100 + slipAmt * 900 + (params.offTrack ? -450 : 0), t, 0.04);
    this.tireGain!.gain.setTargetAtTime(slipAmt * speedGate * (params.offTrack ? 0.06 : 0.11), t, 0.03);

    // Kerb rumble
    const kerbActive = (params.onKerb || params.offTrack) && params.speedKmh > 20;
    this.kerbOsc!.frequency.setTargetAtTime(22 + speedRatio * 34 + (params.offTrack ? 12 : 0), t, 0.03);
    this.kerbGain!.gain.setTargetAtTime(kerbActive ? (params.onKerb ? 0.16 : 0.09) : 0, t, 0.025);
  }

  private triggerShiftPop(isDownshift: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isDownshift ? 680 : 420, t);
    filter.frequency.exponentialRampToValueAtTime(180, t + 0.075);
    filter.Q.value = 1.4;

    const g = ctx.createGain();
    g.gain.setValueAtTime(isDownshift ? 0.22 : 0.30, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.09);
  }

  private triggerWastegateFlutter(): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(3400, t);
    osc.frequency.exponentialRampToValueAtTime(1900, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.035, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.19);
  }

  public triggerImpact(intensity: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const vol = Math.min(0.45, Math.max(0.05, intensity * 0.4));

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, t);
    lp.frequency.exponentialRampToValueAtTime(90, t + 0.22);

    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.28);
  }

  public triggerStartBeep(lightsOut: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = lightsOut ? 1120 : 560;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (lightsOut ? 0.36 : 0.16));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + (lightsOut ? 0.4 : 0.18));
  }

  public triggerDrsBeep(open: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(open ? 880 : 540, t);
    if (open) osc.frequency.exponentialRampToValueAtTime(1320, t + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  public dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
  }
}
