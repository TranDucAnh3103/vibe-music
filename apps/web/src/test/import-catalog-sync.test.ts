import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob } from '../features/import/importApi';
import { createImportCatalogSync } from '../features/library/importCatalogSync';

const { fetchImportProgress, searchLibrary } = vi.hoisted(() => ({
  fetchImportProgress: vi.fn(),
  searchLibrary: vi.fn(),
}));
vi.mock('../features/import/importApi', () => ({ fetchImportProgress }));
vi.mock('../features/library/libraryApi', () => ({ searchLibrary }));

describe('import catalog updates', () => {
  afterEach(() => {
    vi.resetAllMocks();
    vi.useRealTimers();
  });

  it('refreshes again when a completed job becomes searchable after navigation', async () => {
    vi.useFakeTimers();
    const pending = { id: 'job-one', title: 'Audio fixture', artist: 'Test artist', status: 'queued' } as ImportJob;
    fetchImportProgress.mockResolvedValue({ jobs: [{ ...pending, status: 'completed' }] });
    searchLibrary.mockResolvedValueOnce({ tracks: [] }).mockResolvedValueOnce({
      tracks: [{ title: pending.title, artist: pending.artist }],
    });
    const onLibraryChanged = vi.fn();
    const sync = createImportCatalogSync(onLibraryChanged);

    try {
      sync.observe([pending], true);
      expect(onLibraryChanged).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(onLibraryChanged).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(onLibraryChanged).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchImportProgress).toHaveBeenCalledTimes(1);
      expect(searchLibrary).toHaveBeenCalledTimes(2);
    } finally {
      sync.reset();
    }
  });
});
