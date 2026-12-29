import { createEffect, createSignal, onCleanup } from 'solid-js';
import { apiJson } from '../../lib/http';
import type { AuthContextValue } from '../auth/authContext';
import type { PlayableTrack } from './playerTypes';

export type RemoteCommand = 'play' | 'pause' | 'previous' | 'next';
export type RemoteAction =
  | { command: RemoteCommand }
  | { command: 'handoff'; track_id: string; position_sec: number };

export interface RemoteDevice {
  id: string;
  name: string;
  track: string;
  playing: boolean;
}

export function createRemoteReceiver(
  auth: AuthContextValue, current: () => PlayableTrack | null,
  playing: () => boolean, receive: (action: RemoteAction, signal: AbortSignal) => void,
) {
  const [enabled, setEnabled] = createSignal(false);
  const [id, setID] = createSignal<string>();
  const [error, setError] = createSignal(false);
  createEffect(() => {
    const csrfToken = auth.csrfToken();
    if (!csrfToken) {
      setEnabled(false);
      return;
    }
    if (!enabled()) return;
    const device = crypto.randomUUID();
    const path = `/api/v1/remote/${device}`;
    const controller = new AbortController();
    let busy = false;
    setID(device);
    const heartbeat = async () => {
      if (busy || controller.signal.aborted) return;
      busy = true;
      try {
        const result = await apiJson<RemoteAction | { command: '' }>(path, {
          method: 'PUT', csrfToken, signal: controller.signal,
          body: { name: `Vibe Music ${device.slice(0, 5)}`, track: current()?.title.slice(0, 128) ?? '', playing: playing() },
        });
        if (!controller.signal.aborted) {
          setError(false);
          if (result.command) receive(result, controller.signal);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void heartbeat(), 2500);
    queueMicrotask(() => void heartbeat());
    onCleanup(() => {
      window.clearInterval(timer);
      controller.abort();
      setID(undefined);
      void apiJson(path, { method: 'DELETE', csrfToken }).catch(() => undefined);
    });
  });
  return { enabled, setEnabled, id, error };
}
