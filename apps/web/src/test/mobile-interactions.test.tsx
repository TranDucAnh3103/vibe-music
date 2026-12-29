import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';
import { createLongPress } from '../lib/longPress';

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createPointer(type: string, clientX: number, clientY: number, pointerId = 1): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(evt, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    pointerId: { value: pointerId },
    pointerType: { value: 'touch' },
  });
  return evt;
}

function createTouch(type: string, clientX: number, clientY: number): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(evt, {
    touches: { value: type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX, clientY }] },
  });
  return evt;
}

function mockMobileEnvironment() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url === '/api/v1/auth/me') {
      return jsonResp({
        user: { id: 'u-mob', username: 'mobile', role: 'member' },
        csrf_token: 'csrf-mob',
      });
    }
    if (url === '/api/v1/library/albums/al-mob') {
      return jsonResp({
        id: 'al-mob',
        name: 'Mobile Mix',
        artist: 'Astyles Music',
        song_count: 2,
        duration_sec: 200,
        tracks: [
          { id: 't1', title: 'Mine', artist: 'Astyles Music', album: 'Astyles Music', album_id: 'al-mob', duration_sec: 100 },
          { id: 't2', title: 'Second', artist: 'Astyles Music', album: 'Astyles Music', album_id: 'al-mob', duration_sec: 100 },
        ],
      });
    }
    if (url === '/api/v1/favorites') return jsonResp({ favorites: [] });
    if (url === '/api/v1/playlists') return jsonResp({ playlists: [] });
    if (url.startsWith('/api/v1/history')) return jsonResp({ history: [] });
    if (url.startsWith('/api/v1/library/albums')) return jsonResp({ albums: [] });
    if (url.startsWith('/api/v1/library/artists')) return jsonResp({ artists: [] });
    return jsonResp({});
  });
}

describe('mobile mini-player, scroll cancellation, and right-edge swipe-back', () => {
  const origWidth = window.innerWidth;

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth });
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('reveals red dismiss rail on press-and-hold and dismisses mini-player when swiped left', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    window.history.pushState({}, '', '/albums/al-mob');
    mockMobileEnvironment();

    render(() => <App />);
    fireEvent.click(await screen.findByText('Mine'));
    const player = await screen.findByRole('complementary', { name: 'Audio player' });
    const dragHandle = player.querySelector<HTMLElement>('[data-player-drag-handle="true"]')!;

    vi.useFakeTimers();
    dragHandle.dispatchEvent(createPointer('pointerdown', 180, 720, 7));
    expect(player).toHaveAttribute('data-dismiss-armed', 'false');

    vi.advanceTimersByTime(300);
    expect(player).toHaveAttribute('data-dismiss-armed', 'true');
    expect(player).toHaveTextContent('Swipe left to close');

    player.dispatchEvent(createPointer('pointermove', 60, 720, 7));
    expect(player).toHaveTextContent('Release to close');

    player.dispatchEvent(createPointer('pointerup', 60, 720, 7));
    vi.useRealTimers();

    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Audio player' })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('skips to next track on quick swipe left without holding', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    window.history.pushState({}, '', '/albums/al-mob');
    mockMobileEnvironment();

    render(() => <App />);
    fireEvent.click(await screen.findByText('Mine'));
    const player = await screen.findByRole('complementary', { name: 'Audio player' });

    player.dispatchEvent(createPointer('pointerdown', 220, 720, 9));
    player.dispatchEvent(createPointer('pointermove', 110, 720, 9));
    player.dispatchEvent(createPointer('pointerup', 110, 720, 9));

    expect(await screen.findByRole('complementary', { name: 'Audio player' })).toHaveTextContent('Second');
  });

  it('navigates back on right-edge swipe-left and ignores vertical scroll near right edge', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    window.history.pushState({}, '', '/albums/al-mob');
    mockMobileEnvironment();
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    render(() => <App />);
    await screen.findByRole('heading', { name: 'Mobile Mix' });

    // Vertical scroll along right edge must NOT trigger back navigation.
    window.dispatchEvent(createTouch('touchstart', 382, 400));
    window.dispatchEvent(createTouch('touchmove', 378, 300));
    window.dispatchEvent(createTouch('touchend', 378, 300));
    expect(backSpy).not.toHaveBeenCalled();

    // Horizontal swipe inward from right edge triggers back navigation.
    window.dispatchEvent(createTouch('touchstart', 382, 400));
    window.dispatchEvent(createTouch('touchmove', 290, 404));
    expect(document.querySelector('.edge-back-indicator')).toHaveAttribute('data-armed', 'true');
    window.dispatchEvent(createTouch('touchend', 290, 404));
    expect(backSpy).toHaveBeenCalledTimes(1);
  });

  it('cancels pending long-press immediately when any scroll event fires', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    const lp = createLongPress({ onOpen, delayMs: 450 });
    lp.onPointerDown(createPointer('pointerdown', 100, 100) as PointerEvent);
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(600);
    expect(onOpen).not.toHaveBeenCalled();
    lp.dispose();
  });
});
