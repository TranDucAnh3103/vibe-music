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
  auth_email?: string | undefined;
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
  email = '',
): Promise<ManagedUser> {
  const res = await apiJson<{ user: ManagedUser }>('/api/v1/admin/users', {
    method: 'POST',
    body: { username, password, role, ...(email ? { email } : {}) },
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

export async function updateAdminUser(
  userId: string,
  payload: { username?: string | undefined; role?: 'admin' | 'member' | undefined; disabled?: boolean | undefined },
  csrfToken: string,
): Promise<ManagedUser> {
  const res = await apiJson<{ user: ManagedUser }>(
    `/api/v1/admin/users/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: payload,
      csrfToken,
    },
  );
  return res.user;
}

export async function deleteAdminUser(userId: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    csrfToken,
  });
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

export interface StorageSettings {
  vps_root_path: string;
  import_subpath: string;
  quota_bytes: number;
  max_upload_bytes: number;
  updated_at?: string | undefined;
}

export interface StorageUsage {
  music_bytes: number;
  imports_bytes: number;
  data_bytes: number;
  backups_bytes: number;
  total_used_bytes: number;
  quota_bytes: number;
  remaining_bytes: number;
  used_percent: number;
  quota_exceeded: boolean;
  music_file_count: number;
  imports_file_count?: number | undefined;
  root_path_locked?: boolean | undefined;
  import_subpath_locked?: boolean | undefined;
}

export interface StorageFileEntry {
  path: string;
  name: string;
  size_bytes: number;
  modified_at: string;
  ext: string;
  is_audio: boolean;
  in_imports: boolean;
}

export type StorageBrowseKind = '' | 'audio' | 'mp3' | 'image' | 'other';

export interface StorageBrowseQuery {
  folder: string;
  search: string;
  kind: StorageBrowseKind;
  offset: number;
}

export interface StorageBrowseEntry extends StorageFileEntry {
  directory: boolean;
  kind: 'folder' | 'audio' | 'image' | 'other';
}

export interface StorageBrowsePage {
  entries: StorageBrowseEntry[];
  total: number;
  has_more: boolean;
}

export interface StorageDeleteResult {
  deleted_files: number;
  freed_bytes: number;
  missing_files: number;
  cleaned_tracks: number;
  cleaned_import_jobs: number;
  deleted_track_ids?: string[] | null;
  deleted_paths: string[];
  errors: string[];
  status: StorageStatus;
}

export interface StoragePurgeResult {
  deleted_files: number;
  freed_bytes: number;
  cleaned_db_rows: number;
  status: StorageStatus;
}

export interface StoragePaths {
  container_music_root: string;
  container_import_dir: string;
  container_data_dir: string;
  container_backups_dir: string;
  vps_music_dir: string;
  vps_imports_dir: string;
  vps_data_dir: string;
  vps_backups_dir: string;
  vps_gonic_data_dir: string;
  vps_gonic_cache_dir: string;
}

export interface StorageStatus {
  settings: StorageSettings;
  usage: StorageUsage;
  paths: StoragePaths;
}

export interface StorageSettingsUpdate {
  vps_root_path: string;
  import_subpath: string;
  quota_bytes: number;
  max_upload_bytes: number;
}

export async function fetchAdminStorage(): Promise<StorageStatus> {
  return apiJson<StorageStatus>('/api/v1/admin/storage');
}

export async function updateAdminStorage(
  payload: StorageSettingsUpdate,
  csrfToken: string,
): Promise<StorageStatus> {
  return apiJson<StorageStatus>('/api/v1/admin/storage', {
    method: 'PUT',
    body: payload,
    csrfToken,
  });
}

export async function fetchAdminStorageFiles(query: StorageBrowseQuery, signal: AbortSignal): Promise<StorageBrowsePage> {
  const params = new URLSearchParams({
    folder: query.folder, q: query.search, kind: query.kind, offset: String(query.offset),
  });
  return apiJson<StorageBrowsePage>(`/api/v1/admin/storage/files?${params}`, { signal });
}

export async function deleteAdminStorageFiles(
  paths: string[],
  csrfToken: string,
): Promise<StorageDeleteResult> {
  return apiJson<StorageDeleteResult>('/api/v1/admin/storage/files/delete', {
    method: 'POST',
    body: { paths },
    csrfToken,
  });
}

export async function purgeAdminStorage(
  confirm: string,
  csrfToken: string,
): Promise<StoragePurgeResult> {
  return apiJson<StoragePurgeResult>('/api/v1/admin/storage/purge', {
    method: 'POST',
    body: { confirm },
    csrfToken,
  });
}

export async function setAdminUserEmail(userId: string, email: string, csrfToken: string): Promise<void> {
  await apiJson(`/api/v1/admin/users/${encodeURIComponent(userId)}/email`, {
    method: 'PUT',
    body: { email },
    csrfToken,
  });
}
