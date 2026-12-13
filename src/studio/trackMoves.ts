import type { Clip, Song, Track } from './model';
import { DRUM_PADS, type InstrumentId } from './instruments.ts';

export function moveRestriction(clip: Clip, track: Track): string | null {
  if (clip.type === track.type) return null;
  return clip.type === 'audio'
    ? 'Audio clips can only move to voice or imported audio tracks.'
    : 'Instrument clips can only move to instrument tracks.';
}

/** Transfer the visible clip without altering its original audio or notes. */
export function transferClip(song: Song, sourceId: string, clipId: string, targetId: string, start?: number): { song: Song; reason: string | null } {
  const source = song.tracks.find(track => track.id === sourceId);
  const target = song.tracks.find(track => track.id === targetId);
  const clip = source?.clips.find(item => item.id === clipId);
  if (!clip || !target) return { song, reason: 'That clip or track is no longer available.' };
  const reason = moveRestriction(clip, target);
  if (reason) return { song, reason };
  if (start !== undefined && !Number.isFinite(start)) return { song, reason: 'Choose a valid position on the timeline.' };
  const moved = start === undefined || start === clip.start ? clip : { ...clip, start: Math.max(0, start) };
  return {
    reason: null,
    song: { ...song, tracks: song.tracks.map(track => {
      if (sourceId === targetId) return track.id === sourceId ? { ...track, clips: track.clips.map(item => item.id === clipId ? moved : item) } : track;
      if (track.id === sourceId) return { ...track, clips: track.clips.filter(item => item.id !== clipId) };
      if (track.id === targetId) return { ...track, clips: [...track.clips, moved] };
      return track;
    }) },
  };
}

const intersects = (a: Clip, b: Clip) => a.start < b.start + b.duration && b.start < a.start + a.duration;

/** Overlap regions and staggered display levels are derived, never saved into the take. */
export function clipLayout(clips: Clip[]): Map<string, { level: number; overlaps: Array<[number, number]> }> {
  const result = new Map<string, { level: number; overlaps: Array<[number, number]> }>();
  for (const clip of clips) {
    const used = new Set(clips.filter(other => other.id !== clip.id && intersects(clip, other))
      .map(other => result.get(other.id)?.level).filter(level => level !== undefined));
    let level = 0;
    while (used.has(level)) level++;
    const intervals = clips.filter(other => other.id !== clip.id && intersects(clip, other))
      .map(other => [Math.max(0, other.start - clip.start), Math.min(clip.duration, other.start + other.duration - clip.start)] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    const overlaps: Array<[number, number]> = [];
    for (const interval of intervals) {
      const previous = overlaps.at(-1);
      if (previous && interval[0] <= previous[1]) previous[1] = Math.max(previous[1], interval[1]);
      else overlaps.push([...interval]);
    }
    result.set(clip.id, { level, overlaps });
  }
  return result;
}

/** Drums use the existing keyboard pad mapping; melodic destinations keep the original pitch. */
export function playbackMidi(midi: number, instrument: InstrumentId): number {
  if (instrument === 'drums') return DRUM_PADS.find(pad => pad.midi === midi)?.midi
    ?? DRUM_PADS[((midi - 60) % DRUM_PADS.length + DRUM_PADS.length) % DRUM_PADS.length].midi;
  return midi;
}
