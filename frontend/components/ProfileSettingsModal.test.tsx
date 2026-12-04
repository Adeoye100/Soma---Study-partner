import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { User } from '@supabase/supabase-js';
import ProfileSettingsModal from './ProfileSettingsModal';

const mockUser = {
  id: 'user_123',
  email: 'adeoye@example.com',
  user_metadata: { full_name: 'Adeoye Opeyemi' },
  app_metadata: { provider: 'clerk' },
  aud: 'authenticated',
  created_at: new Date().toISOString(),
} as unknown as User;

describe('ProfileSettingsModal', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the active streak, navigates to Analytics, and saves an updated display name', async () => {
    const onClose = vi.fn();
    const onNavigateToAnalytics = vi.fn();
    const onDisplayNameUpdate = vi.fn().mockResolvedValue(undefined);

    render(
      <ProfileSettingsModal
        user={mockUser}
        onClose={onClose}
        streakDays={4}
        onNavigateToAnalytics={onNavigateToAnalytics}
        onDisplayNameUpdate={onDisplayNameUpdate}
      />
    );

    expect(screen.getByText('4 Days Streak')).toBeInTheDocument();

    const nameInput = screen.getByLabelText(/Display Name/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Opeyemi Adeoye' } });
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));

    await waitFor(() => {
      expect(onDisplayNameUpdate).toHaveBeenCalledWith('Opeyemi Adeoye');
    });
    expect(await screen.findByText(/Display name updated/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Analytics/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onNavigateToAnalytics).toHaveBeenCalledTimes(1);
  });
});
