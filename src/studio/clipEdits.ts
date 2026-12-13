import type { Clip } from './model';

export const MIN_CLIP_DURATION = 0.05;
export const clipSourceOffset = (clip: Clip) => clip.sourceOffset ?? 0;
export const clipSourceStart = (clip: Clip) => clip.sourceStart ?? clipSourceOffset(clip);
export const clipSourceEnd = (clip: Clip) => clipSourceStart(clip) + (clip.originalDuration ?? clip.duration);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Edit the visible interval only; the notes and recorded audio remain intact. */
export function trimClip(clip: Clip, edge: 'left' | 'right', delta: number, beat?: number): Clip {
  if (!Number.isFinite(delta)) return clip;
  const sourceOffset = clipSourceOffset(clip);
  const sourceStart = clipSourceStart(clip);
  const originalDuration = clip.originalDuration ?? clip.duration;
  const sourceEnd = sourceStart + originalDuration;
  const snap = (value: number) => beat ? Math.round(value / beat) * beat : value;
  if (edge === 'left') {
    const earliest = Math.max(0, clip.start - (sourceOffset - sourceStart));
    const start = clamp(snap(clip.start + delta), earliest, clip.start + clip.duration - MIN_CLIP_DURATION);
    const shift = start - clip.start;
    return { ...clip, start, duration: clip.duration - shift, sourceOffset: clamp(sourceOffset + shift, sourceStart, sourceEnd), sourceStart, originalDuration };
  }
  const end = clamp(snap(clip.start + clip.duration + delta), clip.start + MIN_CLIP_DURATION, clip.start + sourceEnd - sourceOffset);
  return { ...clip, duration: end - clip.start, sourceStart, originalDuration };
}

/** Both halves retain their own copy of the original source bounds. */
export function splitClip(clip: Clip, at: number, rightId: string): [Clip, Clip] | null {
  const leftDuration = at - clip.start;
  if (leftDuration < MIN_CLIP_DURATION || clip.duration - leftDuration < MIN_CLIP_DURATION) return null;
  const sourceStart = clipSourceStart(clip);
  const originalDuration = clip.originalDuration ?? clip.duration;
  const sourceOffset = clipSourceOffset(clip);
  return [
    { ...clip, duration: leftDuration, sourceStart, originalDuration },
    { ...clip, id: rightId, start: at, duration: clip.duration - leftDuration, sourceOffset: sourceOffset + leftDuration, sourceStart, originalDuration },
  ];
}