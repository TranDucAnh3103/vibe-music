import { apiFetch } from '../../lib/http';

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

export async function loginUser(username: string, password: string): Promise<AuthSession> {
  const res = await apiFetch<AuthSession>('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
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
