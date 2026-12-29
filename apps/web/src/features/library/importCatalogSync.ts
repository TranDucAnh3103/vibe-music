import { fetchImportProgress, type ImportJob } from '../import/importApi';
import { searchLibrary } from './libraryApi';

const activeStatuses = new Set(['queued', 'downloading', 'converting', 'scanning']);
const importWaitMs = 20 * 60_000;
const indexWaitMs = 20_000;
const refreshDelayMs = 1000;

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

export function createImportCatalogSync(onLibraryChanged: () => void) {
  const pending = new Map<string, number>();
  const indexing = new Map<string, { job: ImportJob; until: number }>();
  let controller = new AbortController();
  let timer: number | undefined;
  let polling = false;

  const schedule = () => {
    if (polling || timer !== undefined || !(pending.size || indexing.size)) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      void poll();
    }, refreshDelayMs);
  };

  const observe = (jobs: readonly ImportJob[], submitted = false) => {
    let changed = false;
    const now = Date.now();
    for (const job of jobs) {
      if (activeStatuses.has(job.status)) {
        if (!pending.has(job.id)) pending.set(job.id, now + importWaitMs);
        continue;
      }
      const watched = pending.delete(job.id);
      if (job.status === 'completed' && (watched || submitted) && !indexing.has(job.id)) {
        indexing.set(job.id, { job, until: now + indexWaitMs });
        changed = true;
      }
    }
    if (changed) onLibraryChanged();
    schedule();
  };

  async function poll() {
    polling = true;
    const { signal } = controller;
    try {
      if (pending.size) {
        try {
          const progress = await fetchImportProgress(signal);
          if (signal.aborted) return;
          observe(progress.jobs.filter((job) => pending.has(job.id)));
          const present = new Set(progress.jobs.map((job) => job.id));
          for (const id of pending.keys()) {
            if (!present.has(id)) pending.delete(id);
          }
        } catch {
          // Keep checking when a request fails during an active import.
        }
      }
      if (signal.aborted) return;
      const now = Date.now();
      for (const [id, until] of pending) if (until <= now) pending.delete(id);

      const completed = await Promise.all(
        [...indexing.values()].slice(0, 4).map(async ({ job, until }) => {
          if (until <= now) return job.id;
          try {
            const result = await searchLibrary(job.title, 20, { kind: 'tracks', signal });
            if (result.tracks.some((track) => normalized(track.title) === normalized(job.title)
              && (!job.artist || normalized(track.artist) === normalized(job.artist)))) return job.id;
          } catch {
            // The scanner can briefly leave the catalog empty or unavailable.
          }
          return undefined;
        }),
      );
      if (signal.aborted) return;
      let changed = false;
      for (const id of completed) if (id && indexing.delete(id)) changed = true;
      if (changed) onLibraryChanged();
    } finally {
      polling = false;
      schedule();
    }
  }

  return {
    observe,
    reset() {
      controller.abort();
      controller = new AbortController();
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      pending.clear();
      indexing.clear();
    },
  };
}
