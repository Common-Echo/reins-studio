import { recordingGain } from './levels';

export async function importRecording(file: File): Promise<{ blob: Blob; duration: number; normalizationGain: number }> {
  if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) {
    throw new Error('Choose an audio or video file.');
  }
  if (file.type.startsWith('audio/')) {
    const ctx = new AudioContext();
    try {
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      return { blob: file, duration: buffer.duration, normalizationGain: recordingGain(buffer) };
    } catch {
      throw new Error('This audio format cannot be played on this phone.');
    } finally {
      await ctx.close();
    }
  }
  // Route a local video through the browser's decoder into an audio-only recording.
  // This intentionally never uploads the video. It takes roughly the video's length.
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.preload = 'auto';
  video.playsInline = true;
  video.muted = false;
  const ctx = new AudioContext();
  const output = ctx.createMediaStreamDestination();
  let recorder: MediaRecorder | undefined;
  try {
    const source = ctx.createMediaElementSource(video);
    source.connect(output);
    const mime = ['audio/webm;codecs=opus', 'audio/webm'].find(type => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(output.stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    await ctx.resume();
    const converted = new Promise<Blob>((resolve, reject) => {
      recorder!.onstop = () => resolve(new Blob(chunks, { type: recorder!.mimeType || 'audio/webm' }));
      recorder!.onerror = () => reject(new Error('This video audio could not be extracted.'));
    });
    const ended = new Promise<void>((resolve, reject) => {
      video.onended = () => resolve();
      video.onerror = () => reject(new Error('Video playback failed during import.'));
    });
    recorder.start(100);
    // Start play within the file-picker's user activation, before awaiting metadata.
    const resume = ctx.resume();
    const playback = video.play();
    await Promise.all([resume, playback]);
    await ended;
    recorder.stop();
    const blob = await converted;
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    return { blob, duration: decoded.duration, normalizationGain: recordingGain(decoded) };
  } finally {
    video.pause();
    if (recorder?.state === 'recording') recorder.stop();
    await ctx.close();
    URL.revokeObjectURL(url);
  }
}