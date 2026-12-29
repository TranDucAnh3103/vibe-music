import { expect, test } from '@playwright/test';

const E2E_USERNAME = process.env.E2E_USERNAME ?? 'ciadmin';
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'ci-strong-password-123';

test.describe('Vibe Music Full-Product Smoke & Auth E2E', () => {
  test('protects stream route and completes login -> music pages -> playlist -> sign out', async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        // Stateless E2E runs without Gonic and probes /api/v1/auth/me before sign-in.
        if (txt.includes('status of 401') || txt.includes('status of 503')) {
          return;
        }
        consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    // Protected streaming endpoint rejects unauthenticated requests.
    const streamUnauth = await request.get('/api/v1/stream/sample');
    expect(streamUnauth.status()).toBe(401);

    // Unauthenticated root redirects to /login.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Sign in to Vibe Music' })).toBeVisible();

    // Complete real sign-in flow.
    await page.getByLabel('Username').fill(E2E_USERNAME);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByRole('heading', { name: 'Listen Now' })).toBeVisible();

    // Navigate through core product pages.
    await page.getByRole('link', { name: 'Library' }).first().click();
    await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();

    await page.getByRole('link', { name: 'Search' }).first().click();
    await expect(page.getByRole('heading', { name: 'Search', exact: true })).toBeVisible();

    await page.getByRole('link', { name: 'Favorites' }).first().click();
    await expect(page.getByRole('heading', { name: 'Favorites', exact: true })).toBeVisible();

    // Create & delete playlist via native <dialog> modals.
    await page.getByRole('link', { name: 'Playlists' }).first().click();
    await expect(page.getByRole('heading', { name: 'Playlists', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'New playlist', exact: true }).click();
    const createDlg = page.locator('dialog[open]');
    await expect(createDlg).toBeVisible();
    await createDlg.getByLabel('Name', { exact: true }).fill('Smoke Mix');
    await createDlg.getByRole('button', { name: 'Create playlist', exact: true }).click();
    await expect(page.getByText('Smoke Mix').first()).toBeVisible();
    await page.getByRole('link', { name: /Smoke Mix/i }).first().click();
    await expect(page.getByRole('heading', { name: 'Smoke Mix', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    const deleteDlg = page.locator('dialog[open]');
    await expect(deleteDlg).toBeVisible();
    await deleteDlg.getByRole('button', { name: 'Delete playlist', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Playlists', exact: true })).toBeVisible();

    await page.getByRole('link', { name: 'Settings' }).first().click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByText('VPS Storage & Quota')).toBeVisible();
    await expect(page.getByLabel('Storage quota (GB)')).toHaveValue('10');
    await page.getByRole('button', { name: '+10 GB', exact: true }).click();
    await expect(page.getByLabel('Storage quota (GB)')).toHaveValue('20');
    await page.getByRole('button', { name: 'Save storage policy', exact: true }).click();
    await expect(page.getByText(/Active quota is 20 GB/)).toBeVisible();
    await expect(page.getByText('Family & Library Admin')).toBeVisible();

    // Theme toggle persists override across reload.
    await page.getByRole('group', { name: 'Color theme' }).getByRole('button', { name: 'Dark', exact: true }).click();
    const afterToggle = await page
      .locator('meta[name="color-scheme"]')
      .getAttribute('content');
    expect(afterToggle).toBe('dark');

    // Reload preserves both session and theme override.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    const afterReload = await page
      .locator('meta[name="color-scheme"]')
      .getAttribute('content');
    expect(afterReload).toBe(afterToggle);

    // Sign out revokes session and redirects back to /login.
    await page.locator('button[aria-label="Sign out"]:visible').first().click();
    await expect(page.getByRole('heading', { name: 'Sign in to Vibe Music' })).toBeVisible();

    const meAfter = await page.request.get('/api/v1/auth/me');
    expect(meAfter.status()).toBe(401);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('navigates to /health and displays live backend dependencies', async ({ page }) => {
    await page.goto('/health');
    await expect(page.getByRole('heading', { name: 'System Health' })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: 'database' })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: 'migrations' })).toBeVisible();
  });

  test('serves raw JSON for direct /healthz navigation and manifest MIME type', async ({
    request,
  }) => {
    const res = await request.get('/healthz');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/json');
    expect(res.headers()['cache-control']).toContain('no-store');
    expect(await res.json()).toEqual({ status: 'ok' });

    const manifest = await request.get('/manifest.webmanifest');
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()['content-type']).toContain('application/manifest+json');

    const missingAsset = await request.get('/assets/non-existent-bundle.js');
    expect(missingAsset.status()).toBe(404);
    expect(missingAsset.headers()['content-type']).toContain('application/json');
  });
});
