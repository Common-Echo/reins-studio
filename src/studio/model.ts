import type { InstrumentId } from './instruments';

export type EffectType =
  | 'reverb' | 'echo' | 'delay'
  | 'chorus' | 'phaser' | 'vibrato' | 'tremolo'
  | 'equalizer' | 'distortion'
  | 'compressor' | 'gate' | 'expander';
export type EffectSettings = {
  speed?: number; repeats?: number; threshold?: number; tone?: number;
  bass?: number; middle?: number; treble?: number;
};
export type TrackEffect = {
  id: string; type: EffectType; enabled: boolean; amount: number; settings?: EffectSettings;
};
export type Note = { midi: number; start: number; duration: number };
export type PianoClip = {
  id: string; type: 'piano'; start: number; duration: number; notes: Note[];
  sourceOffset?: number; sourceStart?: number; originalDuration?: number;
};
export type AudioClip = {
  id: string; type: 'audio'; start: number; duration: number;
  audioId: string; sourceOffset: number; name: string; normalizationGain?: number; normalizationVersion?: number;
  sourceStart?: number; originalDuration?: number;
};
export type Clip = PianoClip | AudioClip;
export type Track = {
  id: string; name: string; type: 'piano' | 'audio'; volume: number; clips: Clip[];
  shade?: string; instrument?: InstrumentId; effects?: TrackEffect[];
};
export type Song = {
  id: string; name: string; tempo: number; tracks: Track[]; updatedAt: number;
};

export function createSong(name = 'Untitled song'): Song {
  return { id: crypto.randomUUID(), name, tempo: 120, tracks: [], updatedAt: Date.now() };
}

export function createTrack(type: 'piano' | 'audio', name?: string, instrument?: InstrumentId): Track {
  return { id: crypto.randomUUID(), type, name: name || (type === 'piano' ? 'Piano' : 'Voice'), instrument: type === 'piano' ? instrument ?? 'piano' : undefined, volume: 1, clips: [] };
}