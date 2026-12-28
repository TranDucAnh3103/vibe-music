import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLOR_SCHEME_STORAGE_KEY,
  effectiveScheme,
  resetThemeForTest,
  schemeOverride,
  toggleTheme,
} from '../lib/theme';

function mockSystemDark(matchesDark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes('dark') ? matchesDark : !matchesDark,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('theme toggle (modern-web-guidance two-state rules)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    mockSystemDark(false);
    resetThemeForTest();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('persists literal override when diverging from system and clears when reverting', () => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!;
    expect(effectiveScheme()).toBe('light');
    expect(schemeOverride()).toBeNull();
    expect(meta.content).toBe('light dark');

    // Toggle light -> dark (diverges from OS light) => store "dark"
    expect(toggleTheme()).toBe('dark');
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe('dark');
    expect(meta.content).toBe('dark');

    // Toggle dark -> light (matches OS light) => remove storage entry, revert to "light dark"
    expect(toggleTheme()).toBe('light');
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBeNull();
    expect(meta.content).toBe('light dark');
  });

  it('keeps stored override even if OS later changes to match it', () => {
    toggleTheme(); // stores "dark" against OS light
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe('dark');

    // Simulate OS flipping to dark
    mockSystemDark(true);
    expect(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe('dark');
    expect(schemeOverride()).toBe('dark');
  });
});
