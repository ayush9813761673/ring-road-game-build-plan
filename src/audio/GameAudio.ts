import type { VehicleState } from '../sim/types.ts';

const LAYERS = [900, 1700, 2800, 4200, 5800, 7400];
/** Each cylinder fires slightly differently, which gives the engine its lumpy beat. */
const CYLINDERS = [1, 0.86, 1.08, 0.92];

interface Layer { rpm: number; source: AudioBufferSourceNode; gain: GainNode }

/** Every sound is synthesised here, so there are no audio files to license or download. */
export class GameAudio {
  volume = 0.8;
  private context: AudioContext | null = null;
  private master!: GainNode;
  private engine!: Layer[];
  private engineGain!: GainNode;
  private engineTone!: BiquadFilterNode;
  private skid!: GainNode;
  private skidTone!: BiquadFilterNode;
  private hiss!: GainNode;
  private wind!: GainNode;
  private windTone!: BiquadFilterNode;
  private horn!: GainNode;
  private world!: GainNode;
  private noise!: AudioBuffer;
  private lastGear = 1;

  /** Browsers only allow sound after a key press, click or tap. Safe to call repeatedly. */
  unlock(): void {
    if (this.context) {
      if (this.context.state === 'suspended' && !document.hidden) void this.context.resume();
      return;
    }
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = 0;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    this.master.connect(limiter).connect(context.destination);

    // Buildings on both sides: a short street echo shared by the car sounds.
    this.world = context.createGain();
    this.world.connect(this.master);
    const echo = context.createConvolver();
    echo.buffer = this.echoBuffer();
    const send = context.createGain();
    send.gain.value = 0.22;
    this.world.connect(send).connect(echo).connect(this.master);

    this.noise = this.noiseBuffer(2.7);
    this.buildEngine();
    this.buildAmbience();
    this.buildHorn();
    void context.resume();
    document.addEventListener('visibilitychange', () => {
      void (document.hidden ? context.suspend() : context.resume());
    });
  }

  update(state: VehicleState, paused: boolean): void {
    const c = this.context;
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;
    const ease = (param: AudioParam, value: number, seconds = 0.04) => param.setTargetAtTime(value, now, seconds);
    ease(this.master.gain, paused ? this.volume * 0.25 : this.volume, 0.12);

    // Crossfade the two recorded-speed layers either side of the current revs.
    const { rpm, load } = state;
    this.engine.forEach((layer, i) => {
      const below = LAYERS[i - 1] ?? 0;
      const above = LAYERS[i + 1] ?? Infinity;
      let weight = 0;
      if (rpm <= layer.rpm) weight = i === 0 ? 1 : Math.max((rpm - below) / (layer.rpm - below), 0);
      else weight = above === Infinity ? 1 : Math.max((above - rpm) / (above - layer.rpm), 0);
      ease(layer.gain.gain, Math.sin((weight * Math.PI) / 2), 0.02);
      ease(layer.source.playbackRate, rpm / layer.rpm, 0.02);
    });
    const revs = Math.min(rpm / 7200, 1);
    ease(this.engineGain.gain, paused ? 0 : 0.16 + revs * 0.13 + load * 0.2);
    ease(this.engineTone.frequency, 420 + revs * 1700 + load * (900 + revs * 3600), 0.05);

    if (state.gear !== this.lastGear) {
      if (state.gear > this.lastGear && load > 0) this.burst(0.09, 240, 0.35, 0);
      this.lastGear = state.gear;
    }

    const slide = paused ? 0 : Math.max(...state.wheels.map((w) => (w.grounded ? w.slide : 0)));
    const squeal = Math.min(Math.max(slide - 1.5, 0) / 8, 1);
    ease(this.skid.gain, squeal * 0.2, 0.06);
    ease(this.skidTone.frequency, 620 + Math.min(slide, 14) * 42, 0.08);

    const speed = paused ? 0 : state.speed;
    const grounded = state.wheels.some((w) => w.grounded) ? 1 : 0;
    ease(this.hiss.gain, (Math.min(speed / 30, 1) ** 1.3 * 0.2 + squeal * 0.16) * grounded, 0.08);
    ease(this.wind.gain, Math.min(speed / 40, 1) ** 2 * 0.3, 0.15);
    ease(this.windTone.frequency, 220 + speed * 14, 0.15);
    ease(this.horn.gain, state.horn && !paused ? 0.13 : 0, 0.012);
  }

  impact(strength: number): void {
    const c = this.context;
    if (!c || c.state !== 'running') return;
    const power = Math.min(strength / 10, 1);
    const now = c.currentTime;
    const thump = c.createOscillator();
    const level = c.createGain();
    thump.frequency.setValueAtTime(95 + power * 40, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.22);
    level.gain.setValueAtTime(0.2 + power * 0.6, now);
    level.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    thump.connect(level).connect(this.world);
    thump.start(now);
    thump.stop(now + 0.32);
    this.burst(0.12 + power * 0.25, 900 + power * 1500, 0.2 + power * 0.7, 0);
    if (power > 0.45) this.burst(0.5, 3800, 0.16 * power, 0.03); // glass and trim
  }

  /** A short filtered hit of noise. */
  private burst(seconds: number, frequency: number, volume: number, delay: number): void {
    const c = this.context!;
    const now = c.currentTime + delay;
    const source = c.createBufferSource();
    source.buffer = this.noise;
    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.8;
    const level = c.createGain();
    level.gain.setValueAtTime(volume, now);
    level.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    source.connect(filter).connect(level).connect(this.world);
    source.start(now, Math.random() * 2);
    source.stop(now + seconds + 0.02);
  }

