import { For, Show } from 'solid-js';

export function SkeletonBox(props: { class?: string | undefined }) {
  return <div aria-hidden="true" class={`skeleton-block ${props.class ?? 'h-4 w-full'}`} />;
}

/**
 * Full-viewport shell skeleton shown while verifying session on reload so
 * desktop (3-pane), tablet (2-pane), and mobile (header + bottom nav) never jump.
 */
export function SkeletonShell(props: { label: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={props.label}
      class="flex min-h-screen flex-col gap-3 p-2.5 md:h-[100dvh] md:min-h-0"
    >
      <span class="visually-hidden">{props.label}</span>
      <div class="flex flex-1 flex-col gap-2.5 md:min-h-0 md:flex-row">
        {/* Desktop & tablet left rail */}
        <div class="hidden shrink-0 flex-col gap-2.5 md:flex md:w-64 lg:w-[272px]">
          <div class="glass-pane flex flex-col gap-3 rounded-2xl p-3">
            <SkeletonBox class="h-8 w-36 rounded-full" />
            <div class="flex flex-col gap-1.5">
              <For each={[1, 2, 3, 4]}>
                {() => <SkeletonBox class="h-9 w-full rounded-xl" />}
              </For>
            </div>
          </div>
          <div class="glass-pane flex flex-1 flex-col gap-3 overflow-hidden rounded-2xl p-3">
            <SkeletonBox class="h-7 w-32 rounded-full" />
            <div class="flex gap-2">
              <SkeletonBox class="h-7 w-12 rounded-full" />
              <SkeletonBox class="h-7 w-16 rounded-full" />
              <SkeletonBox class="h-7 w-14 rounded-full" />
            </div>
            <div class="flex flex-col gap-2">
              <For each={[1, 2, 3, 4, 5]}>
                {() => (
                  <div class="flex items-center gap-3 p-1">
                    <SkeletonBox class="h-10 w-10 shrink-0 rounded-lg" />
                    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                      <SkeletonBox class="h-3.5 w-3/4" />
                      <SkeletonBox class="h-3 w-1/2" />
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </div>

        {/* Center main pane (desktop, tablet, mobile) */}
        <div class="glass-pane flex min-w-0 flex-1 flex-col gap-4 rounded-2xl p-4 sm:p-5">
          <div class="flex items-center justify-between gap-3">
            <SkeletonBox class="h-9 w-40 rounded-full sm:w-64 md:w-80" />
            <div class="flex items-center gap-2">
              <SkeletonBox class="h-9 w-9 rounded-full sm:w-20" />
              <SkeletonBox class="hidden h-9 w-24 rounded-full sm:block" />
            </div>
          </div>
          <SkeletonHomeContent />
        </div>
      </div>

      {/* Mobile bottom nav skeleton */}
      <div class="glass-floating flex h-16 shrink-0 items-center justify-around rounded-2xl px-3 md:hidden">
        <For each={[1, 2, 3, 4]}>
          {() => (
            <div class="flex flex-col items-center gap-1">
              <SkeletonBox class="h-5 w-5 rounded-full" />
              <SkeletonBox class="h-2.5 w-10 rounded-full" />
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

function SkeletonHomeContent() {
  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-col gap-3">
        <SkeletonBox class="h-8 w-44 rounded-xl sm:h-9 sm:w-52" />
        <div class="flex gap-2 overflow-hidden">
          <For each={[1, 2, 3, 4, 5]}>
            {() => <SkeletonBox class="h-9 w-20 shrink-0 rounded-full" />}
          </For>
        </div>
      </div>

      {/* Quick picks (horizontal strip on mobile, 2 cols tablet, 3 cols desktop) */}
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        <For each={[1, 2, 3, 4, 5, 6]}>
          {(i) => (
            <div class={`glass-card flex h-16 items-center gap-3 overflow-clip rounded-xl pr-3 ${i > 3 ? 'hidden sm:flex' : ''}`}>
              <SkeletonBox class="h-16 w-16 shrink-0 rounded-none" />
              <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                <SkeletonBox class="h-3.5 w-2/3" />
                <SkeletonBox class="h-3 w-1/3" />
              </div>
            </div>
          )}
        </For>
      </div>

      {/* Horizontal shelf */}
      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <SkeletonBox class="h-6 w-40 rounded-lg" />
          <SkeletonBox class="h-4 w-16 rounded-full" />
        </div>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <For each={[1, 2, 3, 4, 5]}>
            {(i) => (
              <div class={`glass-card flex flex-col gap-2.5 rounded-2xl p-3 ${i > 2 ? 'hidden sm:flex' : ''} ${i > 3 ? 'sm:hidden lg:flex' : ''} ${i > 4 ? 'lg:hidden xl:flex' : ''}`}>
                <SkeletonBox class="aspect-square w-full rounded-xl" />
                <SkeletonBox class="h-4 w-4/5" />
                <SkeletonBox class="h-3 w-1/2" />
              </div>
            )}
          </For>
        </div>
      </div>

      {/* Track rows */}
      <div class="flex flex-col gap-1.5 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2 sm:p-3">
        <For each={[1, 2, 3, 4]}>
          {() => <SkeletonTrackRowItem />}
        </For>
      </div>
    </div>
  );
}

export function SkeletonHomePage(props: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={props.label} class="flex flex-col gap-6">
      <span class="visually-hidden">{props.label}</span>
      <SkeletonHomeContent />
    </div>
  );
}

function SkeletonTrackRowItem(props: { showAlbumCol?: boolean | undefined }) {
  return (
    <div class={`grid items-center gap-3 px-2 py-2 ${props.showAlbumCol ? 'grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,2fr)_minmax(0,1.2fr)_auto]' : 'grid-cols-[auto_minmax(0,1fr)_auto]'}`}>
      <SkeletonBox class="h-5 w-8 rounded-full" />
      <div class="flex min-w-0 items-center gap-3">
        <SkeletonBox class="h-12 w-12 shrink-0 rounded-xl" />
        <div class="flex min-w-0 flex-1 flex-col gap-1.5">
          <SkeletonBox class="h-3.5 w-3/5 max-w-xs" />
          <SkeletonBox class="h-3 w-2/5 max-w-[12rem]" />
        </div>
      </div>
      <Show when={props.showAlbumCol}>
        <SkeletonBox class="hidden h-3 w-2/3 md:block" />
      </Show>
      <div class="flex items-center gap-2">
        <SkeletonBox class="h-7 w-7 rounded-full" />
        <SkeletonBox class="hidden h-3 w-10 rounded-full sm:block" />
        <SkeletonBox class="h-7 w-7 rounded-full" />
      </div>
    </div>
  );
}

function SkeletonMediaGridBody(props: { count?: number | undefined; round?: boolean | undefined; list?: boolean | undefined }) {
  const items = () => Array.from({ length: props.count ?? 12 }, (_, i) => i);
  return (
    <Show
      when={props.list}
      fallback={
        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <For each={items()}>
            {() => (
              <div class="glass-card flex flex-col gap-3 rounded-2xl p-3">
                <SkeletonBox class={`aspect-square w-full ${props.round ? 'rounded-full' : 'rounded-xl'}`} />
                <div class={`flex flex-col gap-1.5 px-0.5 ${props.round ? 'items-center' : ''}`}>
                  <SkeletonBox class="h-4 w-3/4" />
                  <SkeletonBox class="h-3 w-1/2" />
                </div>
              </div>
            )}
          </For>
        </div>
      }
    >
      <div class="divide-y divide-[var(--color-glass-border)]/45 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
        <For each={items().slice(0, 8)}>
          {() => (
            <div class="flex items-center gap-3.5 px-3 py-2.5">
              <SkeletonBox class={`h-14 w-14 shrink-0 ${props.round ? 'rounded-full' : 'rounded-xl'}`} />
              <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                <SkeletonBox class="h-4 w-1/2 max-w-xs" />
                <SkeletonBox class="h-3 w-1/3 max-w-[10rem]" />
              </div>
              <SkeletonBox class="hidden h-3 w-16 rounded-full sm:block" />
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}

export function SkeletonMediaGrid(props: {
  label: string;
  count?: number | undefined;
  round?: boolean | undefined;
  list?: boolean | undefined;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={props.label}>
      <span class="visually-hidden">{props.label}</span>
      <SkeletonMediaGridBody count={props.count} round={props.round} list={props.list} />
    </div>
  );
}

export function SkeletonDetailPage(props: {
  label: string;
  kind?: 'album' | 'artist' | 'playlist' | undefined;
  showAlbumCol?: boolean | undefined;
}) {
  const isArtist = () => props.kind === 'artist';
  return (
    <div role="status" aria-busy="true" aria-label={props.label} class="flex flex-col gap-6">
      <span class="visually-hidden">{props.label}</span>
      {/* Hero */}
      <section class="glass-card flex flex-col gap-5 rounded-3xl p-6 sm:flex-row sm:items-end sm:p-7">
        <SkeletonBox
          class={`shrink-0 ${
            isArtist()
              ? 'h-32 w-32 rounded-full sm:h-40 sm:w-40'
              : 'h-48 w-48 rounded-2xl sm:h-52 sm:w-52'
          }`}
        />
        <div class="flex min-w-0 flex-1 flex-col gap-2.5">
          <SkeletonBox class="h-3.5 w-16 rounded-full" />
          <SkeletonBox class="h-9 w-3/4 max-w-md rounded-xl sm:h-12" />
          <SkeletonBox class="h-4 w-1/2 max-w-xs rounded-lg" />
        </div>
      </section>

      {/* Toolbar */}
      <div class="flex flex-wrap items-center gap-3">
        <SkeletonBox class="h-13 w-13 shrink-0 rounded-full" />
        <SkeletonBox class="h-10 w-28 rounded-full" />
        <SkeletonBox class="h-10 w-32 rounded-full" />
        <SkeletonBox class="hidden h-10 w-28 rounded-full sm:block" />
      </div>

      {/* Body */}
      <Show
        when={!isArtist()}
        fallback={<SkeletonMediaGridBody count={6} />}
      >
        <div class="flex flex-col gap-0.5 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2 sm:p-3">
          <For each={[1, 2, 3, 4, 5, 6, 7]}>
            {() => <SkeletonTrackRowItem showAlbumCol={props.showAlbumCol} />}
          </For>
        </div>
      </Show>
    </div>
  );
}

export function SkeletonSearchResults(props: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={props.label} class="flex flex-col gap-7">
      <span class="visually-hidden">{props.label}</span>
      <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)]">
        <div class="flex flex-col gap-3">
          <SkeletonBox class="h-6 w-28 rounded-lg" />
          <div class="glass-card flex flex-col gap-4 rounded-2xl p-5">
            <SkeletonBox class="h-28 w-28 rounded-xl" />
            <SkeletonBox class="h-7 w-2/3 rounded-lg" />
            <div class="flex items-center gap-2">
              <SkeletonBox class="h-5 w-16 rounded-full" />
              <SkeletonBox class="h-4 w-1/3" />
            </div>
          </div>
        </div>
        <div class="flex flex-col gap-3">
          <SkeletonBox class="h-6 w-24 rounded-lg" />
          <div class="flex flex-col gap-0.5 rounded-2xl bg-[var(--color-glass-subtle)]/35 p-2">
            <For each={[1, 2, 3, 4, 5]}>
              {() => <SkeletonTrackRowItem />}
            </For>
          </div>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <For each={[1, 2, 3, 4]}>
          {(i) => (
            <div class={`glass-card flex flex-col gap-2.5 rounded-2xl p-3 ${i > 2 ? 'hidden sm:flex' : ''}`}>
              <SkeletonBox class="aspect-square w-full rounded-xl" />
              <SkeletonBox class="h-4 w-3/4" />
              <SkeletonBox class="h-3 w-1/2" />
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

export function SkeletonTrackList(props: { label: string; rows?: number | undefined; showAlbumCol?: boolean | undefined }) {
  const items = () => Array.from({ length: props.rows ?? 7 }, (_, i) => i);
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={props.label}
      class="glass-panel flex flex-col gap-0.5 rounded-2xl p-2 sm:p-3"
    >
      <span class="visually-hidden">{props.label}</span>
      <For each={items()}>
        {() => <SkeletonTrackRowItem showAlbumCol={props.showAlbumCol} />}
      </For>
    </div>
  );
}

export function SkeletonCardRows(props: { label: string; rows?: number | undefined; withThumb?: boolean | undefined }) {
  const items = () => Array.from({ length: props.rows ?? 4 }, (_, i) => i);
  return (
    <div role="status" aria-busy="true" aria-label={props.label} class="flex flex-col gap-2.5">
      <span class="visually-hidden">{props.label}</span>
      <For each={items()}>
        {() => (
          <div class="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5">
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <Show when={props.withThumb !== false}>
                <SkeletonBox class="h-12 w-12 shrink-0 rounded-xl" />
              </Show>
              <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                <SkeletonBox class="h-4 w-2/3 max-w-sm" />
                <SkeletonBox class="h-3 w-1/2 max-w-[14rem]" />
              </div>
            </div>
            <div class="flex items-center gap-2">
              <SkeletonBox class="h-7 w-18 rounded-full" />
              <SkeletonBox class="h-8 w-8 rounded-full" />
            </div>
          </div>
        )}
      </For>
    </div>
  );
}

export function SkeletonStoragePanel(props: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={props.label} class="flex flex-col gap-4">
      <span class="visually-hidden">{props.label}</span>
      <div class="grid gap-3 rounded-xl border border-[var(--color-glass-border)] bg-[var(--color-glass-subtle)]/45 p-3.5">
        <div class="flex items-center justify-between gap-2">
          <SkeletonBox class="h-6 w-44 rounded-lg" />
          <SkeletonBox class="h-6 w-24 rounded-full" />
        </div>
        <SkeletonBox class="h-2.5 w-full rounded-full" />
        <SkeletonBox class="h-3 w-52 rounded-md" />
        <div class="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
          <For each={[1, 2, 3, 4]}>
            {() => <SkeletonBox class="h-10 w-full rounded-lg" />}
          </For>
        </div>
      </div>
    </div>
  );
}
