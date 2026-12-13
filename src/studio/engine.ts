import type { Note, Song, Track } from './model';
import { getAudio } from './storage';
import { monoPianoSample, recordingGain, trimFluteAttack } from './levels';
import { DRUM_PADS, INSTRUMENT_RANGES, type InstrumentId } from './instruments';
import { createTrackProcessing, effectTailSeconds, type TrackProcessing } from './audio-effects';
import { playbackMidi } from './trackMoves';
import { playbackPosition } from './playhead';

const SAMPLE_NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];
const sampleUrl = (midi: number) => `${import.meta.env.BASE_URL}piano/${SAMPLE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}.mp3`;
type SampleManifest = Record<string, number[]>;
const HELD_INSTRUMENTS: ReadonlyArray<InstrumentId> = ['violin', 'flute', 'saxophone', 'trumpet'];
// Loop markers from the FreePats tenor saxophone SFZ (48 kHz originals).
const SAX_LOOP_POINTS: Record<number, readonly [number, number]> = {
  46: [1.665, 5.569], 48: [1.154, 6.367], 50: [1.778, 6.804],
  52: [1.240, 7.824], 54: [2.355, 9.144], 56: [5.129, 9.367],
  58: [0.872, 5.651], 60: [1.108, 5.155], 62: [0.914, 5.617],
  64: [0.838, 6.013], 66: [1.031, 5.868], 68: [1.808, 6.798],
  70: [0.826, 6.729], 72: [1.896, 8.502], 74: [1.202, 7.412],
  76: [1.049, 6.655], 78: [0.704, 5.800], 80: [1.599, 4.473],
  82: [0.468, 5.477], 84: [0.908, 5.578], 86: [1.177, 4.774],
  88: [0.633, 4.079],
};

export class StudioEngine {
  private context?: AudioContext;
  private samples = new Map<string, Promise<AudioBuffer>>();
  private manifest?: Promise<SampleManifest>;
  private audioCache = new Map<string, AudioBuffer>();
  private sources = new Set<AudioBufferSourceNode>();
  private clicks = new Set<OscillatorNode>();
  private timer?: number;
  private finishTimer?: number;
  private clickTimer?: number;
  private metronome = false;
  private recorder?: MediaRecorder;
  private stream?: MediaStream;
  private chunks: Blob[] = [];
  private recordStart = 0;
  private recordedNotes: Note[] = [];
  private heldNotes = new Set<Note>();
  private recordingPiano = false;
  private masterVolume = 1;
  private output?: GainNode;
  private trackChains = new Map<string, { input: GainNode; processing: TrackProcessing; signature: string }>();
  private retiringChains = new Map<TrackProcessing, number>();
  private graphRevisions = new Map<string, number>();
  private graphEpoch = 0;

  setMasterVolume(value: number): void {
    this.masterVolume = Math.max(0, Math.min(2, value));
    if (this.output && this.context) this.output.gain.setTargetAtTime(this.volumeGain(this.masterVolume), this.context.currentTime, 0.015);
  }
  setMetronome(enabled: boolean): void {
    this.metronome = enabled;
  }

  private async ctx(resume = true): Promise<AudioContext> {
    if (!this.context) this.context = new AudioContext();
    if (resume) await this.context.resume();
    return this.context;
  }

  private destination(): GainNode {
    const ctx = this.context!;
    if (!this.output) {
      const gain = ctx.createGain();
      gain.gain.value = this.volumeGain(this.masterVolume);
      // Unity below 80% of digital full-scale: normal playback keeps its
      // dynamics. Only boosted peaks are rounded off before reaching the DAC.
      const ceilingInput = ctx.createGain();
      ceilingInput.gain.value = 0.5;
      const ceiling = ctx.createWaveShaper();
      const curve = new Float32Array(8192);
      for (let i = 0; i < curve.length; i++) {
        const signal = (i / (curve.length - 1) * 2 - 1) * 2;
        const magnitude = Math.abs(signal);
        const limited = magnitude <= 0.8 ? magnitude : 0.8 + 0.18 * (1 - Math.exp(-(magnitude - 0.8) / 0.18));
        curve[i] = Math.sign(signal) * limited;
      }
      ceiling.curve = curve;
      ceiling.oversample = '4x';
      gain.connect(ceilingInput).connect(ceiling).connect(ctx.destination);
      this.output = gain;
    }
    return this.output;
  }

