import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Button } from '../../components/Button';
import { t } from '../../lib/i18n';
import { useAuth } from '../auth/authContext';
import { usePlayer } from './playerContext';

interface Lyric {
  time: number;
  text: string;
}

export function parseLocalLyrics(text: string): Lyric[] {
  const offset = Number(text.match(/^\[offset:([+-]?\d+)\]/im)?.[1] ?? 0) / 1000;
  return text.split(/\r?\n/).flatMap((line) => {
    const stamps = [...line.matchAll(/\[(\d{1,4}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) return [];
    const words = line.replace(/\[(\d{1,4}):(\d{2})(?:[.:](\d{1,3}))?\]/g, '').trim();
    return stamps.map((stamp) => ({
      time: Math.max(0, Number(stamp[1]) * 60 + Number(stamp[2]) + Number(`0.${stamp[3] ?? '0'}`) + offset),
      text: words,
    }));
  }).sort((a, b) => a.time - b.time);
}

export function LocalLyrics() {
  const auth = useAuth();
  const player = usePlayer();
  const [lyrics, setLyrics] = createSignal<Lyric[]>([]);
  const [error, setError] = createSignal(false);
  let input: HTMLInputElement | undefined;
  const key = () => {
    const user = auth.user()?.id;
    const track = player.currentTrack()?.id;
    return user && track ? `vibe-lyrics:${user}:${track}` : undefined;
  };
  createEffect(() => {
    const at = key();
    setError(false);
    try {
      setLyrics(at ? parseLocalLyrics(localStorage.getItem(at) ?? '') : []);
    } catch {
      setLyrics([]);
    }
  });
  const active = createMemo(() => {
    const next = lyrics().findIndex((line) => line.time > player.currentTime());
    return (next < 0 ? lyrics().length : next) - 1;
  });

  async function load(file?: File) {
    const at = key();
    if (!at || !file) return;
    setError(false);
    try {
      if (file.size > 128_000) throw new Error('LRC_SIZE');
      const raw = await file.text();
      const lines = parseLocalLyrics(raw);
      if (!lines.length) throw new Error('LRC_EMPTY');
      if (key() !== at) return;
      localStorage.setItem(at, raw);
      setLyrics(lines);
    } catch {
      if (key() === at) setError(true);
    }
  }

  function remove() {
    const at = key();
    if (!at) return;
    try {
      localStorage.removeItem(at);
      setLyrics([]);
    } catch {
      setError(true);
    }
  }

  return (
    <div class="grid min-w-0 gap-2">
      <div class="mobile-control-row flex flex-wrap gap-2">
        <Button size="sm" onClick={() => input?.click()}>{t('loadLyrics')}</Button>
        <Show when={lyrics().length}><Button size="sm" onClick={remove}>{t('removeLyrics')}</Button></Show>
        <input ref={input} type="file" accept=".lrc" class="hidden" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void load(file);
        }} />
      </div>
      <Show when={error()}><p role="alert" class="text-sm">{t('lyricsError')}</p></Show>
      <ol class="grid max-h-60 gap-1 overflow-auto">
        <For each={lyrics()}>{(line, index) => (
          <li>
            <button type="button" aria-current={active() === index() ? 'true' : undefined}
              class={`w-full rounded-lg px-2 py-1.5 text-left text-sm ${active() === index() ? 'bg-[var(--color-accent-soft)] font-semibold' : 'hover:bg-[var(--color-glass-subtle)]'}`}
              onClick={() => player.seek(line.time)}>{line.text || '♪'}</button>
          </li>
        )}</For>
      </ol>
    </div>
  );
}
