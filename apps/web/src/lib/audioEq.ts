export type EqPreset = 'flat' | 'bass' | 'vocal' | 'acoustic' | 'night';

export const EQ_PRESET_LABELS: Record<EqPreset, string> = {
  flat: 'Flat',
  bass: 'Bass+',
  vocal: 'Vocal',
  acoustic: 'Acoustic',
  night: 'Night',
};

export const EQ_PRESETS: readonly EqPreset[] = ['flat', 'bass', 'vocal', 'acoustic', 'night'];

// Gains in dB for [lowshelf 100Hz, peaking 1200Hz, highshelf 8000Hz]
const PRESET_GAINS: Record<EqPreset, [number, number, number]> = {
  flat: [0, 0, 0],
  bass: [5.5, -1, 1.5],
  vocal: [-1.5, 4, 2],
  acoustic: [2.5, 1.5, 3],
  night: [-3, 1.5, -2.5],
};

interface EqNodes {
  ctx: AudioContext;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  analyser: AnalyserNode;
}

let cachedNodes: EqNodes | null = null;
let connectedElement: HTMLAudioElement | null = null;

function ensureNodes(audio: HTMLAudioElement): EqNodes | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (cachedNodes && connectedElement === audio) {
    return cachedNodes;
  }
  try {
    const ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(audio);
    const low = ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 100;

    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 1200;
    mid.Q.value = 0.9;

    const high = ctx.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.value = 8000;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.78;

    source.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(analyser);
    analyser.connect(ctx.destination);

    cachedNodes = { ctx, low, mid, high, analyser };
    connectedElement = audio;
    return cachedNodes;
  } catch {
    return null;
  }
}

/**
 * Lazily attaches a 3-band Web Audio EQ + AnalyserNode only when a non-flat preset
 * is requested. Leaves native <audio> playback untouched while preset is 'flat'.
 */
export function applyEqPreset(audio: HTMLAudioElement | undefined, preset: EqPreset): void {
  if (!audio) return;
  if (preset === 'flat' && !cachedNodes) return;

  const nodes = ensureNodes(audio);
  if (!nodes) return;

  const [lowDb, midDb, highDb] = PRESET_GAINS[preset];
  const now = nodes.ctx.currentTime;
  nodes.low.gain.setTargetAtTime(lowDb, now, 0.04);
  nodes.mid.gain.setTargetAtTime(midDb, now, 0.04);
  nodes.high.gain.setTargetAtTime(highDb, now, 0.04);

  if (nodes.ctx.state === 'suspended') {
    void nodes.ctx.resume().catch(() => {
      // Autoplay policies may keep context suspended until user gesture.
    });
  }
}

/**
 * Samples normalized FFT frequency bins (0..1) if Web Audio EQ graph is active.
 * Returns false if not initialized yet so callers can display compositor fallback bars.
 */
export function sampleFrequencyBins(out: Float32Array): boolean {
  if (!cachedNodes || cachedNodes.ctx.state !== 'running') {
    return false;
  }
  const raw = new Uint8Array(cachedNodes.analyser.frequencyBinCount);
  cachedNodes.analyser.getByteFrequencyData(raw);
  const step = Math.max(1, Math.floor(raw.length / out.length));
  for (let i = 0; i < out.length; i++) {
    const val = raw[Math.min(raw.length - 1, i * step)] ?? 0;
    out[i] = Math.max(0.14, val / 255);
  }
  return true;
}

export function resumeEqContext(): void {
  if (cachedNodes && cachedNodes.ctx.state === 'suspended') {
    void cachedNodes.ctx.resume().catch(() => {});
  }
}
