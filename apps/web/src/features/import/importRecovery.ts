export interface ImportFileFailure {
  path: string;
  title: string;
  artist: string;
  album: string;
  track_number: string;
  error: string;
}

const failureKey = (userId: string) => `vibe-import-file-failures:${userId}`;

export function loadFileFailures(userId: string): ImportFileFailure[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(failureKey(userId)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((item): item is ImportFileFailure =>
      !!item && typeof item.path === 'string' && typeof item.error === 'string',
    ).slice(0, 200) : [];
  } catch {
    return [];
  }
}

export function saveFileFailures(userId: string, failures: ImportFileFailure[]): void {
  try {
    localStorage.setItem(failureKey(userId), JSON.stringify(failures.slice(0, 200)));
  } catch {
    // The in-memory recovery list remains available when browser storage is restricted.
  }
}
