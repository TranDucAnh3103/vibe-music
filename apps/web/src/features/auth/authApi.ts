import { apiFetch, apiJson } from '../../lib/http';

export type UserRole = 'admin' | 'member';

export interface AuthUser {
  readonly id: string;
  readonly username: string;
  readonly role: UserRole;
  readonly created_at?: string;
}

export interface AuthSession {
  readonly user: AuthUser;
  readonly csrf_token: string;
}

export async function fetchCurrentSession(): Promise<AuthSession> {
  const res = await apiFetch<AuthSession>('/api/v1/auth/me');
  return res.data;
}

export async function loginUser(username: string, password: string, language: string): Promise<AuthSession | LoginChallenge> {
  const res = await apiFetch<AuthSession | LoginChallenge>('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, language }),
  });
  return res.data;
}

export async function logoutUser(csrfToken: string): Promise<void> {
  await apiFetch<{ status: string }>('/api/v1/auth/logout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({}),
  });
}

export interface LoginChallenge {
  readonly challenge_id: string;
  readonly resend_after_seconds?: number;
  readonly expires_in_seconds?: number;
}

export interface CodeTiming {
  readonly resend_after_seconds?: number;
  readonly expires_in_seconds?: number;
}

export function verifyLogin(challengeId: string, code: string): Promise<AuthSession> {
  return apiJson('/api/v1/auth/verify-code', { method: 'POST', body: { challenge_id: challengeId, code } });
}

export function requestReset(username: string, language: string): Promise<CodeTiming> {
  return apiJson<CodeTiming>('/api/v1/auth/reset/request', { method: 'POST', body: { username, language } });
}

export async function confirmReset(username: string, code: string, password: string): Promise<void> {
  await apiJson('/api/v1/auth/reset/confirm', { method: 'POST', body: { username, code, password } });
}

export function requestRegistration(email: string, language: string): Promise<LoginChallenge> {
  return apiJson<LoginChallenge>('/api/v1/auth/register/request', {
    method: 'POST', body: { email, language },
  });
}
