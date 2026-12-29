import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Router, Route } from '@solidjs/router';
import { SettingsPage } from '../features/settings/SettingsPage';

vi.mock('../features/auth/authContext', () => ({
  useAuth: () => ({
    user: () => ({ id: 'u-admin', username: 'admin', role: 'admin' as const }),
    csrfToken: () => 'csrf-test-token',
    status: () => 'authenticated' as const,
  }),
}));

const nonEmptyStatus = {
  settings: {
    vps_root_path: '/srv/vibe-music',
    import_subpath: 'imports',
    quota_bytes: 10 * 1024 * 1024 * 1024,
    max_upload_bytes: 64 * 1024 * 1024,
  },
  usage: {
    music_bytes: 512 * 1024 * 1024,
    imports_bytes: 128 * 1024 * 1024,
    data_bytes: 4 * 1024 * 1024,
    backups_bytes: 2 * 1024 * 1024,
    total_used_bytes: 518 * 1024 * 1024,
    quota_bytes: 10 * 1024 * 1024 * 1024,
    remaining_bytes: 10 * 1024 * 1024 * 1024 - 518 * 1024 * 1024,
    used_percent: 4.8,
    quota_exceeded: false,
    music_file_count: 2,
    imports_file_count: 2,
    root_path_locked: true,
    import_subpath_locked: true,
  },
  paths: {
    container_music_root: '/music',
    container_import_dir: '/music/imports',
    container_data_dir: '/data',
    container_backups_dir: '/backups',
    vps_music_dir: '/srv/vibe-music/music',
    vps_imports_dir: '/srv/vibe-music/music/imports',
    vps_data_dir: '/srv/vibe-music/data',
    vps_backups_dir: '/srv/vibe-music/backups',
    vps_gonic_data_dir: '/srv/vibe-music/gonic/data',
    vps_gonic_cache_dir: '/srv/vibe-music/gonic/cache',
  },
};

const emptyStatus = {
  ...nonEmptyStatus,
  usage: {
    ...nonEmptyStatus.usage,
    music_bytes: 0,
    imports_bytes: 0,
    total_used_bytes: 6 * 1024 * 1024,
    music_file_count: 0,
    imports_file_count: 0,
    root_path_locked: false,
    import_subpath_locked: false,
  },
};

const sampleFiles = [
  {
    path: 'imports/Astyles Music/Mine [yt1].mp3',
    name: 'Mine [yt1].mp3',
    size_bytes: 3 * 1024 * 1024,
    modified_at: '2026-12-29T12:00:00Z',
    ext: '.mp3',
    is_audio: true,
    in_imports: true,
  },
  {
    path: 'imports/Astyles Music/Second [yt2].mp3',
    name: 'Second [yt2].mp3',
    size_bytes: 2 * 1024 * 1024,
    modified_at: '2026-12-29T12:05:00Z',
    ext: '.mp3',
    is_audio: true,
    in_imports: true,
  },
];

