import { fireEvent, render, screen } from '@solidjs/testing-library';
import { Router, Route } from '@solidjs/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from '../features/settings/SettingsPage';

vi.mock('../features/auth/authContext', () => ({
  useAuth: () => ({
    user: () => ({ id: 'member-1', username: 'member.one', role: 'member' }),
    csrfToken: () => 'settings-csrf-fixture',
  }),
}));

describe('member settings password form', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('prefills the identity, reads password-manager values, and masks them again after success', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sessions: [] })));
    vi.stubGlobal('fetch', fetchMock);
    render(() => (
      <Router><Route path="*" component={SettingsPage} /></Router>
    ));

    const account = screen.getByRole('region', { name: 'Account & Security' });
    expect(screen.getByLabelText('Username')).toHaveValue('member.one');
    expect(screen.getByLabelText('Username')).toHaveAttribute('readonly');

    const current = screen.getByLabelText('Current password') as HTMLInputElement;
    const next = screen.getByLabelText('New password') as HTMLInputElement;
    const confirm = screen.getByLabelText('Confirm new password') as HTMLInputElement;
    expect(current).toHaveAttribute('autocomplete', 'current-password');
    expect(next).toHaveAttribute('autocomplete', 'new-password');
    fireEvent.click(screen.getByRole('button', { name: 'Show current password' }));
    expect(current).toHaveAttribute('type', 'text');
    expect(next).toHaveAttribute('type', 'password');

    // Password managers can fill the DOM without a Solid input event.
    current.value = 'fixture-current-password';
    next.value = 'fixture-next-password';
    confirm.value = 'fixture-typo-password';
    fireEvent.submit(account.querySelector('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('The new passwords do not match');
    expect(fetchMock.mock.calls).toHaveLength(1);

    confirm.value = next.value;
    fireEvent.submit(account.querySelector('form')!);
    expect(await screen.findByText(/Password updated/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/password', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ current_password: 'fixture-current-password', new_password: 'fixture-next-password' }),
    }));
    expect(current).toHaveValue('');
    expect(current).toHaveAttribute('type', 'password');
    expect(next).toHaveValue('');
    expect(confirm).toHaveValue('');
    expect(screen.queryByRole('region', { name: 'Family & Library Admin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'VPS Storage & Quota' })).not.toBeInTheDocument();
  });
});
