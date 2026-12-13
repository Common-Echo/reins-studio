/** Match the audible parts of a recording, rather than averaging in silence. */
export function recordingGain(buffer: AudioBuffer): number {
  let peak = 0;
  const stride = 4;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += stride) peak = Math.max(peak, Math.abs(data[i]));
  }
  if (peak < 0.00001) return 1; // Don't amplify a silent file into noise.

  const windowSize = Math.max(1024, Math.round(buffer.sampleRate * 0.08));
  const threshold = Math.max(0.00005, peak * 0.06);
  let activePower = 0;
  let activeCount = 0;
  for (let i = 0; i < buffer.length; i += windowSize) {
    let power = 0;
    let count = 0;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let j = i; j < Math.min(buffer.length, i + windowSize); j += stride) {
        power += data[j] * data[j];
        count++;
      }
    }
    if (!count) continue;
    if (Math.sqrt(power / count) >= threshold) {
      activePower += power;
      activeCount += count;
    }
  }
  if (!activeCount) return 1;
  const activeRms = Math.sqrt(activePower / activeCount);
  // A short mic pop must not keep the rest of a voice take inaudible.
  // Brief peaks may exceed unity here; the final soft limiter contains them.
  return Math.min(300, 0.2 / activeRms, 4 / peak);
}

/** Pick the stronger channel so out-of-phase stereo piano never cancels on a mono phone speaker. */
export function monoPianoSample(ctx: BaseAudioContext, buffer: AudioBuffer, maxGain = 8): AudioBuffer {
  let bestChannel = 0;
  let bestEnergy = -1;
  const attackSamples = Math.min(buffer.length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    let energy = 0;
    for (let i = 0; i < attackSamples; i += 4) energy += data[i] * data[i];
    if (energy > bestEnergy) { bestEnergy = energy; bestChannel = channel; }
  }
  const data = buffer.getChannelData(bestChannel);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  // Compare active 10 ms windows, not a whole plucked tail or a wind sample's
  // silence. Peak limiting alone makes sustained bass/winds much louder than
  // other instruments despite similarly high transients.
  const windowSize = Math.max(1, Math.round(buffer.sampleRate * 0.01));
  let activePower = 0;
  let activeCount = 0;
  for (let start = 0; start < Math.min(data.length, buffer.sampleRate); start += windowSize) {
    let power = 0;
    const end = Math.min(data.length, start + windowSize);
    for (let i = start; i < end; i++) power += data[i] * data[i];
    if (Math.sqrt(power / (end - start)) > peak * 0.045) {
      activePower += power;
      activeCount += end - start;
    }
  }
  const rms = activeCount ? Math.sqrt(activePower / activeCount) : 0;
  const gain = peak > 0.00001 ? Math.min(maxGain, 0.94 / peak, rms ? 0.13 / rms : maxGain) : 1;
  const mono = ctx.createBuffer(1, buffer.length, buffer.sampleRate);
  const output = mono.getChannelData(0);
  for (let i = 0; i < data.length; i++) output[i] = data[i] * gain;
  return mono;
}

/** Keep a little breath, but remove the unusually long fade-in of sampled flutes. */
export function trimFluteAttack(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBuffer {
  const data = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < Math.min(data.length, buffer.sampleRate); i++) peak = Math.max(peak, Math.abs(data[i]));
  if (peak < 0.00001) return buffer;
  let onset = 0;
  const limit = Math.min(data.length, Math.round(buffer.sampleRate * 0.6));
  while (onset < limit && Math.abs(data[onset]) < peak * 0.25) onset++;
  const trim = Math.max(0, Math.min(Math.round(buffer.sampleRate * 0.3), onset - Math.round(buffer.sampleRate * 0.03)));
  if (!trim) return buffer;
  const result = ctx.createBuffer(1, buffer.length - trim, buffer.sampleRate);
  result.copyToChannel(data.subarray(trim), 0);
  return result;
}