describe('Admin VPS Storage & Quota settings', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('locks path inputs when files exist, still allows expanding quota, and supports multi-delete and force purge', async () => {
    let files = [...sampleFiles];
    let currentStatus = nonEmptyStatus;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/sessions')) return new Response(JSON.stringify({ sessions: [] }), { status: 200 });
      if (url.endsWith('/api/v1/admin/users')) return new Response(JSON.stringify({ users: [] }), { status: 200 });
      if (url.endsWith('/api/v1/admin/library/scan/status')) return new Response(JSON.stringify({ scanning: false, count: files.length }), { status: 200 });
      if (url.endsWith('/api/v1/admin/storage') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(currentStatus), { status: 200 });
      }
      if (url.endsWith('/api/v1/admin/storage') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        currentStatus = { ...currentStatus, settings: { ...currentStatus.settings, ...body }, usage: { ...currentStatus.usage, quota_bytes: body.quota_bytes } };
        return new Response(JSON.stringify(currentStatus), { status: 200 });
      }
      if (url.startsWith('/api/v1/admin/storage/files?')) {
        const params = new URL(url, 'http://localhost').searchParams;
        const folder = params.get('folder') ?? '';
        const kind = params.get('kind') ?? '';
        const cover = { ...sampleFiles[0], path: 'imports/Astyles Music/thumbnail.webp', name: 'thumbnail.webp', ext: '.webp', directory: false, kind: 'image', is_audio: false };
        const entries = kind === 'image' ? [cover] : kind === 'mp3' ? files.map((file) => ({ ...file, directory: false, kind: 'audio' })) :
          folder === 'imports/Astyles Music' ? [cover, ...files.map((file) => ({ ...file, directory: false, kind: 'audio' }))] :
            files.length ? [{ ...sampleFiles[0], path: folder ? 'imports/Astyles Music' : 'imports',
              name: folder ? 'Astyles Music' : 'imports', directory: true, kind: 'folder' }] : [];
        return new Response(JSON.stringify({ entries, total: entries.length, has_more: false }), { status: 200 });
      }
      if (url.endsWith('/api/v1/admin/storage/files/delete') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { paths: string[] };
        files = files.filter((f) => !body.paths.includes(f.path));
        return new Response(
          JSON.stringify({
            deleted_files: body.paths.length,
            freed_bytes: 3 * 1024 * 1024,
            missing_files: 0,
            cleaned_tracks: 1,
            cleaned_import_jobs: 1,
            deleted_paths: body.paths,
            errors: [],
            status: currentStatus,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/v1/admin/storage/purge') && init?.method === 'POST') {
        files = [];
        currentStatus = emptyStatus;
        return new Response(
          JSON.stringify({
            deleted_files: 1,
            freed_bytes: 2 * 1024 * 1024,
            cleaned_db_rows: 4,
            status: emptyStatus,
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => (
      <Router>
        <Route path="*" component={SettingsPage} />
      </Router>
    ));

    expect(await screen.findByText('VPS Storage & Quota')).toBeInTheDocument();
    const rootInput = await screen.findByLabelText(/VPS shared root directory/) as HTMLInputElement;
    const importInput = screen.getByLabelText(/Import subfolder/) as HTMLInputElement;
    expect(rootInput).toBeDisabled();
    expect(importInput).toBeDisabled();

    // Quota still editable while paths are locked.
    fireEvent.click(screen.getByRole('button', { name: '+10 GB' }));
    const quotaInput = screen.getByLabelText('Storage quota (GB)') as HTMLInputElement;
    expect(quotaInput.value).toBe('20');
    fireEvent.click(screen.getByRole('button', { name: 'Save storage policy' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/admin/storage',
        expect.objectContaining({ method: 'PUT' }),
      );
    });

    // Multi-select & delete selected file directly from VPS storage.
    fireEvent.click(await screen.findByRole('button', { name: 'imports' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Astyles Music' }));
    expect(await screen.findByText('thumbnail.webp')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'File type' }), { target: { value: 'image' } });
    await waitFor(() => expect(screen.queryByText('Mine [yt1].mp3')).not.toBeInTheDocument());
    expect(await screen.findByText('thumbnail.webp')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'File type' }), { target: { value: 'mp3' } });
    const cb1 = await screen.findByRole('checkbox', { name: 'imports/Astyles Music/Mine [yt1].mp3' });
    fireEvent.click(cb1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (1)' }));
    const delDialog = await screen.findByRole('dialog');
    fireEvent.click(within(delDialog).getByRole('button', { name: 'Delete selected (1)' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/admin/storage/files/delete',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ paths: ['imports/Astyles Music/Mine [yt1].mp3'] }),
        }),
      );
    });

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Delete selected VPS files?' })).not.toBeInTheDocument();
    });
    const purgeTrigger = screen.getByRole('button', { name: 'Force wipe VPS storage' });
    await waitFor(() => expect(purgeTrigger).not.toBeDisabled());

    // Force wipe VPS storage requires typing DELETE and unlocks both path inputs afterwards.
    fireEvent.click(purgeTrigger);
    const purgeDialog = await screen.findByRole('dialog');
    const confirmBtn = within(purgeDialog).getByRole('button', { name: 'Wipe storage & clean DB' });
    expect(confirmBtn).toBeDisabled();
    fireEvent.input(within(purgeDialog).getByLabelText('Type DELETE to confirm'), { target: { value: 'DELETE' } });
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/admin/storage/purge',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ confirm: 'DELETE' }) }),
      );
    });
    await waitFor(() => {
      expect(rootInput).not.toBeDisabled();
      expect(importInput).not.toBeDisabled();
    });
  });
});
