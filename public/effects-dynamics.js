class ReinStudioDynamicsProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const settings = options.processorOptions || {};
    this.mode = settings.mode === 'expander' ? 'expander' : 'gate';
    const threshold = Number.isFinite(settings.threshold) ? Math.max(0, Math.min(1, settings.threshold)) : 0.35;
    this.thresholdDb = -52 + threshold * 52;
    this.amount = Number.isFinite(settings.amount) ? Math.max(0, Math.min(1, settings.amount)) : 0;
    this.envelope = 0;
    this.gain = 1;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    const frames = output[0].length;
    // A single peak envelope shared by every channel keeps stereo images stable.
    const attack = Math.exp(-1 / (sampleRate * 0.008));
    const release = Math.exp(-1 / (sampleRate * 0.055));
    for (let i = 0; i < frames; i++) {
      let peak = 0;
      if (input) {
        for (let channel = 0; channel < input.length; channel++) {
          peak = Math.max(peak, Math.abs(input[channel][i] || 0));
        }
      }
      const envelopeCoefficient = peak > this.envelope ? attack : release;
      this.envelope = envelopeCoefficient * this.envelope + (1 - envelopeCoefficient) * peak;
      const levelDb = 20 * Math.log10(Math.max(this.envelope, 1e-7));
      const overDb = levelDb - this.thresholdDb;
      let target;
      if (this.mode === 'gate') {
        const reduction = Math.max(0, Math.min(this.amount * 48, -overDb));
        target = Math.pow(10, -reduction / 20);
      } else {
        const ratio = 1 + this.amount * 3;
        const reduction = Math.max(0, Math.min(this.amount * 24, -overDb * (ratio - 1) / ratio));
        target = Math.pow(10, -reduction / 20);
      }
      const gainSmoothing = target < this.gain
        ? Math.exp(-1 / (sampleRate * 0.008))
        : Math.exp(-1 / (sampleRate * 0.04));
      this.gain = gainSmoothing * this.gain + (1 - gainSmoothing) * target;
      for (let channel = 0; channel < output.length; channel++) {
        const source = input && (input[channel] || (input.length === 1 ? input[0] : undefined));
        output[channel][i] = (source ? source[i] : 0) * this.gain;
      }
    }
    return true;
  }
}

registerProcessor('rein-studio-dynamics', ReinStudioDynamicsProcessor);