import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import InfoModal from './InfoModal';

describe('InfoModal', () => {
  it('renders FAQ content by default and switches to Terms & Conditions', () => {
    const handleClose = vi.fn();
    render(<InfoModal onClose={handleClose} />);

    // Default view shows FAQ
    expect(screen.getByRole('heading', { level: 3, name: /Frequently Asked Questions/i })).toBeInTheDocument();
    expect(screen.getByText(/What is Somma\?/i)).toBeInTheDocument();

    // Switch to Credits tab
    const creditsButton = screen.getByRole('button', { name: /^Credits$/i });
    fireEvent.click(creditsButton);
    expect(screen.getByTestId('team-credits-compact')).toBeInTheDocument();
    expect(screen.getAllByText('Churchill Olusumade').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Adeoye Emmanuel/).length).toBeGreaterThanOrEqual(1);

    // Switch to Terms & Conditions
    const termsButton = screen.getByRole('button', { name: /Terms & Conditions/i });
    fireEvent.click(termsButton);

    expect(screen.getByRole('heading', { level: 3, name: /Terms and Conditions/i })).toBeInTheDocument();
    expect(screen.getByText(/User Responsibilities/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Privacy Policy/i }).getAttribute('href')).toContain('#section-privacy');
    expect(screen.getByRole('link', { name: /Refund & Disclaimer/i }).getAttribute('href')).toContain('#section-refund');
    expect(screen.getByRole('link', { name: /Cookie Policy/i }).getAttribute('href')).toContain('#section-cookies');
    expect(screen.getByRole('link', { name: /Software EULA/i }).getAttribute('href')).toContain('#section-eula');

    // Close button triggers callback
    const closeButton = screen.getByRole('button', { name: /Close dialog/i });
    fireEvent.click(closeButton);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });
});
