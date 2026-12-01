import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import InfoModal from './InfoModal';

describe('InfoModal', () => {
  it('renders FAQ content by default and switches to Terms & Conditions', () => {
    const handleClose = vi.fn();
    render(<InfoModal onClose={handleClose} />);

    // Default view shows FAQ
    expect(screen.getByRole('heading', { level: 3, name: /Frequently Asked Questions/i })).toBeInTheDocument();
    expect(screen.getByText(/What is Somma – Study Partner\?/i)).toBeInTheDocument();

    // Switch to Terms & Conditions
    const termsButton = screen.getByRole('button', { name: /Terms & Conditions/i });
    fireEvent.click(termsButton);

    expect(screen.getByRole('heading', { level: 3, name: /Terms and Conditions/i })).toBeInTheDocument();
    expect(screen.getByText(/User Responsibilities/i)).toBeInTheDocument();

    // Close button triggers callback
    const closeButton = screen.getByRole('button', { name: /Close dialog/i });
    fireEvent.click(closeButton);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });
});
