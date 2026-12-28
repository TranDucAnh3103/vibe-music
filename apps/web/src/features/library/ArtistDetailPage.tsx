import { For, Show, createEffect, createSignal } from 'solid-js';
import { A, useParams } from '@solidjs/router';
import { ApiError } from '../../lib/http';
import { CoverArt } from '../../components/CoverArt';
import { StateView } from '../../components/StateView';
import { coverArtUrl, fetchArtistDetail, type ArtistDetail } from './libraryApi';

export function ArtistDetailPage() {
  const params = useParams<{ id: string }>();
  const [artist, setArtist] = createSignal<ArtistDetail | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<{ message: string; reqId?: string | undefined } | null>(null);

  const load = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const detail = await fetchArtistDetail(id);
      setArtist(detail);
      document.title = `${detail.name} | Vibe Music`;
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ message: err.message, reqId: err.requestId });
      } else {
        setError({ message: 'Failed to load artist.' });
      }
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => {
    if (params.id) void load(params.id);
  });

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <Show when={loading()}>
        <StateView kind="loading" title="Loading artist" description="Fetching discography." />
      </Show>

      <Show when={!loading() && error()}>
        {(e) => (
          <StateView
            kind="error"
            title="Artist unavailable"
            description={e().message}
            requestId={e().reqId}
            onRetry={() => params.id && void load(params.id)}
          />
        )}
      </Show>

      <Show when={!loading() && !error() && artist()}>
        {(ar) => (
          <>
            <div class="flex flex-col gap-4 border-b border-[var(--color-border)] pb-6 sm:flex-row sm:items-center">
              <CoverArt
                src={coverArtUrl(ar().cover_art_id, 300)}
                alt={ar().name}
                size={128}
                priority="high"
                class="h-28 w-28 rounded-full"
              />
              <div>
                <h1
                  id="main-heading"
                  tabindex="-1"
                  class="text-2xl font-semibold tracking-tight text-[var(--color-text)] sm:text-3xl"
                >
                  {ar().name}
                </h1>
                <p class="tabular-nums text-sm text-[var(--color-text-muted)]">
                  {ar().albums.length} {ar().albums.length === 1 ? 'album' : 'albums'}
                </p>
              </div>
            </div>

            <section class="flex flex-col gap-3">
              <h2 class="text-lg font-semibold text-[var(--color-text)]">Albums</h2>
              <Show
                when={ar().albums.length > 0}
                fallback={
                  <StateView kind="empty" title="No albums" description="No albums found for this artist." />
                }
              >
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  <For each={ar().albums}>
                    {(al) => (
                      <A
                        href={`/albums/${encodeURIComponent(al.id)}`}
                        class="flex flex-col gap-2 rounded-xl p-2 transition-colors hover:bg-[var(--color-surface-subtle)]"
                      >
                        <CoverArt
                          src={coverArtUrl(al.cover_art_id, 300)}
                          alt={`${al.name} cover`}
                          size={300}
                          class="w-full"
                        />
                        <div class="min-w-0">
                          <p class="truncate text-sm font-medium text-[var(--color-text)]">{al.name}</p>
                          <p class="text-xs text-[var(--color-text-muted)]">
                            {al.year ? `${al.year}` : `${al.song_count} tracks`}
                          </p>
                        </div>
                      </A>
                    )}
                  </For>
                </div>
              </Show>
            </section>
          </>
        )}
      </Show>
    </div>
  );
}
