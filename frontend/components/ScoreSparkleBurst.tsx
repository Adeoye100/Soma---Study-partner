import React, { useEffect, useRef, useState } from 'react';

interface SparkleParticle {
  id: number;
  x: number;
  y: number;
  rot: number;
  delayMs: number;
  size: number;
  tone: 'parchment' | 'emerald';
}

// 12 deterministic geometric 4-point stars radiating outward from the Accuracy score.
// Zero Math.random() calls; offsets are static CSS custom properties so the GPU composites cleanly.
const SPARKLE_PARTICLES: SparkleParticle[] = [
  { id: 0,  x: -44, y: -34, rot: -32, delayMs: 0,   size: 8, tone: 'parchment' },
  { id: 1,  x: -18, y: -48, rot: 22,  delayMs: 35,  size: 6, tone: 'emerald' },
  { id: 2,  x: 16,  y: -50, rot: -18, delayMs: 20,  size: 7, tone: 'parchment' },
  { id: 3,  x: 46,  y: -36, rot: 36,  delayMs: 50,  size: 8, tone: 'emerald' },
  { id: 4,  x: 68,  y: -14, rot: -24, delayMs: 70,  size: 6, tone: 'parchment' },
  { id: 5,  x: 74,  y: 12,  rot: 28,  delayMs: 40,  size: 7, tone: 'emerald' },
  { id: 6,  x: 56,  y: 34,  rot: -40, delayMs: 90,  size: 5, tone: 'parchment' },
  { id: 7,  x: 24,  y: 42,  rot: 16,  delayMs: 110, size: 6, tone: 'emerald' },
  { id: 8,  x: -16, y: 40,  rot: -26, delayMs: 85,  size: 6, tone: 'parchment' },
  { id: 9,  x: -46, y: 26,  rot: 30,  delayMs: 65,  size: 7, tone: 'emerald' },
  { id: 10, x: -62, y: 4,   rot: -20, delayMs: 105, size: 5, tone: 'parchment' },
  { id: 11, x: -56, y: -18, rot: 42,  delayMs: 130, size: 6, tone: 'emerald' },
];

export const SPARKLE_CLEANUP_MS = 950;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface ScoreSparkleBurstProps {
  active: boolean;
}

export const ScoreSparkleBurst: React.FC<ScoreSparkleBurstProps> = ({ active }) => {
  const hasFiredRef = useRef(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!active || hasFiredRef.current) return;
    hasFiredRef.current = true;

    if (prefersReducedMotion()) {
      return;
    }

    setVisible(true);
    const timer = window.setTimeout(() => {
      setVisible(false);
    }, SPARKLE_CLEANUP_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [active]);

  if (!visible) return null;

  return (
    <span
      data-testid="score-sparkle-burst"
      aria-hidden="true"
      className="pointer-events-none absolute left-12 top-1/2 z-20"
    >
      {SPARKLE_PARTICLES.map((p) => (
        <svg
          key={p.id}
          width={p.size}
          height={p.size}
          viewBox="0 0 12 12"
          fill="none"
          className={`somma-sparkle-star ${
            p.tone === 'emerald'
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-[#1e1e1c] dark:text-[#d8cbbc]'
          }`}
          style={{
            ['--sx' as string]: `${p.x}px`,
            ['--sy' as string]: `${p.y}px`,
            ['--sr' as string]: `${p.rot}deg`,
            ['--sd' as string]: `${p.delayMs}ms`,
          }}
        >
          <path
            d="M6 0.5L7.35 4.65L11.5 6L7.35 7.35L6 11.5L4.65 7.35L0.5 6L4.65 4.65L6 0.5Z"
            fill="currentColor"
          />
        </svg>
      ))}
    </span>
  );
};

export interface PassingScoreCheckProps {
  active: boolean;
}

export const PassingScoreCheck: React.FC<PassingScoreCheckProps> = ({ active }) => {
  const pathRef = useRef<SVGPathElement | null>(null);

  useEffect(() => {
    const path = pathRef.current;
    if (!path || typeof path.getTotalLength !== 'function') return;
    const len = Math.ceil(path.getTotalLength()) + 1;
    path.style.strokeDasharray = String(len);
    path.style.strokeDashoffset = active ? String(len) : '0';
  }, [active]);

  if (!active) return null;

  return (
    <span
      data-testid="passing-score-check"
      className="t-success-check inline-flex items-center justify-center size-4 text-emerald-600 dark:text-emerald-400"
      data-state="in"
      aria-label="Passing score"
    >
      <svg viewBox="0 0 20 20" fill="none" className="w-full h-full">
        <path
          ref={pathRef}
          d="M4.2 10.4L8.1 14.3L15.8 6.2"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
};

export default ScoreSparkleBurst;
