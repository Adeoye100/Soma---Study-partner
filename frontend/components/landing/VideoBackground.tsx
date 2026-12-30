import React, { useEffect, useState } from 'react';

export const WEBM_SRC = '/ascii-magic-11.webm';
export const MP4_SRC = '/ascii-magic-11.mp4';
export const GIF_SRC = '/ascii-magic-11.gif';
export const FALLBACK_IMAGE_SRC = '/ascii-magic-11-fallback.webp';
export const SLOW_NETWORK_TIMEOUT_MS = 7000;

interface NetworkConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

const getNetworkConnection = (nav?: Navigator): NetworkConnectionLike | undefined => {
  if (!nav) return undefined;
  const anyNav = nav as Navigator & {
    connection?: NetworkConnectionLike;
    mozConnection?: NetworkConnectionLike;
    webkitConnection?: NetworkConnectionLike;
  };
  return anyNav.connection || anyNav.mozConnection || anyNav.webkitConnection;
};

/**
 * Returns true when the browser requests reduced motion or reports a low-bandwidth
 * or data-saver connection where only the lightweight static WebP should load.
 */
export function shouldUseStaticFallback(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
  nav: Navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined
): boolean {
  if (win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
    return true;
  }

  const connection = getNetworkConnection(nav);
  if (!connection) {
    return false;
  }

  if (connection.saveData === true) {
    return true;
  }

  if (
    connection.effectiveType === 'slow-2g' ||
    connection.effectiveType === '2g' ||
    connection.effectiveType === '3g'
  ) {
    return true;
  }

  if (typeof connection.downlink === 'number' && connection.downlink > 0 && connection.downlink < 1.5) {
    return true;
  }

  return false;
}

/**
 * VideoBackground
 *
 * Monochrome ASCII motion behind the landing hero.
 * Renders the static WebP fallback immediately, then cross-fades in a compact
 * looping WebM/MP4 video on adequate connections. Automatically stays on the
 * static WebP for reduced-motion, Data Saver, slow connections, or load errors.
 */
export interface VideoBackgroundProps {
  paused?: boolean;
  contained?: boolean;
}

export const VideoBackground: React.FC<VideoBackgroundProps> = ({
  paused = false,
  contained = false,
}) => {
  const [useStaticOnly, setUseStaticOnly] = useState<boolean>(() => shouldUseStaticFallback());
  const [mediaLoaded, setMediaLoaded] = useState<boolean>(false);
  const [mediaFailedOrSlow, setMediaFailedOrSlow] = useState<boolean>(false);

  useEffect(() => {
    const syncPreference = () => {
      const staticOnly = shouldUseStaticFallback();
      setUseStaticOnly(staticOnly);
      if (staticOnly) {
        setMediaLoaded(false);
      }
    };

    syncPreference();

    const mediaQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const connection = getNetworkConnection(navigator);

    mediaQuery?.addEventListener?.('change', syncPreference);
    connection?.addEventListener?.('change', syncPreference);

    return () => {
      mediaQuery?.removeEventListener?.('change', syncPreference);
      connection?.removeEventListener?.('change', syncPreference);
    };
  }, []);

  useEffect(() => {
    if (useStaticOnly || mediaLoaded || mediaFailedOrSlow) {
      return;
    }

    const timer = window.setTimeout(() => {
      setMediaFailedOrSlow(true);
    }, SLOW_NETWORK_TIMEOUT_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [useStaticOnly, mediaLoaded, mediaFailedOrSlow]);

  const showVideo = !paused && !useStaticOnly && !mediaFailedOrSlow;

  return (
    <div
      className={`${contained ? 'absolute' : 'fixed'} inset-0 z-0 pointer-events-none overflow-hidden`}
      aria-hidden="true"
    >
      {/* Lightweight static WebP base layer for instant first paint and low-bandwidth fallback */}
      <img
        src={FALLBACK_IMAGE_SRC}
        alt=""
        decoding="async"
        data-testid="landing-bg-fallback"
        className="absolute inset-0 w-full h-full object-cover"
        style={{ transform: 'scale(1.02)' }}
      />

      {/* Compact looping MP4/WebM video layer, mounted only on adequate connections */}
      {showVideo && (
        <video
          autoPlay
          loop
          muted
          playsInline
          preload="metadata"
          poster={FALLBACK_IMAGE_SRC}
          data-testid="landing-bg-video"
          onLoadedData={() => setMediaLoaded(true)}
          onCanPlay={() => setMediaLoaded(true)}
          onError={() => {
            setMediaLoaded(false);
            setMediaFailedOrSlow(true);
          }}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
            mediaLoaded ? 'opacity-100' : 'opacity-0'
          }`}
          style={{ willChange: 'opacity', transform: 'scale(1.02)' }}
        >
          <source src={MP4_SRC} type="video/mp4" />
          <source src={WEBM_SRC} type="video/webm" />
        </video>
      )}

      {/* Dark-mode scrim (default) */}
      <div
        className="dark-scrim absolute inset-0 transition-opacity duration-300"
        style={{
          background: `
            radial-gradient(ellipse 85% 65% at 50% 38%,
              transparent 0%,
              rgba(30,30,28,0.48) 100%
            ),
            linear-gradient(180deg,
              rgba(30,30,28,0.34) 0%,
              transparent 32%,
              transparent 52%,
              rgba(30,30,28,0.88) 100%
            ),
            rgba(30,30,28,0.66)
          `,
        }}
      />

      {/* Light-mode scrim: warm parchment (#d8cbbc) overlay */}
      <div
        className="light-scrim absolute inset-0 opacity-0 transition-opacity duration-300"
        style={{
          background: `
            radial-gradient(ellipse 85% 65% at 50% 38%,
              transparent 0%,
              rgba(216,203,188,0.58) 100%
            ),
            linear-gradient(180deg,
              rgba(216,203,188,0.42) 0%,
              transparent 38%,
              rgba(216,203,188,0.82) 100%
            ),
            rgba(216,203,188,0.72)
          `,
        }}
      />
    </div>
  );
};

export default VideoBackground;
