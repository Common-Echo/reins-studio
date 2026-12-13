import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transferClip, clipLayout, playbackMidi } from './trackMoves.ts';
import { DRUM_PADS, INSTRUMENT_RANGES } from './instruments.ts';

const audio = { id: 'a', type: 'audio', start: 2.3, duration: 3, audioId: 'original', sourceOffset: .7, sourceStart: .2, originalDuration: 8, name: 'Take' };
const song = { id: 's', name: 'Song', updatedAt: 1, tempo: 120, tracks: [
  { id: 'one', type: 'audio', name: 'Imported 1', volume: 1, clips: [audio] },
  { id: 'two', type: 'audio', name: 'Voice', volume: 1, clips: [{ ...audio, id: 'b' }] },
  { id: 'piano', type: 'piano', name: 'Piano', volume: 1, clips: [] },
] };

test('audio transfer retains timing, trim, source, destination clips and empty source track', () => {
  const result = transferClip(song, 'one', 'a', 'two');
  assert.equal(result.reason, null);
  assert.equal(result.song.tracks.length, 3);
  assert.equal(result.song.tracks[0].clips.length, 0);
  assert.equal(result.song.tracks[1].clips.length, 2);
  assert.strictEqual(result.song.tracks[1].clips[1], audio);
  assert.equal(song.tracks[0].clips.length, 1);
});
test('invalid destinations do not mutate or silently lose clips', () => {
  const result = transferClip(song, 'one', 'a', 'piano', 10);
  assert.match(result.reason, /Audio clips/);
  assert.strictEqual(result.song, song);
  assert.match(transferClip(song, 'one', 'a', 'missing').reason, /no longer/);
});
test('sideways and diagonal transfers change only start', () => {
  const moved = transferClip(song, 'one', 'a', 'two', 4).song.tracks[1].clips[1];
  assert.deepEqual(moved, { ...audio, start: 4 });
  assert.equal(transferClip(song, 'one', 'a', 'one', -1).song.tracks[0].clips[0].start, 0);
});
test('instrument transfer keeps original notes and rejects audio destinations', () => {
  const notes = [{ midi: 100, start: 0, duration: .5 }];
  const clip = { id: 'p', type: 'piano', start: .3, duration: 2, notes, sourceOffset: .1, originalDuration: 4 };
  const original = { ...song, tracks: [...song.tracks.map(t => t.id === 'piano' ? { ...t, clips: [clip] } : t), { id: 'bass', type: 'piano', instrument: 'bass-guitar', clips: [] }] };
  assert.strictEqual(transferClip(original, 'piano', 'p', 'bass').song.tracks.at(-1).clips[0], clip);
  assert.match(transferClip(original, 'piano', 'p', 'one').reason, /Instrument clips/);
  assert.strictEqual(clip.notes, notes);
});
test('overlaps merge correctly, stagger, and do not treat touching clips as overlapping', () => {
  const clips = [{ ...audio, start: 0, duration: 5 }, { ...audio, id: 'b', start: 2, duration: 4 }, { ...audio, id: 'c', start: 5, duration: 3 }];
  const layout = clipLayout(clips);
  assert.deepEqual(layout.get('a').overlaps, [[2, 5]]);
  assert.deepEqual(layout.get('b').overlaps, [[0, 4]]);
  assert.equal(layout.get('b').level, 1);
  assert.equal(layout.get('c').level, 0);
});
test('melodic destinations preserve pitches and drums map them to actual pads', () => {
  for (const instrument of Object.keys(INSTRUMENT_RANGES)) {
    for (const midi of [21, 36, 60, 100, 108]) {
      const mapped = playbackMidi(midi, instrument);
      assert.equal(mapped, midi);
    }
  }
  assert.ok(DRUM_PADS.some(pad => pad.midi === playbackMidi(60, 'drums')));
});
