import { streamTrackUrl } from '../library/libraryApi';

const MIB = 1024 * 1024;

export function canDecodeGapless(duration: number, sampleRate: number, compact = false): boolean {
  return Number.isFinite(duration) && duration > 0 &&
    duration * sampleRate * 2 * 4 <= (compact ? 48 : 88) * MIB;
}

export async function decodeGapless(context: AudioContext, id: string, signal: AbortSignal, compact = false) {
  const maxEncoded = (compact ? 12 : 24) * MIB;
  const maxDecoded = (compact ? 48 : 88) * MIB;
  const response = await fetch(streamTrackUrl(id), { signal, credentials: 'same-origin' });
  if (!response.ok || response.status === 206 || !response.body ||
      Number(response.headers.get('Content-Length')) > maxEncoded) {
    await response.body?.cancel();
    throw new Error('Gapless audio is not available');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxEncoded) {
        await reader.cancel();
        throw new Error('Gapless audio exceeds the download limit');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  signal.throwIfAborted();
  const encoded = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    encoded.set(chunk, offset);
    offset += chunk.byteLength;
  }
  chunks.length = 0;
  const buffer = await context.decodeAudioData(encoded.buffer);
  signal.throwIfAborted();
  if (buffer.length * buffer.numberOfChannels * 4 > maxDecoded || !buffer.length) {
    throw new Error('Gapless audio exceeds the decoded buffer limit');
  }
  return buffer;
}

interface Segment {
  source: AudioBufferSourceNode;
  offset: number;
  rate: number;
  start: number;
  end: number;
}

/** Schedule the next buffer on the audio clock before the current buffer ends. */
export function createGaplessPlayback(context: AudioContext, input: AudioNode, onEnd: () => void) {
  const gain = context.createGain();
  let current: Segment | undefined;
  let next: { segment: Segment; onStart: () => void } | undefined;
  let connected = false;

  function release(segment: Segment) {
    segment.source.onended = null;
    segment.source.stop();
    segment.source.disconnect();
  }

  function cancelNext() {
    if (next) release(next.segment);
    next = undefined;
  }

  function stop() {
    cancelNext();
    if (current) release(current);
    current = undefined;
    if (connected) gain.disconnect();
    connected = false;
  }

  function schedule(buffer: AudioBuffer, start: number, offset: number, rate: number): Segment {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(gain);
    const segment = { source, start, offset, rate, end: start + (buffer.duration - offset) / rate };
    source.onended = () => {
      if (segment !== current) return;
      source.disconnect();
      const pending = next;
      next = undefined;
      current = pending?.segment;
      if (pending) pending.onStart();
      else {
        stop();
        onEnd();
      }
    };
    source.start(start, offset);
    return segment;
  }

  function play(buffer: AudioBuffer, offset: number, rate: number) {
    stop();
    gain.connect(input);
    connected = true;
    current = schedule(buffer, context.currentTime + 0.015, Math.min(offset, buffer.duration), rate);
  }

  return {
    context,
    play,
    stop,
    cancelNext,
    buffer: () => current?.source.buffer ?? undefined,
    position: () => current
      ? Math.min(current.source.buffer!.duration, current.offset + Math.max(0, context.currentTime - current.start) * current.rate)
      : 0,
    setVolume: (value: number) => { gain.gain.value = value; },
    prepareNext(buffer: AudioBuffer, rate: number, onStart: () => void) {
      if (!current || current.end - context.currentTime < 0.025) return false;
      cancelNext();
      next = { segment: schedule(buffer, current.end, 0, rate), onStart };
      return true;
    },
  };
}
