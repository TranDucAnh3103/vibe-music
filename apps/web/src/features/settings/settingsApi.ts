import { apiJson } from '../../lib/http';

export interface ActiveSession {
  id: string;
  created_at: string;
  last_seen_at: string;
  idle_expires_at: string;
  expires_at: string;
  current: boolean;
}

export interface ManagedUser {
  id: string;
  username: string;
  role: 'admin' | 'member';
  disabled: boolean;
  created_at?: string | undefined;
}

export interface ScanStatus {
  scanning: boolean;
  count: number;
}

export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string,
  csrfToken: string,
): Promise<void> {
  await apiJson('/api/v1/auth/password', {
    method: 'POST',
    body: { current_password: currentPassword, new_password: newPassword },
    csrfToken,
  });
}

export async function fetchSessions(): Promise<ActiveSession[]> {
  const res = await apiJson<{ sessions: ActiveSession[] }>('/api/v1/auth/sessions');
  return res.sessions ?? [];
}

export async function revokeSession(sessionId: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    csrfToken,
  });
}

export async function fetchAdminUsers(): Promise<ManagedUser[]> {
  const res = await apiJson<{ users: ManagedUser[] }>('/api/v1/admin/users');
  return res.users ?? [];
}

export async function createAdminUser(
  username: string,
  password: string,
  role: 'admin' | 'member',
  csrfToken: string,
): Promise<ManagedUser> {
  const res = await apiJson<{ user: ManagedUser }>('/api/v1/admin/users', {
    method: 'POST',
    body: { username, password, role },
    csrfToken,
  });
  return res.user;
}

export async function setAdminUserDisabled(
  userId: string,
  disabled: boolean,
  csrfToken: string,
): Promise<ManagedUser> {
  const res = await apiJson<{ user: ManagedUser }>(
    `/api/v1/admin/users/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: { disabled },
      csrfToken,
    },
  );
  return res.user;
}

export async function resetAdminUserPassword(
  userId: string,
  newPassword: string,
  csrfToken: string,
): Promise<void> {
  await apiJson(`/api/v1/admin/users/${encodeURIComponent(userId)}/password`, {
    method: 'POST',
    body: { new_password: newPassword },
    csrfToken,
  });
}

export async function startLibraryScan(csrfToken: string): Promise<ScanStatus> {
  return apiJson<ScanStatus>('/api/v1/admin/library/scan', {
    method: 'POST',
    body: {},
    csrfToken,
  });
}

export async function fetchLibraryScanStatus(): Promise<ScanStatus> {
  return apiJson<ScanStatus>('/api/v1/admin/library/scan/status');
}
