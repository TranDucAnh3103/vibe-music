import { describe, expect, it } from 'vitest';
import { parseEnv } from '../config/env';

describe('parseEnv', () => {
  it('defaults to /api when unset', () => {
    expect(parseEnv({})).toEqual({ apiBaseUrl: '/api' });
  });

  it('normalizes trailing slashes on relative paths and URLs', () => {
    expect(parseEnv({ VITE_API_BASE_URL: '/api/v1///' })).toEqual({ apiBaseUrl: '/api/v1' });
    expect(parseEnv({ VITE_API_BASE_URL: 'https://music.example.com/api/' })).toEqual({
      apiBaseUrl: 'https://music.example.com/api',
    });
  });

  it('rejects direct Gonic/Subsonic URLs', () => {
    expect(() => parseEnv({ VITE_API_BASE_URL: 'http://localhost:4747' })).toThrow(/backend facade/i);
    expect(() => parseEnv({ VITE_API_BASE_URL: 'https://example.com/rest/stream' })).toThrow(
      /backend facade/i,
    );
  });

  it('rejects invalid URL schemes', () => {
    expect(() => parseEnv({ VITE_API_BASE_URL: 'ftp://example.com/api' })).toThrow(/http: or https:/i);
  });
});
