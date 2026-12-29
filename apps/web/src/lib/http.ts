export interface ApiErrorBody {
  readonly code: string;
  readonly message: string;
  readonly request_id?: string;
  readonly retry_after_seconds?: number;
  readonly details?: readonly string[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly retryAfterSeconds: number | undefined;
  readonly isNetworkError: boolean;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    requestId?: string | undefined;
    retryAfterSeconds?: number | undefined;
    isNetworkError?: boolean;
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.isNetworkError = options.isNetworkError ?? false;
  }
}

function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs > 0 ? secs : undefined;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const secs = Math.ceil((dateMs - Date.now()) / 1000);
    return secs > 0 ? secs : undefined;
  }
  return undefined;
}

export interface ApiResponse<T> {
  readonly data: T;
  readonly status: number;
  readonly durationMs: number;
  readonly requestId: string;
}

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function isErrorEnvelope(value: unknown): value is { error: ApiErrorBody } {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false;
  }
  const err = (value as { error: unknown }).error;
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    'message' in err &&
    typeof (err as { code: unknown }).code === 'string' &&
    typeof (err as { message: unknown }).message === 'string'
  );
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  options: { allowStatuses?: readonly number[] } = {},
): Promise<ApiResponse<T>> {
  const headers = new Headers(init.headers);
  const requestId = headers.get('X-Request-ID') ?? generateRequestId();
  headers.set('X-Request-ID', requestId);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: init.credentials ?? 'same-origin',
      cache: init.cache ?? 'no-store',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach the backend service.';
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message,
      requestId,
      isNetworkError: true,
    });
  }

  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const durationMs = Math.max(0, Math.round(endedAt - startedAt));
  const resolvedRequestId = response.headers.get('X-Request-ID') ?? requestId;

  const allowed = options.allowStatuses?.includes(response.status) ?? false;
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    if (!response.ok && !allowed) {
      throw new ApiError({
        status: response.status,
        code: `HTTP_${response.status}`,
        message: response.statusText || `Request failed with status ${response.status}.`,
        requestId: resolvedRequestId,
      });
    }
    throw new ApiError({
      status: response.status,
      code: 'INVALID_JSON',
      message: 'Backend returned a non-JSON response.',
      requestId: resolvedRequestId,
    });
  }

  if (!response.ok && !allowed) {
    const headerRetry = parseRetryAfterSeconds(response.headers.get('Retry-After'));
    if (isErrorEnvelope(parsed)) {
      const bodyRetry =
        typeof parsed.error.retry_after_seconds === 'number' && parsed.error.retry_after_seconds > 0
          ? Math.ceil(parsed.error.retry_after_seconds)
          : undefined;
      throw new ApiError({
        status: response.status,
        code: parsed.error.code,
        message: parsed.error.message,
        requestId: parsed.error.request_id ?? resolvedRequestId,
        retryAfterSeconds: bodyRetry ?? headerRetry,
      });
    }
    throw new ApiError({
      status: response.status,
      code: `HTTP_${response.status}`,
      message: `Request failed with HTTP ${response.status}.`,
      requestId: resolvedRequestId,
      retryAfterSeconds: headerRetry,
    });
  }

  return {
    data: parsed as T,
    status: response.status,
    durationMs,
    requestId: resolvedRequestId,
  };
}

export async function apiJson<T>(
  path: string,
  options: {
    method?: string | undefined;
    body?: unknown;
    csrfToken?: string | null | undefined;
    signal?: AbortSignal | undefined;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (options.csrfToken) {
    headers['X-CSRF-Token'] = options.csrfToken;
  }
  const init: RequestInit = { method, headers };
  if (options.signal) {
    init.signal = options.signal;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const res = await apiFetch<T>(path, init);
  return res.data;
}
