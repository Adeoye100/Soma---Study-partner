import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import VideoBackground, {
  FALLBACK_IMAGE_SRC,
  GIF_SRC,
  SLOW_NETWORK_TIMEOUT_MS,
  shouldUseStaticFallback,
} from './VideoBackground';

const originalMatchMedia = window.matchMedia;
const originalConnectionDescriptor = Object.getOwnPropertyDescriptor(navigator, 'connection');

function mockMatchMedia(reducedMotion: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? reducedMotion : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
}

function mockConnection(connection?: {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}) {
  Object.defineProperty(navigator, 'connection', {
    configurable: true,
    value: connection
      ? {
          ...connection,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }
      : undefined,
  });
}

describe('VideoBackground', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
    if (originalConnectionDescriptor) {
      Object.defineProperty(navigator, 'connection', originalConnectionDescriptor);
    } else {
      delete (navigator as unknown as { connection?: unknown }).connection;
    }
    vi.restoreAllMocks();
  });

  it('loads the animated GIF over the static fallback on fast networks and fades it in on load', () => {
    mockMatchMedia(false);
    mockConnection({ saveData: false, effectiveType: '4g', downlink: 10 });

    render(<VideoBackground />);

    const fallbackImg = screen.getByTestId('landing-bg-fallback') as HTMLImageElement;
    expect(fallbackImg).toHaveAttribute('src', FALLBACK_IMAGE_SRC);

    const gifImg = screen.getByTestId('landing-bg-gif') as HTMLImageElement;
    expect(gifImg).toHaveAttribute('src', GIF_SRC);
    expect(gifImg.className).toContain('opacity-0');

    fireEvent.load(gifImg);
    expect(gifImg.className).toContain('opacity-100');
  });

  it('falls back to the static WebP image on low-bandwidth networks without requesting the GIF', () => {
    mockMatchMedia(false);

    for (const conn of [
      { saveData: true, effectiveType: '4g', downlink: 10 },
      { saveData: false, effectiveType: '2g', downlink: 0.4 },
      { saveData: false, effectiveType: '3g', downlink: 1.8 },
      { saveData: false, effectiveType: '4g', downlink: 0.8 },
    ]) {
      mockConnection(conn);
      expect(shouldUseStaticFallback()).toBe(true);

      const { unmount } = render(<VideoBackground />);
      expect(screen.getByTestId('landing-bg-fallback')).toHaveAttribute('src', FALLBACK_IMAGE_SRC);
      expect(screen.queryByTestId('landing-bg-gif')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('uses only the static fallback when prefers-reduced-motion is enabled', () => {
    mockMatchMedia(true);
    mockConnection({ saveData: false, effectiveType: '4g', downlink: 10 });

    render(<VideoBackground />);

    expect(screen.getByTestId('landing-bg-fallback')).toHaveAttribute('src', FALLBACK_IMAGE_SRC);
    expect(screen.queryByTestId('landing-bg-gif')).not.toBeInTheDocument();
  });

  it('falls back cleanly to the static image when the GIF errors or exceeds the slow-network timeout', () => {
    vi.useFakeTimers();
    mockMatchMedia(false);
    mockConnection(undefined);

    const { unmount } = render(<VideoBackground />);
    expect(screen.getByTestId('landing-bg-gif')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(SLOW_NETWORK_TIMEOUT_MS + 100);
    });

    expect(screen.queryByTestId('landing-bg-gif')).not.toBeInTheDocument();
    expect(screen.getByTestId('landing-bg-fallback')).toBeInTheDocument();
    unmount();

    render(<VideoBackground />);
    const gifImg = screen.getByTestId('landing-bg-gif');
    fireEvent.error(gifImg);

    expect(screen.queryByTestId('landing-bg-gif')).not.toBeInTheDocument();
    expect(screen.getByTestId('landing-bg-fallback')).toBeInTheDocument();
  });
});
