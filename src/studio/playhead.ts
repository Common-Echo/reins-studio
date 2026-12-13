export const clampPlayhead = (time: number, duration: number) =>
  Number.isFinite(time) ? Math.max(0, Math.min(duration, time)) : 0;

/** Engine elapsed time is relative to the selected start, UI time is absolute. */
export const playbackPosition = (from: number, elapsed: number, total: number) =>
  from + Math.min(total, Math.max(0, elapsed));

export function playheadScrollLeft(time: number, pixelsPerSecond: number, left: number, width: number): number {
  const x = time * pixelsPerSecond;
  const margin = Math.min(48, width / 3);
  if (x < left + margin) return Math.max(0, x - margin);
  if (x > left + width - margin) return Math.max(0, x - width + margin);
  return left;
}