  /** The stable input keeps notes already playing routed through live effect edits. */
  async setTrackEffects(track: Track, tempo: number): Promise<void> {
    const ctx = await this.ctx();
    const signature = JSON.stringify([track.effects ?? [], track.volume, tempo]);
    if (this.trackChains.get(track.id)?.signature === signature) return;
    const epoch = this.graphEpoch;
    const revision = (this.graphRevisions.get(track.id) ?? 0) + 1;
    this.graphRevisions.set(track.id, revision);
    const processing = await createTrackProcessing(ctx, track.effects, track.volume, tempo, this.destination());
    if (epoch !== this.graphEpoch || this.graphRevisions.get(track.id) !== revision) {
      processing.dispose();
      return;
    }
    const existing = this.trackChains.get(track.id);
    const input = existing?.input ?? ctx.createGain();
    if (existing) processing.output.gain.setValueAtTime(0, ctx.currentTime);
    input.connect(processing.input);
    if (existing) {
      const now = ctx.currentTime;
      const previous = existing.processing;
      previous.output.gain.cancelScheduledValues(now);
      previous.output.gain.setValueAtTime(previous.output.gain.value, now);
      previous.output.gain.linearRampToValueAtTime(0, now + .065);
      processing.output.gain.linearRampToValueAtTime(this.volumeGain(track.volume), now + .065);
      const timer = window.setTimeout(() => {
        try { input.disconnect(previous.input); } catch { /* already disconnected by stop */ }
        previous.dispose();
        this.retiringChains.delete(previous);
      }, 180);
      this.retiringChains.set(previous, timer);
    }
    this.trackChains.set(track.id, { input, processing, signature });
  }

  private async sampleRoots(instrument: InstrumentId): Promise<number[]> {
    if (instrument === 'drums') return DRUM_PADS.map(pad => pad.midi);
    this.manifest ??= fetch(`${import.meta.env.BASE_URL}samples/manifest.json`)
      .then(response => {
        if (!response.ok) throw new Error('Instrument sample list could not be loaded.');
        return response.json() as Promise<SampleManifest>;
      }).catch(error => { this.manifest = undefined; throw error; });
    const roots = (await this.manifest)[instrument];
    if (!Array.isArray(roots) || !roots.length) throw new Error(`No samples are available for ${instrument}.`);
    return roots;
  }

  async prepareInstrument(instrument: InstrumentId): Promise<void> {
    const roots = await this.sampleRoots(instrument);
    await Promise.all(roots.map(root => this.sample(root, instrument)));
  }

