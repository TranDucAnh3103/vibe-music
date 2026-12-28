import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch } from '../lib/http';

describe('apiFetch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends X-Request-ID and cache: no-store on every request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-Request-ID': 'srv-123' },
      }),
    );

    const res = await apiFetch<{ status: string }>('/healthz');
    expect(res.data).toEqual({ status: 'ok' });
    expect(res.status).toBe(200);
    expect(res.requestId).toBe('srv-123');

    const [, init] = fetchSpy.mock.calls[0]!;
    expect(init?.cache).toBe('no-store');
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).get('X-Request-ID')).toBeTruthy();
  });

  it('maps canonical backend error envelope into ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'INTERNAL_ERROR',
            message: 'database unavailable',
            request_id: 'req-err-1',
            details: [],
          },
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(apiFetch('/readyz')).rejects.toMatchObject({
      name: 'ApiError',
      status: 500,
      code: 'INTERNAL_ERROR',
      message: 'database unavailable',
      requestId: 'req-err-1',
      isNetworkError: false,
    });
  });

  it('surfaces network failures honestly without faking success', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    try {
      await apiFetch('/healthz');
      throw new Error('Expected apiFetch to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).isNetworkError).toBe(true);
      expect((err as ApiError).code).toBe('NETWORK_ERROR');
    }
  });
});
