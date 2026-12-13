import type { TrackEffect } from './model';

export type TrackProcessing = { input: GainNode; output: GainNode; dispose(): void };

const dynamicsModules = new WeakMap<BaseAudioContext, Promise<void>>();
const clamp = (value: unknown, low: number, high: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback;
const amountOf = (effect: TrackEffect): number => clamp(effect.amount, 0, 1, 0);
const setting = (effect: TrackEffect, key: 'speed' | 'repeats' | 'threshold' | 'tone', fallback: number): number =>
  clamp(effect.settings?.[key], 0, 1, fallback);

/** A bounded fade-out window for repeats that can outlast the original clip. */
export function effectTailSeconds(effect: TrackEffect, tempo: number): number {
  if (!effect.enabled || amountOf(effect) === 0) return 0;
  const speed = setting(effect, 'speed', .5);
  const repeats = setting(effect, 'repeats', .45);
  const feedback = Math.min(.6, amountOf(effect) * (.18 + repeats * .42));
  const taps = feedback > .48 ? 7 : feedback > .3 ? 5 : 3;
  if (effect.type === 'delay') {
    const beat = 60 / clamp(tempo, 40, 240, 120);
    return beat * [0.25, 0.5, 1, 2][Math.min(3, Math.floor(speed * 4))] * taps;
  }
  if (effect.type === 'echo') return (.12 + speed * .58) * taps;
  if (effect.type === 'reverb') return 2.4;
  return 0;
}

async function ensureDynamicsModule(ctx: AudioContext): Promise<void> {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
    throw new Error('Gate and expander require AudioWorklet support in this browser.');
  }
  let pending = dynamicsModules.get(ctx);
  if (!pending) {
    pending = ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}effects-dynamics.js`);
    dynamicsModules.set(ctx, pending);
    pending.catch(() => dynamicsModules.delete(ctx));
  }
  try {
    await pending;
  } catch (error) {
    throw new Error(`Gate and expander could not load their audio processor: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function createTrackProcessing(
  ctx: AudioContext,
  effects: readonly TrackEffect[] | undefined,
  volume: number,
  tempo: number,
  output: AudioNode,
): Promise<TrackProcessing> {
  const active = (effects ?? []).filter(effect => effect.enabled);
  if (active.some(effect => effect.type === 'gate' || effect.type === 'expander')) await ensureDynamicsModule(ctx);

  const nodes: AudioNode[] = [];
  const oscillators: OscillatorNode[] = [];
  const worklets: AudioWorkletNode[] = [];
  const make = <T extends AudioNode>(node: T): T => {
    nodes.push(node);
    return node;
  };
  const gain = (value = 1): GainNode => {
    const node = make(ctx.createGain());
    node.gain.value = value;
    return node;
  };
  const input = gain();
  let tail: AudioNode = input;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const oscillator of oscillators) {
      try { oscillator.stop(); } catch { /* oscillator was not started or has stopped */ }
    }
    for (const worklet of worklets) {
      try { worklet.port.close(); } catch { /* port already closed */ }
    }
    for (const node of nodes) {
      try { node.disconnect(); } catch { /* node is already disconnected */ }
    }
  };

  const parallel = (source: AudioNode, wetPath: (branch: AudioNode) => AudioNode, wetLevel: number, preserveDry = false): AudioNode => {
    const mix = clamp(wetLevel, 0, 0.65, 0);
    const dry = gain(preserveDry ? 1 : 1 - mix);
    const wet = gain(mix);
    const sum = gain();
    source.connect(dry).connect(sum);
    wetPath(source).connect(wet).connect(sum);
    return sum;
  };

  const lfo = (frequency: number, depth: number): { oscillator: OscillatorNode; depthGain: GainNode } => {
    const oscillator = make(ctx.createOscillator());
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    const depthGain = gain(depth);
    oscillator.connect(depthGain);
    oscillator.start();
    oscillators.push(oscillator);
    return { oscillator, depthGain };
  };

  try {
    for (const effect of active) {
      const amount = amountOf(effect);
      if (amount === 0) continue;
      const speed = setting(effect, 'speed', 0.5);
      const tone = setting(effect, 'tone', 0.55);
      const repeats = setting(effect, 'repeats', 0.45);
      switch (effect.type) {
        case 'reverb': {
          const wetMix = amount * 0.5;
          tail = parallel(tail, source => {
            const sum = gain();
            const times = [0.031, 0.043, 0.059, 0.071];
            times.forEach((time, index) => {
              const delay = make(ctx.createDelay(0.12));
              delay.delayTime.value = time * (1 + index * 0.12);
              const filter = make(ctx.createBiquadFilter());
              filter.type = 'lowpass';
              filter.frequency.value = 3600 + tone * 5800;
              const feedbackValue = Math.min(0.8, 0.25 + amount * 0.33 + repeats * 0.25);
              const feedback = gain(feedbackValue);
              // Four overlapping loops should not become louder as their
              // decay length grows; leave headroom for the other tracks.
              const level = gain((1 - feedbackValue) * 0.25);
              source.connect(delay);
              delay.connect(filter);
              filter.connect(level).connect(sum);
              filter.connect(feedback).connect(delay);
            });
            return sum;
          }, wetMix, true);
          break;
        }
        case 'echo':
        case 'delay': {
          const synced = effect.type === 'delay';
          const safeTempo = clamp(tempo, 40, 240, 120);
          const beat = 60 / safeTempo;
          const time = synced ? beat * [0.25, 0.5, 1, 2][Math.min(3, Math.floor(speed * 4))] : 0.12 + speed * 0.58;
          const wetMix = amount * (synced ? 0.48 : 0.43);
          tail = parallel(tail, source => {
            const delay = make(ctx.createDelay(4));
            delay.delayTime.value = Math.min(3.9, time);
            const filter = make(ctx.createBiquadFilter());
            filter.type = 'lowpass';
            filter.frequency.value = 900 + tone * 10500;
            const feedback = gain(Math.min(0.6, amount * (0.18 + repeats * 0.42)));
            source.connect(delay);
            delay.connect(filter);
            filter.connect(feedback).connect(delay);
            return filter;
          }, wetMix);
          break;
        }
        case 'chorus': {
          tail = parallel(tail, source => {
            const delay = make(ctx.createDelay(0.06));
            delay.delayTime.value = 0.018 + amount * 0.004;
            lfo(0.12 + speed * 4.8, amount * 0.009).depthGain.connect(delay.delayTime);
            source.connect(delay);
            return delay;
          }, amount * 0.48);
          break;
        }
        case 'phaser': {
          tail = parallel(tail, source => {
            let previous: AudioNode = source;
            const stages = 4;
            for (let i = 0; i < stages; i++) {
              const filter = make(ctx.createBiquadFilter());
              filter.type = 'allpass';
              filter.frequency.value = 320 + i * 570;
              filter.Q.value = 0.7;
              previous.connect(filter);
              previous = filter;
              if (i === 1 || i === 3) {
                lfo(0.08 + speed * 2.7, amount * 750).depthGain.connect(filter.frequency);
              }
            }
            return previous;
          }, amount * 0.55);
          break;
        }
        case 'vibrato': {
          // A full wet path shifts the pitch. Mixing the unshifted original
          // back in would sound like chorus rather than vibrato.
          const delay = make(ctx.createDelay(0.04));
          delay.delayTime.value = 0.012;
          lfo(2 + speed * 6, amount * 0.002).depthGain.connect(delay.delayTime);
          tail.connect(delay);
          tail = delay;
          break;
        }
        case 'tremolo': {
          const tremolo = gain(1 - amount * 0.46);
          lfo(0.5 + speed * 9.5, amount * 0.46).depthGain.connect(tremolo.gain);
          tail.connect(tremolo);
          tail = tremolo;
          break;
        }
        case 'equalizer': {
          const settings = effect.settings;
          const bands: Array<{ type: BiquadFilterType; frequency: number; key: 'bass' | 'middle' | 'treble'; fallback: number }> = [
            { type: 'lowshelf', frequency: 180, key: 'bass', fallback: 0 },
            { type: 'peaking', frequency: 1000, key: 'middle', fallback: 0 },
            { type: 'highshelf', frequency: 5600, key: 'treble', fallback: 0 },
          ];
          let previous: AudioNode = tail;
          for (const band of bands) {
            const filter = make(ctx.createBiquadFilter());
            filter.type = band.type;
            filter.frequency.value = band.frequency;
            if (band.type === 'peaking') filter.Q.value = 0.8;
            const raw = settings?.[band.key];
            filter.gain.value = clamp(raw, -12, 12, band.fallback) * amount;
            previous.connect(filter);
            previous = filter;
          }
          tail = previous;
          break;
        }
        case 'distortion': {
          tail = parallel(tail, source => {
            const shaper = make(ctx.createWaveShaper());
            const curve = new Float32Array(2049);
            const drive = 1 + amount * 8;
            for (let i = 0; i < curve.length; i++) {
              const x = (i / (curve.length - 1)) * 2 - 1;
              curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
            }
            shaper.curve = curve;
            shaper.oversample = '2x';
            const color = make(ctx.createBiquadFilter());
            color.type = 'lowpass';
            color.frequency.value = 800 + tone * 11000;
            source.connect(shaper).connect(color);
            return color;
          }, amount * 0.62);
          break;
        }
        case 'compressor': {
          const compressor = make(ctx.createDynamicsCompressor());
          compressor.threshold.value = -6 - (1 - setting(effect, 'threshold', 0.5)) * 44;
          compressor.knee.value = 8;
          compressor.ratio.value = 1 + amount * 11;
          compressor.attack.value = 0.003;
          compressor.release.value = 0.16;
          tail.connect(compressor);
          tail = compressor;
          break;
        }
        case 'gate':
        case 'expander': {
          const processor = new AudioWorkletNode(ctx, 'rein-studio-dynamics', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [Math.min(2, ctx.destination.channelCount)],
            processorOptions: {
              mode: effect.type,
              threshold: setting(effect, 'threshold', 0.35),
              amount,
            },
          });
          nodes.push(processor);
          worklets.push(processor);
          tail.connect(processor);
          tail = processor;
          break;
        }
      }
    }
    const trackVolume = clamp(volume, 0, 2, 1);
    const outputGain = gain(trackVolume <= 1 ? Math.sqrt(trackVolume) : trackVolume);
    tail.connect(outputGain).connect(output);
    return { input, output: outputGain, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}