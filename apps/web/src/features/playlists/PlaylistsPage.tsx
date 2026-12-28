import { For, Show, createSignal, onMount } from 'solid-js';
import { A } from '@solidjs/router';
import { Button } from '../../components/Button';
import { CoverArt } from '../../components/CoverArt';
import { ModalDialog } from '../../components/ModalDialog';
import { StateView } from '../../components/StateView';
import { PlusIcon } from '../../components/Icons';
import { coverArtUrl } from '../library/libraryApi';
import { useMusicData } from '../library/musicDataContext';

export function PlaylistsPage() {
  const musicData = useMusicData();
  const [createOpen, setCreateOpen] = createSignal(false);
  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  onMount(() => {
    document.title = 'Playlists | Vibe Music';
    void musicData.refreshPlaylists();
  });

  const handleCreate = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = name().trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      await musicData.quickCreatePlaylist(trimmed, description().trim());
      setName('');
      setDescription('');
      setCreateOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create playlist.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="motion-fade-in flex flex-col gap-6">
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-4">
        <div>
          <h1
            id="main-heading"
            tabindex="-1"
            class="text-2xl font-semibold tracking-tight text-[var(--color-text)]"
          >
            Playlists
          </h1>
          <p class="tabular-nums text-sm text-[var(--color-text-muted)]">
            {musicData.playlists().length} personal {musicData.playlists().length === 1 ? 'playlist' : 'playlists'}
          </p>
        </div>

        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <PlusIcon class="h-4 w-4" />
          <span>New playlist</span>
        </Button>
      </div>

      <Show
        when={musicData.playlists().length > 0}
        fallback={
          <StateView
            kind="empty"
            title="No playlists yet"
            description="Create a playlist to organize your favorite tracks and mixes."
          />
        }
      >
        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          <For each={musicData.playlists()}>
            {(pl) => (
              <A
                href={`/playlists/${encodeURIComponent(pl.id)}`}
                class="flex flex-col gap-2 rounded-xl p-2 transition-colors hover:bg-[var(--color-surface-subtle)]"
              >
                <CoverArt
                  src={coverArtUrl(pl.cover_art_id, 300)}
                  alt={`${pl.name} cover`}
                  size={300}
                  class="w-full"
                />
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium text-[var(--color-text)]">{pl.name}</p>
                  <p class="tabular-nums truncate text-xs text-[var(--color-text-muted)]">
                    {pl.track_count} {pl.track_count === 1 ? 'track' : 'tracks'}
                  </p>
                </div>
              </A>
            )}
          </For>
        </div>
      </Show>

      <ModalDialog
        open={createOpen()}
        title="Create playlist"
        onClose={() => {
          setError(null);
          setCreateOpen(false);
        }}
      >
        <form onSubmit={(e) => void handleCreate(e)} class="flex flex-col gap-4">
          <Show when={error()}>
            {(msg) => (
              <p role="alert" class="rounded-lg bg-[var(--color-status-error-bg)] px-3 py-2 text-xs text-[var(--color-status-error-fg)]">
                {msg()}
              </p>
            )}
          </Show>

          <div class="flex flex-col gap-1.5">
            <label for="pl-name" class="text-sm font-medium text-[var(--color-text)]">
              Name
            </label>
            <input
              id="pl-name"
              type="text"
              required
              autofocus
              maxlength={120}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder="Late night drive"
              class="form-input"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="pl-desc" class="text-sm font-medium text-[var(--color-text)]">
              Description (optional)
            </label>
            <textarea
              id="pl-desc"
              rows={2}
              maxlength={500}
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
              placeholder="Notes about this mix"
              class="form-input min-h-20"
            />
          </div>

          <div class="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy() || !name().trim()}>
              Create playlist
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