  private async sample(midi: number, instrument: InstrumentId = 'piano', extendedPlaybackRange = false): Promise<{ buffer: AudioBuffer; root: number }> {
    const ctx = await this.ctx(false);
    let roots: number[];
    if (instrument === 'drums') {
      if (!DRUM_PADS.some(pad => pad.midi === midi)) throw new Error(`Drum pad ${midi} is not available.`);
      roots = [midi];
    } else {
      const [low, high] = INSTRUMENT_RANGES[instrument];
      // A moved take keeps its melody: playback can retune the closest sample
      // beyond the keyboard's normal range without rewriting the stored notes.
      if (!Number.isInteger(midi) || midi < 0 || midi > 127 || (!extendedPlaybackRange && (midi < low || midi > high))) throw new Error(`${instrument} cannot play ${midi}; its range is ${low}–${high}.`);
      roots = await this.sampleRoots(instrument);
    }
    const root = roots.reduce((best, n) => Math.abs(midi - n) < Math.abs(midi - best) ? n : best, roots[0]);
    const key = `${instrument}:${root}`;
    let buffer = this.samples.get(key);
    if (!buffer) {
      const url = instrument === 'piano' ? sampleUrl(root) : instrument === 'drums'
        ? `${import.meta.env.BASE_URL}samples/drums/${DRUM_PADS.find(pad => pad.midi === midi)!.slug}.mp3`
        : `${import.meta.env.BASE_URL}samples/${instrument}/${root}.mp3`;
      buffer = (async () => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`${instrument} sample could not be loaded (${response.status}).`);
        const mono = monoPianoSample(ctx, await ctx.decodeAudioData(await response.arrayBuffer()), instrument === 'piano' ? 8 : 40);
        return instrument === 'flute' ? trimFluteAttack(ctx, mono) : mono;
      })().catch(error => { this.samples.delete(key); throw error; });
      this.samples.set(key, buffer);
    }
    return { buffer: await buffer, root };
  }

  private sound(midi: number, buffer: AudioBuffer, root: number, when: number, instrument: InstrumentId, length?: number, destination?: AudioNode, offsetSeconds = 0, cutoffAt?: number): () => void {
    const ctx = this.context!;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = instrument === 'drums' ? 1 : 2 ** ((midi - root) / 12);
    if (HELD_INSTRUMENTS.includes(instrument) && buffer.duration > 2) {
      const loop = instrument === 'saxophone' ? SAX_LOOP_POINTS[root] : undefined;
      source.loop = true;
      source.loopStart = loop?.[0] ?? Math.min(0.9, buffer.duration * 0.18);
      source.loopEnd = loop?.[1] ?? buffer.duration - 0.8;
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(1, when + 0.012);
    source.connect(gain).connect(destination || this.destination());
    source.start(when, Math.min(Math.max(0, offsetSeconds * source.playbackRate.value), Math.max(0, buffer.duration - 0.001)));
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
    let stopped = false;
    const release = (at: number) => {
      if (stopped) return;
      stopped = true;
      // Plucked and struck recordings ring out naturally; key-up only stops
      // held bow/wind notes. Recording still tracks the actual key duration.
      if (!HELD_INSTRUMENTS.includes(instrument)) return;
      gain.gain.setTargetAtTime(0.0001, at, 0.08);
      try { source.stop(at + 0.38); } catch { /* source already finished */ }
    };
    if (length !== undefined) release(when + Math.max(0.02, length));
    // An inward right trim hides everything after the clip edge, including
    // the natural tail of a plucked note that began just before that edge.
    if (cutoffAt !== undefined) {
      gain.gain.setTargetAtTime(0.0001, Math.max(when, cutoffAt - 0.008), 0.002);
      try { source.stop(cutoffAt + 0.05); } catch { /* source already finished */ }
    }
    return () => release(ctx.currentTime);
  }

  async playNote(midi: number, instrument: InstrumentId = 'piano', track?: Track, tempo = 120): Promise<() => void> {
    const ctx = await this.ctx();
    const { buffer, root } = await this.sample(midi, instrument);
    if (track) await this.setTrackEffects(track, tempo);
    const trackOutput = track ? this.trackChains.get(track.id)?.input : undefined;
    if (track && !trackOutput) throw new Error('Track sound path could not be prepared.');
    const note: Note = { midi, start: Math.max(0, ctx.currentTime - this.recordStart), duration: 0 };
    if (this.recordingPiano && ctx.currentTime >= this.recordStart) {
      this.recordedNotes.push(note);
      this.heldNotes.add(note);
    }
    const release = this.sound(midi, buffer, root, ctx.currentTime, instrument, undefined, trackOutput);
    return () => {
      release();
      if (this.heldNotes.delete(note)) note.duration = Math.max(0.04, ctx.currentTime - this.recordStart - note.start);
    };
  }

  private click(when: number, accent: boolean): void {
    const ctx = this.context!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = accent ? 1040 : 780;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.22 : 0.14, when + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);
    osc.connect(gain).connect(this.destination());
    osc.start(when);
    osc.stop(when + 0.06);
    this.clicks.add(osc);
    osc.onended = () => this.clicks.delete(osc);
  }

  async play(song: Song, onTime: (seconds: number) => void, onFinish: () => void, countIn = false, from = 0): Promise<void> {
    this.stopPlayback();
    const ctx = await this.ctx();
    from = Math.max(0, from);
    const scheduled: Array<{ kind: 'piano'; trackId: string; instrument: InstrumentId; midi: number; time: number; length: number; offset: number; cutoff?: number } |
      { kind: 'audio'; trackId: string; buffer: AudioBuffer; time: number; duration: number; offset: number; normalizationGain: number }> = [];
    let total = 0;
    for (const track of song.tracks) {
      await this.setTrackEffects(track, song.tempo);
      for (const clip of track.clips) {
        if (clip.start + clip.duration <= from) continue;
        total = Math.max(total, clip.start + clip.duration - from);
        if (clip.type === 'piano') {
          const visibleStart = clip.sourceOffset ?? 0;
          const visibleEnd = visibleStart + clip.duration;
          const fullEnd = (clip.sourceStart ?? 0) + (clip.originalDuration ?? clip.duration);
          const cutoff = visibleEnd < fullEnd - 0.001 ? clip.start + clip.duration - from : undefined;
          for (const note of clip.notes) {
            const noteStart = Math.max(note.start, visibleStart);
            const noteEnd = Math.min(note.start + note.duration, visibleEnd);
            const absoluteStart = clip.start + noteStart - visibleStart;
            const elapsed = Math.max(0, from - absoluteStart);
            if (noteEnd - noteStart - elapsed <= 0) continue;
            scheduled.push({ kind: 'piano', trackId: track.id, instrument: track.instrument ?? 'piano', midi: playbackMidi(note.midi, track.instrument ?? 'piano'), time: Math.max(0, absoluteStart - from), length: noteEnd - noteStart - elapsed, offset: noteStart - note.start + elapsed, cutoff });
          }
        } else {
          const elapsed = Math.max(0, from - clip.start);
          let buffer = this.audioCache.get(clip.audioId);
          if (!buffer) {
            buffer = await ctx.decodeAudioData(await (await getAudio(clip.audioId)).arrayBuffer());
            this.audioCache.set(clip.audioId, buffer);
          }
          // Earlier clips used peak-capped gain that could silence a whole voice
          // take after one loud transient. Recalculate those with the new rule.
          const normalizationGain = clip.normalizationVersion === 2 && clip.normalizationGain !== undefined
            ? clip.normalizationGain : recordingGain(buffer);
          scheduled.push({ kind: 'audio', trackId: track.id, buffer, time: Math.max(0, clip.start - from), duration: clip.duration - elapsed, offset: clip.sourceOffset + elapsed, normalizationGain });
        }
      }
    }
    const samples = new Map<string, { buffer: AudioBuffer; root: number }>();
    for (const event of scheduled) if (event.kind === 'piano' && !samples.has(`${event.instrument}:${event.midi}`))
      samples.set(`${event.instrument}:${event.midi}`, await this.sample(event.midi, event.instrument, true));
    const sampleTail = Math.min(8, Math.max(0, ...scheduled.map(event => {
      if (event.kind !== 'piano' || HELD_INSTRUMENTS.includes(event.instrument)) return 0;
      const { buffer, root } = samples.get(`${event.instrument}:${event.midi}`)!;
      const rate = event.instrument === 'drums' ? 1 : 2 ** ((event.midi - root) / 12);
      return event.time + buffer.duration / rate - total;
    })));
    const beat = 60 / Math.max(40, Math.min(240, song.tempo || 120));
    const effectTail = Math.min(12, Math.max(0, ...song.tracks.map(track => {
      if (!track.clips.length) return 0;
        const lastClip = Math.max(0, ...track.clips.map(clip => clip.start + clip.duration - from));
      const tail = (track.effects ?? []).reduce((seconds, effect) => seconds + effectTailSeconds(effect, song.tempo), 0);
      return lastClip + tail - total;
    })));
    const lead = countIn ? beat * 4 : 0;
    const start = ctx.currentTime + 0.06 + lead;
    this.recordStart = start;
    if (countIn) for (let i = 0; i < 4; i++) this.click(start - lead + i * beat, i === 0);
    let beatIndex = 0;
    const schedule = () => {
      while (start + beatIndex * beat < ctx.currentTime + 0.3) {
        if (!this.recordingPiano && !this.recorder && beatIndex * beat > total + 0.001) break;
        if (this.metronome) this.click(start + beatIndex * beat, beatIndex % 4 === 0);
        beatIndex++;
      }
    };
    schedule();
    this.clickTimer = window.setInterval(schedule, 100);
    for (const event of scheduled) {
      const trackOutput = this.trackChains.get(event.trackId)?.input;
      if (!trackOutput) throw new Error('Track sound path could not be prepared.');
      if (event.kind === 'piano') {
        const { buffer, root } = samples.get(`${event.instrument}:${event.midi}`)!;
        this.sound(event.midi, buffer, root, start + event.time, event.instrument, event.length, trackOutput, event.offset, event.cutoff === undefined ? undefined : start + event.cutoff);
      } else if (event.duration > 0) {
        const source = ctx.createBufferSource();
        source.buffer = event.buffer;
        const gain = ctx.createGain();
        gain.gain.value = event.normalizationGain;
        source.connect(gain).connect(trackOutput);
        const available = Math.max(0, event.buffer.duration - event.offset);
        if (!available) continue;
        source.start(start + event.time, event.offset, Math.min(event.duration, available));
        this.sources.add(source);
        source.onended = () => this.sources.delete(source);
      }
    }
    onTime(from);
    this.timer = window.setInterval(() => onTime(playbackPosition(from, ctx.currentTime - start, total)), 35);
    this.finishTimer = window.setTimeout(() => {
      if (!this.recordingPiano && !this.recorder) {
        this.stopPlayback();
        onTime(from + total);
        onFinish();
      }
    }, (total + Math.min(12, sampleTail + effectTail) + lead + 0.15) * 1000);
  }

  private stopPlayback(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.finishTimer) clearTimeout(this.finishTimer);
    if (this.clickTimer) clearInterval(this.clickTimer);
    this.timer = undefined;
    this.finishTimer = undefined;
    this.clickTimer = undefined;
    for (const source of this.sources) {
      try { source.stop(); } catch { /* source has ended */ }
    }
    this.sources.clear();
    for (const click of this.clicks) {
      try { click.stop(); } catch { /* already finished */ }
    }
    this.clicks.clear();
    this.graphEpoch++;
    this.graphRevisions.clear();
    for (const chain of this.trackChains.values()) {
      chain.input.disconnect();
      chain.processing.dispose();
    }
    this.trackChains.clear();
    for (const [processing, timer] of this.retiringChains) {
      clearTimeout(timer);
      processing.dispose();
    }
    this.retiringChains.clear();
  }

  private volumeGain(value: number): number {
    const position = Math.max(0, Math.min(2, value));
    return position <= 1 ? Math.sqrt(position) : position;
  }
  stop(): void {
    this.stopPlayback();
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.releaseMicrophone();
    this.recorder = undefined;
  }

  async startInstrumentRecording(song: Song, instrument: InstrumentId, recordingTrackId: string, hearOtherTracks = false, countIn = false, from = 0): Promise<void> {
    if (!instrument) throw new Error('Select an instrument first.');
    this.recordedNotes = [];
    this.heldNotes.clear();
    // Do not spend the first beat downloading a note or drum hit.
    await this.prepareInstrument(instrument);
    const backingSong = { ...song, tracks: hearOtherTracks ? song.tracks.filter(track => track.id !== recordingTrackId) : [] };
    await this.play(backingSong, () => {}, () => {}, countIn, from);
    this.recordingPiano = true;
    // Do not show the keys as "recording" before the scheduled start.
    // Even without count-in, playback starts slightly ahead of currentTime.
    const waitMs = Math.max(0, (this.recordStart - this.context!.currentTime) * 1000);
    if (waitMs > 0) await new Promise<void>(resolve => window.setTimeout(resolve, waitMs));
  }
  stopInstrumentRecording(): Note[] {
    const ctx = this.context;
    for (const note of this.heldNotes) note.duration = Math.max(0.04, (ctx?.currentTime || this.recordStart) - this.recordStart - note.start);
    this.heldNotes.clear();
    this.recordingPiano = false;
    this.stopPlayback();
    return this.recordedNotes.map(note => ({ ...note }));
  }

  async startVoiceRecording(song: Song, recordingTrackId: string, hearOtherTracks = false, countIn = false, from = 0): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone recording needs a secure connection and microphone permission.');
    const backingSong = { ...song, tracks: hearOtherTracks ? song.tracks.filter(track => track.id !== recordingTrackId) : [] };
    // Only preload accompaniment when it is enabled. Android may route
    // playback to the quieter call speaker while a mic track is live.
    const ctx = await this.ctx();
    for (const track of backingSong.tracks) {
      for (const clip of track.clips) {
        if (clip.start + clip.duration <= from) continue;
        if (clip.type === 'piano') {
          for (const note of clip.notes) await this.sample(playbackMidi(note.midi, track.instrument ?? 'piano'), track.instrument ?? 'piano', true);
        } else if (!this.audioCache.has(clip.audioId)) {
          this.audioCache.set(clip.audioId, await ctx.decodeAudioData(await (await getAudio(clip.audioId)).arrayBuffer()));
        }
      }
    }
    // Count in before requesting the mic, so an Android device cannot stay
    // routed to its quiet call speaker through the count-in.
    if (countIn) {
      const beatMs = 60_000 / Math.max(40, Math.min(240, song.tempo || 120));
      const start = ctx.currentTime + 0.06;
      for (let i = 0; i < 4; i++) this.click(start + i * beatMs / 1000, i === 0);
      await new Promise<void>(resolve => window.setTimeout(resolve, beatMs * 4));
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    try {
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
      this.chunks = [];
      this.recorder.ondataavailable = event => { if (event.data.size) this.chunks.push(event.data); };
      await this.play(backingSong, () => {}, () => {}, false, from);
      this.recorder.start(100);
    } catch (error) {
      this.releaseMicrophone();
      this.recorder = undefined;
      throw error;
    }
  }
  private releaseMicrophone(): void {
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = undefined;
  }
  async stopVoiceRecording(latencyMs: number): Promise<{ blob: Blob; sourceOffset: number; duration: number; normalizationGain: number }> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === 'inactive') throw new Error('No voice recording is active.');
    this.stopPlayback();
    let blob: Blob;
    try {
      blob = await new Promise<Blob>((resolve, reject) => {
        recorder.onerror = () => reject(new Error('The voice recording could not be saved.'));
        recorder.onstop = () => resolve(new Blob(this.chunks, { type: recorder.mimeType || 'audio/webm' }));
        recorder.stop();
        this.releaseMicrophone();
      });
    } finally {
      this.releaseMicrophone();
      this.recorder = undefined;
    }
    const ctx = await this.ctx();
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    // Account for the device's output latency and its extra microphone/encoding delay.
    const automaticMs = ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000 + 80;
    const sourceOffset = Math.min(Math.max(0, (automaticMs + latencyMs) / 1000), Math.max(0, buffer.duration - 0.05));
    return { blob, sourceOffset, duration: Math.max(0.05, buffer.duration - sourceOffset), normalizationGain: recordingGain(buffer) };
  }
  dispose(): void {
    this.stop();
    void this.context?.close();
  }
}