import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trimClip, splitClip } from './clipEdits.ts';

test('audio left and right trims are reversible and preserve the source', () => {
  const original = { id: 'one', type: 'audio', start: 2, duration: 8, audioId: 'recording', sourceOffset: .3, name: 'Take' };
  const left = trimClip(original, 'left', 2);
  assert.equal(left.start, 4);
  assert.equal(left.sourceOffset, 2.3);
  assert.equal(left.duration, 6);
  const right = trimClip(left, 'right', -3);
  assert.equal(right.duration, 3);
  assert.equal(trimClip(right, 'right', 100).duration, 6);
  const restored = trimClip(trimClip(right, 'right', 100), 'left', -100);
  assert.equal(restored.start, original.start);
  assert.equal(restored.duration, original.duration);
  assert.ok(Math.abs(restored.sourceOffset - original.sourceOffset) < 1e-9);
  assert.equal(restored.audioId, original.audioId);
});

test('piano trim leaves notes intact and splits into independently editable halves', () => {
  const notes = [{ midi: 60, start: 0, duration: 1 }, { midi: 62, start: 5, duration: 1 }];
  const original = { id: 'piano', type: 'piano', start: 0, duration: 8, notes };
  const rightTrim = trimClip(original, 'right', -2);
  assert.equal(rightTrim.duration, 6);
  assert.equal(trimClip(rightTrim, 'right', 100).duration, 8);
  assert.strictEqual(rightTrim.notes, notes);
  const halves = splitClip(original, 4, 'other');
  assert.ok(halves);
  assert.equal(halves[0].duration, 4);
  assert.equal(halves[1].sourceOffset, 4);
  assert.equal(halves[1].duration, 4);
  assert.strictEqual(halves[1].notes, notes);
  assert.equal(splitClip(original, 0, 'bad'), null);
});

test('beat snapping applies only when supplied and clips stay within bounds', () => {
  const original = { id: 'one', type: 'audio', start: 2, duration: 4, audioId: 'rec', sourceOffset: 0, name: 'Take' };
  assert.equal(trimClip(original, 'left', .3).start, 2.3);
  assert.equal(trimClip(original, 'left', .3, .5).start, 2.5);
  assert.equal(trimClip(original, 'left', -100).start, 2);
  assert.ok(Math.abs(trimClip(original, 'right', -100).duration - .05) < 1e-9);
  assert.equal(trimClip(original, 'right', 100).duration, 4);
});