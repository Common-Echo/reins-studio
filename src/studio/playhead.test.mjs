import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampPlayhead, playbackPosition, playheadScrollLeft } from './playhead.ts';

test('selected positions stay on the timeline without beat rounding', () => {
  assert.equal(clampPlayhead(4.37, 30), 4.37);
  assert.equal(clampPlayhead(-4, 30), 0);
  assert.equal(clampPlayhead(50, 30), 30);
  assert.equal(clampPlayhead(NaN, 30), 0);
});
test('playback displays absolute song time, including lead-in and completion', () => {
  assert.equal(playbackPosition(12.5, -.06, 4), 12.5);
  assert.equal(playbackPosition(12.5, 1.3, 4), 13.8);
  assert.equal(playbackPosition(12.5, 100, 4), 16.5);
  assert.equal(playbackPosition(0, 2, 10), 2);
});
test('chosen/returned playhead is revealed on either side, without unnecessary scroll', () => {
  assert.equal(playheadScrollLeft(0, 64, 800, 220), 0);
  assert.equal(playheadScrollLeft(20, 64, 0, 220), 1108);
  assert.equal(playheadScrollLeft(3, 64, 100, 220), 100);
  const left = playheadScrollLeft(50, 64, 0, 220);
  assert.ok(3200 >= left && 3200 <= left + 220);
});
