export interface AppEnv {
  readonly apiBaseUrl: string;
}

const FORBIDDEN_PATTERN = /(:4747|\/rest\/stream|\/rest\/ping|subsonic)/i;

export function parseEnv(raw: Record<string, string | undefined>): AppEnv {
  const candidate = (raw.VITE_API_BASE_URL ?? '/api').trim();
  if (candidate === '') {
    return { apiBaseUrl: '/api' };
  }

  if (FORBIDDEN_PATTERN.test(candidate)) {
    throw new Error('VITE_API_BASE_URL must point to the MyPop backend facade, never directly to Gonic.');
  }

  if (candidate.startsWith('/')) {
    return { apiBaseUrl: candidate.replace(/\/+$/, '') || '/' };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`VITE_API_BASE_URL is not a valid relative path or HTTP(S) URL: ${candidate}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`VITE_API_BASE_URL must use http: or https: (got ${parsed.protocol})`);
  }

  return { apiBaseUrl: parsed.toString().replace(/\/+$/, '') };
}

export const appEnv: AppEnv = parseEnv({
  VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
});
