import type { EffectType } from './model';

export type EffectSetting = 'speed' | 'repeats' | 'threshold' | 'tone';
export type EffectDefinition = {
  name: string;
  description: string;
  explanation: string;
  soundsLike: string;
  whenToUse: string;
  setting?: EffectSetting;
};

export const EFFECT_GROUPS: ReadonlyArray<{ name: string; effects: ReadonlyArray<EffectType> }> = [
  { name: 'Space', effects: ['reverb', 'echo', 'delay'] },
  { name: 'Movement', effects: ['chorus', 'phaser', 'vibrato', 'tremolo'] },
  { name: 'Tone', effects: ['equalizer', 'distortion'] },
  { name: 'Volume control', effects: ['compressor', 'gate', 'expander'] },
];

export const EFFECT_DEFINITIONS: Record<EffectType, EffectDefinition> = {
  reverb: {
    name: 'Reverb', description: 'Give your sound a room to live in.',
    explanation: 'A sound does not vanish the moment you make it. Reverb lets it bounce around an imagined room, hall, or church before fading away.',
    soundsLike: 'The soft trail a voice leaves in a hall or a big bedroom, even after you stop singing.',
    whenToUse: 'Try it when a vocal or instrument feels too close and dry. Keep it subtle for a cozy room, or turn it up for a dreamy space.',
    setting: 'repeats',
  },
  echo: {
    name: 'Echo', description: 'Hear a fading answer to each sound.',
    explanation: 'Echo plays back a few copies of what you just heard. Each copy gets quieter, like shouting into a canyon.',
    soundsLike: 'Calling out “hey” and hearing “hey… hey…” come back, quieter each time.',
    whenToUse: 'Add it to a word, clap, or melody when you want a playful call-and-response feeling. More repeats make the answers last longer.',
    setting: 'repeats',
  },
  delay: {
    name: 'Delay', description: 'Layer timed copies behind your sound.',
    explanation: 'Delay repeats a sound in time with the beat of your song. That makes the repeats feel rhythmic and bouncy rather than random.',
    soundsLike: 'A note taps back again in time with your song, like another player following along.',
    whenToUse: 'Use it to give short notes a rhythm or to fill the spaces between sung words. More repeats keep the pattern going.',
    setting: 'repeats',
  },
  chorus: {
    name: 'Chorus', description: 'Make one sound feel like a little group.',
    explanation: 'Chorus adds a slightly moving copy of the sound, as if several people or instruments are playing almost together.',
    soundsLike: 'A few nearly matching voices or instruments playing together, gently shimmering.',
    whenToUse: 'Lovely on a lead vocal, guitar, or soft keys when you want it wider and fuller. Speed changes how quickly the shimmer moves.',
    setting: 'speed',
  },
  phaser: {
    name: 'Phaser', description: 'Sweep a soft, swirly color through your sound.',
    explanation: 'Phaser moves the tone of a sound back and forth, making a sweeping, swooshing “whoosh” without changing the notes you played.',
    soundsLike: 'A moving whoosh that seems to pass through the notes and drift back again.',
    whenToUse: 'Try it on held chords or guitar parts for a spacey, moving texture. Speed sets how fast the whoosh travels.',
    setting: 'speed',
  },
  vibrato: {
    name: 'Vibrato', description: 'Give notes a gentle pitch wiggle.',
    explanation: 'Vibrato moves a note a tiny bit higher and lower again and again, like a singer holding a note expressively.',
    soundsLike: 'A sustained note lightly bending higher and lower, like an expressive singer.',
    whenToUse: 'Use a little to make a long note feel alive, or more for a wobbly character. Speed sets how fast it wiggles.',
    setting: 'speed',
  },
  tremolo: {
    name: 'Tremolo', description: 'Pulse the loudness up and down.',
    explanation: 'Tremolo turns the volume up and down in a steady pattern. Unlike vibrato, it does not bend the note higher or lower.',
    soundsLike: 'The same note getting louder and softer in a repeating wave, without changing its pitch.',
    whenToUse: 'Great for a gentle pulse under a melody or a dramatic, choppy rhythm. Speed sets how quickly it pulses.',
    setting: 'speed',
  },
  equalizer: {
    name: 'Equalizer', description: 'Shape the low, middle, and high sounds.',
    explanation: 'Equalizer, or EQ for short, gives you three parts of the sound to shape: low Bass, the Middle where many voices sit, and bright Treble.',
    soundsLike: 'Turning Bass up adds weight, Middle brings voices forward, and Treble adds sparkle.',
    whenToUse: 'Use Bass for warmth, Middle for presence, and Treble for clarity. Pull a slider down when that part of the sound is too strong.',
  },
  distortion: {
    name: 'Distortion', description: 'Add a rough, fuzzy edge.',
    explanation: 'Distortion pushes a smooth sound into a gritty, fuzzy, crunchy one, like an electric guitar in a rock song.',
    soundsLike: 'A clean note becoming crunchy and bold, like a guitar through a pushed-up amp.',
    whenToUse: 'Try it on guitar, drums, or a vocal moment that needs attitude. Tone moves between a darker growl and brighter bite.',
    setting: 'tone',
  },
  compressor: {
    name: 'Compressor', description: 'Bring loud and quiet moments closer.',
    explanation: 'A compressor gently holds back the loudest parts. It can make a performance feel steadier and more polished without having to play it again.',
    soundsLike: 'Big peaks are gently held back, so softer details can be heard more easily.',
    whenToUse: 'Helpful when a vocal jumps between whispers and loud lines. Threshold chooses when the effect starts holding peaks back.',
    setting: 'threshold',
  },
  gate: {
    name: 'Gate', description: 'Quiet the space between sounds.',
    explanation: 'A gate closes when the track gets quiet, cutting out background hiss or room noise between phrases. It opens again when the sound gets loud enough.',
    soundsLike: 'The background hush drops away when nobody is singing or playing.',
    whenToUse: 'Try it if a recording has room noise between phrases. Threshold sets how loud a sound must be to come through; too much can cut off soft endings.',
    setting: 'threshold',
  },
  expander: {
    name: 'Expander', description: 'Make soft parts softer, naturally.',
    explanation: 'An expander turns down quiet parts so the loud parts stand out more. It is a gentler way to clean up background sound than a gate.',
    soundsLike: 'Quiet background sounds ease back while the main notes stay clear, without a sudden cut.',
    whenToUse: 'Use it to gently tidy a noisy recording while keeping its natural fades. Threshold decides which quieter sounds get pushed back.',
    setting: 'threshold',
  },
};