  private buildEngine(): void {
    const c = this.context!;
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0;
    this.engineTone = c.createBiquadFilter();
    this.engineTone.type = 'lowpass';
    this.engineTone.Q.value = 0.9;
    // Mild overdrive makes it bark when the throttle opens the filter.
    const drive = c.createWaveShaper();
    const shape = new Float32Array(1024);
    for (let i = 0; i < shape.length; i++) shape[i] = Math.tanh((i / 511.5 - 1) * 2.4);
    drive.curve = shape;
    const body = c.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 135;
    body.gain.value = 6;
    this.engineTone.connect(drive).connect(body).connect(this.engineGain).connect(this.world);

    this.engine = LAYERS.map((rpm) => {
      const source = c.createBufferSource();
      source.buffer = this.engineBuffer(rpm);
      source.loop = true;
      const gain = c.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(this.engineTone);
      source.start();
      return { rpm, source, gain };
    });
  }

  /** A seamless loop of firing pulses for a four-cylinder engine at one speed. */
  private engineBuffer(rpm: number): AudioBuffer {
    const c = this.context!;
    const rate = c.sampleRate;
    const cycleSeconds = 120 / rpm; // one full four-stroke cycle
    const cycles = Math.max(Math.round(0.9 / cycleSeconds), 4);
    const length = Math.round(cycles * cycleSeconds * rate);
    const buffer = c.createBuffer(1, length, rate);
    const out = buffer.getChannelData(0);
    const firings = cycles * 4;
    for (let f = 0; f < firings; f++) {
      const start = (f / firings) * length;
      const power = CYLINDERS[f % 4]! * (0.94 + Math.random() * 0.12);
      const ring = Math.round(rate * 0.045);
      for (let i = 0; i < ring; i++) {
        const t = i / rate;
        // A sharp pressure pulse, the exhaust pipe ringing after it, and some combustion noise.
        const pulse = Math.exp(-t * 420) * Math.min(t * 6000, 1);
        const pipe = Math.exp(-t * 95) * (Math.sin(t * 2 * Math.PI * 118) * 0.6 + Math.sin(t * 2 * Math.PI * 247) * 0.32 + Math.sin(t * 2 * Math.PI * 515) * 0.12);
        const crackle = (Math.random() * 2 - 1) * Math.exp(-t * 260) * 0.22;
        out[Math.floor(start + i) % length]! += (pulse + pipe + crackle) * power;
      }
    }
    let mean = 0;
    let peak = 0;
    for (const v of out) mean += v / length;
    for (let i = 0; i < length; i++) { out[i]! -= mean; peak = Math.max(peak, Math.abs(out[i]!)); }
    for (let i = 0; i < length; i++) out[i]! *= 0.8 / peak;
    return buffer;
  }

  private buildAmbience(): void {
    const c = this.context!;
    const loop = (type: BiquadFilterType, frequency: number, q: number, volume: number, to: AudioNode) => {
      const source = c.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const filter = c.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = c.createGain();
      gain.gain.value = volume;
      source.connect(filter).connect(gain).connect(to);
      source.start(0, Math.random() * 2);
      return { gain, filter };
    };
    loop('highpass', 2600, 0.5, 0.035, this.master); // rain in the air
    loop('bandpass', 520, 0.6, 0.05, this.master); // rain on roofs
    this.hiss = loop('highpass', 1700, 0.4, 0, this.world).gain;
    ({ gain: this.wind, filter: this.windTone } = loop('lowpass', 300, 0.7, 0, this.master));

    // Two resonant bands close together make a wet tyre howl rather than plain noise.
    this.skid = c.createGain();
    this.skid.gain.value = 0;
    this.skid.connect(this.world);
    this.skidTone = loop('bandpass', 700, 7, 1.5, this.skid).filter;
    loop('bandpass', 1240, 5, 0.6, this.skid);
  }

  private buildHorn(): void {
    const c = this.context!;
    this.horn = c.createGain();
    this.horn.gain.value = 0;
    const tone = c.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 900;
    tone.Q.value = 0.5;
    tone.connect(this.horn).connect(this.world);
    for (const frequency of [392, 494]) {
      const oscillator = c.createOscillator();
      oscillator.type = 'sawtooth';
      oscillator.frequency.value = frequency;
      oscillator.connect(tone);
      oscillator.start();
    }
  }

  private noiseBuffer(seconds: number): AudioBuffer {
    const c = this.context!;
    const buffer = c.createBuffer(1, Math.round(seconds * c.sampleRate), c.sampleRate);
    const out = buffer.getChannelData(0);
    for (let i = 0; i < out.length; i++) out[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private echoBuffer(): AudioBuffer {
    const c = this.context!;
    const length = Math.round(1.1 * c.sampleRate);
    const buffer = c.createBuffer(2, length, c.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const out = buffer.getChannelData(channel);
      let low = 0;
      for (let i = 0; i < length; i++) {
        const t = i / c.sampleRate;
        low += ((Math.random() * 2 - 1) - low) * 0.35; // walls soak up the highs
        out[i] = low * Math.exp(-t * 5.5) * (t < 0.012 ? 0 : 1);
      }
    }
    return buffer;
  }
}
