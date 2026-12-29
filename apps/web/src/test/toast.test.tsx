import { fireEvent, render, screen, within } from '@solidjs/testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from '../components/ToastContext';

describe('Toast timing and capacity', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps the latest three toasts and removes them after 1.5 seconds', () => {
    vi.useFakeTimers();
    function ShowToasts() {
      const { showToast } = useToast();
      return <button type="button" onClick={() => {
        for (const message of ['First', 'Second', 'Third', 'Fourth']) showToast(message);
      }}>Show toasts</button>;
    }
    render(() => <ToastProvider><ShowToasts /></ToastProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Show toasts' }));
    const region = within(screen.getByRole('region', { name: 'Notifications' }));
    expect(region.queryByText('First')).not.toBeInTheDocument();
    expect(region.getAllByRole('button', { name: 'Close notification' })).toHaveLength(3);
    vi.advanceTimersByTime(1499);
    expect(region.getByText('Fourth')).toBeInTheDocument();
    vi.advanceTimersByTime(1);
    expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument();
  });
});
