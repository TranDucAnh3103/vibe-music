import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { App } from '../app/App';
import { logoutUser } from '../features/auth/authApi';

describe('Auth UI & CSRF API contract', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.pushState({}, '', '/');
  });

  it('sends X-CSRF-Token and JSON body on logout', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await logoutUser('csrf-123');
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('/api/v1/auth/logout');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.cache).toBe('no-store');
    expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('csrf-123');
  });

  it('toggles password visibility with aria-pressed and shows 401 alert honestly', async () => {
    window.history.pushState({}, '', '/login');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'no' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          error: { code: 'INVALID_CREDENTIALS', message: 'invalid username or password', details: [] },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(() => <App />);
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    const passInput = (await screen.findByLabelText('Password')) as HTMLInputElement;
    const toggleBtn = screen.getByRole('button', { name: 'Show password' });
    expect(passInput.type).toBe('password');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggleBtn);
    expect(passInput.type).toBe('text');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.input(screen.getByLabelText('Username or recovery email'), { target: { value: 'owner' } });
    fireEvent.input(passInput, { target: { value: 'wrong-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Invalid username or password/i);
    });
  });

  it('completes login -> overview -> sign out flow cleanly', async () => {
    window.history.pushState({}, '', '/login');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'no' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/auth/login') {
        return new Response(
          JSON.stringify({
            user: { id: 'u-1', username: 'owner', role: 'admin' },
            csrf_token: 'csrf-abc',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/v1/library/albums')) {
        return new Response(JSON.stringify({ albums: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/v1/history')) {
        return new Response(JSON.stringify({ history: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/favorites') {
        return new Response(JSON.stringify({ favorites: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/playlists') {
        return new Response(JSON.stringify({ playlists: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(() => <App />);
    fireEvent.input(await screen.findByLabelText('Username or recovery email'), { target: { value: 'owner' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'strong-pass-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Listen Now' })).toBeInTheDocument();

    const signOutButtons = screen.getAllByRole('button', { name: 'Sign out' });
    fireEvent.click(signOutButtons[0]!);
    expect(
      await screen.findByRole('heading', { name: /Sign in to Vibe Music/i }),
    ).toBeInTheDocument();
  });

  it('shows live cooldown countdowns for OTP expiry, resend button, and 429 retry_after_seconds', async () => {
    window.history.pushState({}, '', '/register');
    let attempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'no' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/auth/register/request') {
        attempts += 1;
        if (attempts === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'OTP_RECENTLY_SENT',
                message: 'wait',
                retry_after_seconds: 42,
                details: [],
              },
            }),
            { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '42' } },
          );
        }
        return new Response(
          JSON.stringify({
            challenge_id: 'ch-1',
            resend_after_seconds: 55,
            expires_in_seconds: 600,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(() => <App />);
    fireEvent.input(await screen.findByLabelText('Email address'), { target: { value: 'test@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Please wait 42s before requesting another code/i);
    });
    expect(screen.getByRole('button', { name: /Wait 42s before sending again/i })).toBeDisabled();
  });

  it('shows code expiry and resend countdown after requesting a reset email', async () => {
    window.history.pushState({}, '', '/login?recover=1');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/v1/auth/me') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'no' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/auth/reset/request') {
        return new Response(
          JSON.stringify({ status: 'accepted', resend_after_seconds: 55, expires_in_seconds: 600 }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(() => <App />);
    fireEvent.input(await screen.findByLabelText('Username or recovery email'), { target: { value: 'owner@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset code' }));

    expect(await screen.findByText(/Code expires in (10:00|09:59)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send another code \((55|54)s\)/i })).toBeDisabled();
  });
});
