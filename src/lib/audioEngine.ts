import type { BuiltinTrackId } from './types';

export interface BuiltinTrackInfo {
  id: BuiltinTrackId;
  name: string;
  subtitle: string;
}

export const BUILTIN_TRACKS: BuiltinTrackInfo[] = [
  {
    id: 'builtin:moonlight',
    name: 'เปียโนแสงจันทร์ (Moonlight Piano)',
    subtitle: 'คอร์ดเปียโนนุ่ม ๆ โทนอบอุ่น ฟังสบาย',
  },
  {
    id: 'builtin:rain',
    name: 'สายฝนเบา ๆ (Soft Rain & Pad)',
    subtitle: 'เสียงฝนพรำคลอซินธ์แพดละมุน',
  },
  {
    id: 'builtin:breeze',
    name: 'ยามบ่ายสบาย ๆ (Warm Lo-fi Breeze)',
    subtitle: 'เปียโนไฟฟ้าโลไฟ จังหวะช้าผ่อนคลาย',
  },
];

/**
 * Self-contained gentle ambient audio engine (Web Audio API) + custom audio track player.
 * Works 100% offline with zero external audio URLs; starts cleanly on user gesture (iPad/Safari safe).
 */
export class GalleryAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private timerId: number | null = null;
  private activeNodes: AudioNode[] = [];
  private activeBuiltin: BuiltinTrackId | null = null;
  private volume = 0.45;
  private muted = false;

  // Custom audio element for decrypted MP3/M4A/OGG/WAV
  private audioEl: HTMLAudioElement | null = null;
  private currentBlobUrl: string | null = null;
  private onCustomEnded: (() => void) | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.08);
    }
    if (this.audioEl) {
      this.audioEl.volume = this.muted ? 0 : this.volume;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.setVolume(this.volume);
  }

  getVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const n of this.activeNodes) {
      try {
        if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
          (n as OscillatorNode).stop();
        }
        n.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    this.activeNodes = [];
    this.activeBuiltin = null;

    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.onended = null;
      this.audioEl.src = '';
    }
    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = null;
    }
    this.onCustomEnded = null;
  }

  playBuiltin(trackId: BuiltinTrackId): void {
    this.stop();
    const ctx = this.ensureContext();
    const master = this.masterGain!;
    this.activeBuiltin = trackId;

    if (trackId === 'builtin:moonlight') {
      this.startMoonlightPiano(ctx, master);
    } else if (trackId === 'builtin:rain') {
      this.startSoftRainAndPad(ctx, master);
    } else {
      this.startWarmLofiBreeze(ctx, master);
    }
  }

  async playCustomBlob(blob: Blob, loop: boolean, onEnded?: () => void): Promise<void> {
    this.stop();
    if (!this.audioEl) {
      this.audioEl = new Audio();
    }
    this.currentBlobUrl = URL.createObjectURL(blob);
    this.audioEl.src = this.currentBlobUrl;
    this.audioEl.loop = loop;
    this.audioEl.volume = this.muted ? 0 : this.volume;
    this.onCustomEnded = onEnded || null;
    this.audioEl.onended = () => {
      if (!loop && this.onCustomEnded) {
        this.onCustomEnded();
      }
    };
    await this.audioEl.play();
  }

  private playPianoNote(ctx: AudioContext, dest: AudioNode, freq: number, startTime: number, duration: number, gainPeak: number): void {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 2, startTime);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.14;

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, startTime);
    filter.frequency.exponentialRampToValueAtTime(480, startTime + duration);

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(gainPeak, startTime + 0.045);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(env);
    env.connect(dest);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.05);
    osc2.stop(startTime + duration + 0.05);
  }

  private startMoonlightPiano(ctx: AudioContext, master: GainNode): void {
    // Gentle delay echo for dreamy spaciousness
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.38;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    wet.connect(master);

    const bus = ctx.createGain();
    bus.gain.value = 0.7;
    bus.connect(master);
    bus.connect(delay);
    this.activeNodes.push(delay, fb, wet, bus);

    // Pentatonic dreamy chords (Cmaj9, Am9, Fmaj7, G6)
    const chords = [
      [261.63, 329.63, 392.0, 493.88, 587.33],
      [220.0, 261.63, 329.63, 392.0, 493.88],
      [174.61, 220.0, 261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66, 329.63, 440.0],
    ];
    let step = 0;

    const triggerBar = () => {
      if (this.activeBuiltin !== 'builtin:moonlight') return;
      const now = ctx.currentTime + 0.05;
      const chord = chords[step % chords.length];
      // Soft arpeggio
      chord.forEach((freq, idx) => {
        this.playPianoNote(ctx, bus, freq, now + idx * 0.42, 3.2, idx === 0 ? 0.22 : 0.14);
      });
      // Delicate high sparkle note
      const top = chord[2 + (step % 3)] * 2;
      this.playPianoNote(ctx, bus, top, now + 2.3, 2.4, 0.07);
      step++;
    };

    triggerBar();
    this.timerId = window.setInterval(triggerBar, 4000);
  }

  private startSoftRainAndPad(ctx: AudioContext, master: GainNode): void {
    // Pink-filtered rain noise
    const bufSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
      b6 = white * 0.115926;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1100;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.48;

    noise.connect(lp);
    lp.connect(rainGain);
    rainGain.connect(master);
    noise.start();
    this.activeNodes.push(noise, lp, rainGain);

    // Warm breathing synth pad
    const padChords = [
      [196.0, 246.94, 293.66],
      [174.61, 220.0, 261.63],
      [164.81, 196.0, 246.94],
      [146.83, 220.0, 261.63],
    ];
    let step = 0;

    const triggerPad = () => {
      if (this.activeBuiltin !== 'builtin:rain') return;
      const now = ctx.currentTime + 0.05;
      const chord = padChords[step % padChords.length];
      chord.forEach((freq) => {
        const osc = ctx.createOscillator();
        const flt = ctx.createBiquadFilter();
        const env = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        flt.type = 'lowpass';
        flt.frequency.value = 600;
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.09, now + 2.0);
        env.gain.linearRampToValueAtTime(0.0001, now + 5.8);
        osc.connect(flt);
        flt.connect(env);
        env.connect(master);
        osc.start(now);
        osc.stop(now + 6.0);
      });
      step++;
    };

    triggerPad();
    this.timerId = window.setInterval(triggerPad, 5500);
  }

  private startWarmLofiBreeze(ctx: AudioContext, master: GainNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1150;
    const bus = ctx.createGain();
    bus.gain.value = 0.75;
    bus.connect(filter);
    filter.connect(master);
    this.activeNodes.push(filter, bus);

    // Mellow jazzy lo-fi progression (Dm9 - G13 - Cmaj9 - A7b9-soft)
    const chords = [
      [146.83, 261.63, 329.63, 349.23],
      [196.0, 246.94, 329.63, 349.23],
      [130.81, 246.94, 293.66, 329.63],
      [110.0, 220.0, 261.63, 329.63],
    ];
    let step = 0;

    const triggerLofi = () => {
      if (this.activeBuiltin !== 'builtin:breeze') return;
      const now = ctx.currentTime + 0.05;
      const chord = chords[step % chords.length];
      chord.forEach((freq, i) => {
        this.playPianoNote(ctx, bus, freq, now + i * 0.06, 2.9, i === 0 ? 0.19 : 0.11);
      });
      // Soft second gentle pulse
      chord.slice(1).forEach((freq, i) => {
        this.playPianoNote(ctx, bus, freq, now + 1.85 + i * 0.08, 1.8, 0.07);
      });
      step++;
    };

    triggerLofi();
    this.timerId = window.setInterval(triggerLofi, 3600);
  }
}

export const audioEngine = new GalleryAudioEngine();
