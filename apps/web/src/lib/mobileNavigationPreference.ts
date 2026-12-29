import { createSignal } from 'solid-js';

const storageKey = 'vibe-mobile-navigation-pinned';

function readPinned(): boolean {
  try {
    return localStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

const [mobileNavigationPinned, updatePinned] = createSignal(readPinned());
export { mobileNavigationPinned };

export function setMobileNavigationPinned(pinned: boolean) {
  updatePinned(pinned);
  try {
    localStorage.setItem(storageKey, String(pinned));
  } catch {
    // Keep the preference active for this session when storage is unavailable.
  }
}
