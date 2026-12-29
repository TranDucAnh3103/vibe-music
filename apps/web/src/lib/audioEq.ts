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
  meter: AnalyserNode;
  normalize: GainNode;
  limiter: DynamicsCompressorNode;
}

let cachedNodes: EqNodes | null = null;
let connectedSource: MediaElementAudioSourceNode | undefined;
const sources = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();

function ensureNodes(audio?: HTMLAudioElement, overlap = false): EqNodes | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    if (!cachedNodes) {
      const ctx = new AudioCtx();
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

      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;
      const normalize = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2;
      limiter.knee.value = 0;
      limiter.ratio.value = 16;
      limiter.attack.value = 0.005;
      limiter.release.value = 0.2;
      low.connect(mid);
      mid.connect(high);
      high.connect(meter);
      meter.connect(normalize);
      normalize.connect(analyser);
      analyser.connect(ctx.destination);
      cachedNodes = { ctx, low, mid, high, analyser, meter, normalize, limiter };
    }

    if (!audio) return cachedNodes;
    let source = sources.get(audio);
    if (!source) {
      source = cachedNodes.ctx.createMediaElementSource(audio);
      sources.set(audio, source);
    }
    if (connectedSource !== source) {
      if (!overlap) connectedSource?.disconnect();
      source.connect(cachedNodes.low);
      connectedSource = source;
    }
    return cachedNodes;
  } catch {
    return null;
  }
}

/**
 * Native audio stays on its direct path until the equalizer or decoded playback uses the graph.
 */
export function applyEqPreset(audio: HTMLAudioElement | undefined, preset: EqPreset, overlap = false): void {
  if (!cachedNodes && (!audio || preset === 'flat')) return;

  const nodes = ensureNodes(audio, overlap);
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

const levels = new Float32Array(1024);
let normalizationEnabled = false;

export function setNormalization(audio: HTMLAudioElement | undefined, enabled: boolean) {
  const nodes = audio && (enabled || cachedNodes) ? ensureNodes(audio) : cachedNodes;
  if (!nodes || normalizationEnabled === enabled) return;
  normalizationEnabled = enabled;
  nodes.analyser.disconnect();
  if (enabled) {
    nodes.analyser.connect(nodes.limiter);
    nodes.limiter.connect(nodes.ctx.destination);
    resumeEqContext();
  } else {
    nodes.limiter.disconnect();
    nodes.analyser.connect(nodes.ctx.destination);
    nodes.normalize.gain.setTargetAtTime(1, nodes.ctx.currentTime, 0.15);
  }
}

export function getDecodedAudioOutput(): { context: AudioContext; input: AudioNode } | undefined {
  const nodes = ensureNodes();
  if (nodes) return { context: nodes.ctx, input: nodes.low };
}

export function updateNormalization() {
  const nodes = cachedNodes;
  if (!nodes || !normalizationEnabled || nodes.ctx.state !== 'running') return;
  nodes.meter.getFloatTimeDomainData(levels);
  let squared = 0;
  for (const sample of levels) squared += sample * sample;
  const rms = Math.sqrt(squared / levels.length);
  if (rms < 0.008) return;
  const gain = Math.max(0.35, Math.min(2, 0.12 / rms));
  nodes.normalize.gain.setTargetAtTime(gain, nodes.ctx.currentTime, 1.5);
}
export function disconnectAudioSource(audio: HTMLAudioElement) {
  const source = sources.get(audio);
  source?.disconnect();
  if (connectedSource === source) connectedSource = undefined;
}
