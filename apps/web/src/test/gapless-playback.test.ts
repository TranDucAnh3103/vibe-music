import { describe, expect, it, vi } from 'vitest';
import { createGaplessPlayback } from '../features/player/gaplessPlayback';

function createSource() {
  return {
    buffer: undefined as AudioBuffer | undefined,
    onended: null as (() => void) | null,
    playbackRate: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
}

function setup() {
  const sources: ReturnType<typeof createSource>[] = [];
  const gain = { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } };
  const context = {
    currentTime: 10,
    createGain: () => gain,
    createBufferSource: () => {
      const source = createSource();
      sources.push(source);
      return source;
    },
  };
  const onEnd = vi.fn();
  const player = createGaplessPlayback(context as unknown as AudioContext, {} as AudioNode, onEnd);
  const first = { duration: 3.52 } as AudioBuffer;
  const second = { duration: 4 } as AudioBuffer;
  return { player, context, sources, first, second, onEnd };
}

describe('gapless playback schedule', () => {
  it('starts the next buffer on the same audio clock boundary at the selected rate', () => {
    const { player, context, sources, first, second, onEnd } = setup();
    const advance = vi.fn();
    player.play(first, 1.12, 1.25);
    expect(player.prepareNext(second, 1.25, advance)).toBe(true);
    const firstStart = sources[0]!.start.mock.calls[0]![0] as number;
    const boundary = firstStart + (first.duration - 1.12) / 1.25;
    expect(sources[1]!.start).toHaveBeenCalledWith(boundary, 0);
    context.currentTime = boundary + 0.06;
    sources[0]!.onended?.();
    expect(advance).toHaveBeenCalledOnce();
    expect(player.buffer()).toBe(second);
    expect(player.position()).toBeCloseTo(0.075);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('cancels scheduled audio after seek and streams onward when preparation misses the boundary', () => {
    const { player, context, sources, first, second, onEnd } = setup();
    const advance = vi.fn();
    player.play(first, 0, 1);
    expect(player.prepareNext(second, 1, advance)).toBe(true);
    player.play(first, 3, 1);
    expect(sources[0]!.stop).toHaveBeenCalledOnce();
    expect(sources[1]!.stop).toHaveBeenCalledOnce();
    context.currentTime = 10.53;
    expect(player.prepareNext(second, 1, advance)).toBe(false);
    sources[2]!.onended?.();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(advance).not.toHaveBeenCalled();
  });
});
