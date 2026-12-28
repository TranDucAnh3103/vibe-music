import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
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

const baseStatus = {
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
    music_file_count: 18,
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

describe('Admin VPS Storage & Quota settings', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('loads default 10 GB quota, expands via +10 GB button, and saves policy', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/sessions')) {
        return new Response(JSON.stringify({ sessions: [] }), { status: 200 });
      }
      if (url.endsWith('/api/v1/admin/users')) {
        return new Response(JSON.stringify({ users: [] }), { status: 200 });
      }
      if (url.endsWith('/api/v1/admin/library/scan/status')) {
        return new Response(JSON.stringify({ scanning: false, count: 18 }), { status: 200 });
      }
      if (url.endsWith('/api/v1/admin/storage') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(baseStatus), { status: 200 });
      }
      if (url.endsWith('/api/v1/admin/storage') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as {
          vps_root_path: string;
          import_subpath: string;
          quota_bytes: number;
          max_upload_bytes: number;
        };
        return new Response(
          JSON.stringify({
            ...baseStatus,
            settings: { ...baseStatus.settings, ...body },
            usage: { ...baseStatus.usage, quota_bytes: body.quota_bytes },
            paths: {
              ...baseStatus.paths,
              vps_imports_dir: `${body.vps_root_path}/music/${body.import_subpath}`,
            },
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
    expect(await screen.findByText(/\/ 10 GB/)).toBeInTheDocument();

    const rootInput = screen.getByLabelText('VPS shared root directory') as HTMLInputElement;
    expect(rootInput.value).toBe('/srv/vibe-music');
    fireEvent.input(rootInput, { target: { value: '/mnt/music-root' } });

    const expandBtn = screen.getByRole('button', { name: '+10 GB' });
    fireEvent.click(expandBtn);

    const quotaInput = screen.getByLabelText('Storage quota (GB)') as HTMLInputElement;
    expect(quotaInput.value).toBe('20');

    fireEvent.click(screen.getByRole('button', { name: 'Save storage policy' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/admin/storage',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({
            vps_root_path: '/mnt/music-root',
            import_subpath: 'imports',
            quota_bytes: 20 * 1024 * 1024 * 1024,
            max_upload_bytes: 64 * 1024 * 1024,
          }),
        }),
      );
    });
    expect(await screen.findByText(/Active quota is 20 GB under \/mnt\/music-root/)).toBeInTheDocument();
  });
});
