export const INSTRUMENTS = [
  { id: 'piano', name: 'Piano' },
  { id: 'drums', name: 'Drums' },
  { id: 'acoustic-guitar', name: 'Acoustic guitar' },
  { id: 'electric-guitar', name: 'Electric guitar' },
  { id: 'bass-guitar', name: 'Bass guitar' },
  { id: 'violin', name: 'Violin' },
  { id: 'flute', name: 'Flute' },
  { id: 'saxophone', name: 'Saxophone' },
  { id: 'trumpet', name: 'Trumpet' },
  { id: 'harp', name: 'Harp' },
  { id: 'bells', name: 'Bells' },
] as const;

export type InstrumentId = typeof INSTRUMENTS[number]['id'];

/** Playable concert-pitch ranges, bounded by the actual recorded note banks. */
export const INSTRUMENT_RANGES: Record<Exclude<InstrumentId, 'drums'>, readonly [number, number]> = {
  piano: [21, 108],
  'acoustic-guitar': [40, 85],
  'electric-guitar': [40, 87],
  'bass-guitar': [28, 67],
  violin: [55, 100],
  flute: [60, 96],
  saxophone: [46, 88],
  trumpet: [53, 84],
  harp: [28, 103],
  bells: [67, 96],
};

export const DRUM_PADS = [
  { midi: 36, name: 'Kick', slug: 'kick' },
  { midi: 38, name: 'Snare', slug: 'snare' },
  { midi: 39, name: 'Clap', slug: 'clap' },
  { midi: 42, name: 'Closed hi-hat', slug: 'closed-hihat' },
  { midi: 46, name: 'Open hi-hat', slug: 'open-hihat' },
  { midi: 50, name: 'High tom', slug: 'high-tom' },
  { midi: 47, name: 'Mid tom', slug: 'mid-tom' },
  { midi: 41, name: 'Floor tom', slug: 'floor-tom' },
  { midi: 49, name: 'Crash cymbal', slug: 'crash' },
  { midi: 51, name: 'Ride cymbal', slug: 'ride' },
] as const;