import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AuthContainer from './AuthContainer';

vi.mock('@clerk/react', () => ({
  SignIn: () => <div data-testid="clerk-signin-widget">Clerk SignIn</div>,
  SignUp: () => <div data-testid="clerk-signup-widget">Clerk SignUp</div>,
  useAuth: () => ({ isLoaded: true }),
}));

vi.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ resolved: 'dark' }),
}));

describe('AuthContainer legal agreement control', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('requires clicking the agreement button under auth before unlocking and persists consent', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthContainer />
      </MemoryRouter>
    );

    expect(screen.getByTestId('clerk-signin-widget')).toBeInTheDocument();
    expect(screen.getByTestId('legal-consent-gate')).toBeInTheDocument();

    const checkbox = screen.getByTestId('auth-agree-checkbox');
    expect(checkbox).toHaveAttribute('aria-checked', 'false');

    const termsLink = screen.getByRole('link', { name: /^Terms$/i });
    expect(termsLink).toHaveAttribute('href', 'https://docs.sommastudy.com.ng/#section-terms');

    const agreeBtn = screen.getByTestId('auth-agree-button');
    expect(agreeBtn).toHaveTextContent('I Agree & Continue');

    fireEvent.click(agreeBtn);

    expect(checkbox).toHaveAttribute('aria-checked', 'true');
    expect(agreeBtn).toHaveTextContent('[OK] Agreed to Terms & Policies');
    expect(screen.queryByTestId('legal-consent-gate')).not.toBeInTheDocument();
    expect(localStorage.getItem('somma_legal_accepted_v1')).toBeTruthy();
  });
});
