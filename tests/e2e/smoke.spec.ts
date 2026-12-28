import { expect, test } from '@playwright/test';

test.describe('MyPop-music BaseCore Smoke', () => {
  test('renders overview shell with zero console/page errors and persists theme override', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'MyPop-music BaseCore' })).toBeVisible();

    const toggle = page.getByRole('button', { name: /Switch to/i });
    await toggle.click();
    const afterToggle = await page
      .locator('meta[name="color-scheme"]')
      .getAttribute('content');
    expect(afterToggle).toMatch(/^(light|dark)$/);

    await page.reload();
    const afterReload = await page
      .locator('meta[name="color-scheme"]')
      .getAttribute('content');
    expect(afterReload).toBe(afterToggle);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('navigates to /health and displays live backend dependencies', async ({ page }) => {
    await page.goto('/health');
    await expect(page.getByRole('heading', { name: 'System Health' })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: 'database' })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: 'migrations' })).toBeVisible();
  });

  test('serves raw JSON for direct /healthz navigation (never SPA HTML)', async ({ request }) => {
    const res = await request.get('/healthz');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/json');
    expect(res.headers()['cache-control']).toContain('no-store');
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  test('marks /api/v1/ping as private, no-store and returns 404 JSON for missing assets', async ({
    request,
  }) => {
    const ping = await request.get('/api/v1/ping');
    expect(ping.status()).toBe(200);
    expect(ping.headers()['cache-control']).toBe('private, no-store');
    expect(await ping.json()).toEqual({ status: 'ok' });

    const missingAsset = await request.get('/assets/non-existent-bundle.js');
    expect(missingAsset.status()).toBe(404);
    expect(missingAsset.headers()['content-type']).toContain('application/json');
  });
});
