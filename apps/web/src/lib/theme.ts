import { createSignal } from 'solid-js';

export type SchemeOverride = 'light' | 'dark' | null;
export type EffectiveScheme = 'light' | 'dark';

export const COLOR_SCHEME_STORAGE_KEY = 'mypop-color-scheme';

function getSystemScheme(): EffectiveScheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredOverride(): SchemeOverride {
  try {
    const value = window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    if (value === 'light' || value === 'dark') {
      return value;
    }
  } catch {
    // Storage may be blocked in private contexts.
  }
  return null;
}

function writeStoredOverride(value: SchemeOverride): void {
  try {
    if (value === null) {
      window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, value);
    }
  } catch {
    // Still update <meta> even if persistence fails.
  }
}

function applyMetaColorScheme(override: SchemeOverride): void {
  if (typeof document === 'undefined') {
    return;
  }
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  meta.content = override ?? 'light dark';
}

const [overrideSignal, setOverrideSignal] = createSignal<SchemeOverride>(
  typeof window !== 'undefined' ? readStoredOverride() : null,
);
const [systemSignal, setSystemSignal] = createSignal<EffectiveScheme>(getSystemScheme());

let listenersBound = false;

export function bindThemeListeners(): () => void {
  if (typeof window === 'undefined' || listenersBound) {
    return () => {};
  }
  listenersBound = true;

  const media =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  // Never delete a stored override when OS switches schemes to match it.
  const onMediaChange = (event: MediaQueryListEvent) => {
    setSystemSignal(event.matches ? 'dark' : 'light');
  };

  const onStorage = (event: StorageEvent) => {
    if (event.key !== COLOR_SCHEME_STORAGE_KEY && event.key !== null) {
      return;
    }
    const next: SchemeOverride =
      event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : null;
    setOverrideSignal(next);
    applyMetaColorScheme(next);
  };

  if (media) {
    media.addEventListener('change', onMediaChange);
  }
  window.addEventListener('storage', onStorage);

  // Sync initial DOM state
  const current = readStoredOverride();
  setOverrideSignal(current);
  setSystemSignal(getSystemScheme());
  applyMetaColorScheme(current);

  return () => {
    listenersBound = false;
    if (media) {
      media.removeEventListener('change', onMediaChange);
    }
    window.removeEventListener('storage', onStorage);
  };
}

export function schemeOverride(): SchemeOverride {
  return overrideSignal();
}

export function effectiveScheme(): EffectiveScheme {
  return overrideSignal() ?? systemSignal();
}

/**
 * Two-state color-scheme toggle matching modern-web-guidance:
 * - Target = opposite of currently rendered scheme.
 * - If target differs from system preference, persist literally ("light" or "dark").
 * - If target matches system preference, remove storage entry so page reverts to system.
 */
export function toggleTheme(): EffectiveScheme {
  const system = getSystemScheme();
  const current = overrideSignal() ?? system;
  const target: EffectiveScheme = current === 'dark' ? 'light' : 'dark';
  const nextOverride: SchemeOverride = target === system ? null : target;

  setOverrideSignal(nextOverride);
  setSystemSignal(system);
  writeStoredOverride(nextOverride);
  applyMetaColorScheme(nextOverride);
  return target;
}

/**
 * Explicitly apply Light, Dark, or System (null) color scheme.
 */
export function setTheme(mode: SchemeOverride): void {
  const system = getSystemScheme();
  const nextOverride: SchemeOverride = mode === null || mode === system ? null : mode;
  setOverrideSignal(nextOverride);
  setSystemSignal(system);
  writeStoredOverride(nextOverride);
  applyMetaColorScheme(nextOverride);
}

export function resetThemeForTest(): void {
  setOverrideSignal(null);
  setSystemSignal(getSystemScheme());
  applyMetaColorScheme(null);
}
