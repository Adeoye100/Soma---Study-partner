import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw } from 'lucide-react';
import { LinkedinIcon, WhatsAppIcon } from '@/components/brand-icons';

export interface CreditMember {
  id: string;
  num: string;
  name: string;
  alias?: string;
  initials: string;
  role: string;
  focus: string;
  photoSrc?: string;
  photoPosition?: string;
  linkedinUrl?: string;
  whatsappUrl?: string;
  pinOffset: number;
  drop: number;
  restDeg: number;
}

export const SOMMA_CREDITS: CreditMember[] = [
  {
    id: 'churchill',
    num: '01',
    name: 'Churchill Olusumade',
    initials: 'CO',
    role: 'Product Manager',
    focus: 'Shapes product direction, student exam workflows, and release priorities across Somma.',
    photoSrc: '/Churchill.jpeg',
    photoPosition: 'center 24%',
    linkedinUrl: 'https://www.linkedin.com/in/olusunmade-churchill-475b6b457',
    pinOffset: 10,
    drop: 24,
    restDeg: -1.4,
  },
  {
    id: 'olamide',
    num: '02',
    name: 'Olamide Olorunshola',
    initials: 'OO',
    role: 'Back-end Developer',
    focus: 'Builds server-side services, API reliability, and backend workflows powering Somma.',
    photoSrc: '/Olamide.jpeg',
    linkedinUrl:
      'https://www.linkedin.com/in/olorunshola-olamide-isaiah?utm_source=share_via&utm_content=profile&utm_medium=member_ios',
    pinOffset: 24,
    drop: 32,
    restDeg: 0.9,
  },
  {
    id: 'kolade',
    num: '03',
    name: 'Kolade Ibrahim',
    initials: 'KI',
    role: 'Database & File Compression Expert',
    focus: 'Optimizes database schemas, compact storage, and study file compression pipelines.',
    whatsappUrl: 'https://wa.me/2349035955651?s=t',
    pinOffset: 24,
    drop: 26,
    restDeg: -0.9,
  },
  {
    id: 'adeoye',
    num: '04',
    name: 'Adeoye Emmanuel',
    alias: 'ADept',
    initials: 'AE',
    role: 'Full Stack Engineer',
    focus: 'Architects the full-stack platform, UI design system, AI exam engine, and security stack.',
    photoSrc: '/adeoye.jpg',
    linkedinUrl: 'https://www.linkedin.com/in/adeoye-opeyemi-b9a423367',
    whatsappUrl: 'https://wa.me/2349035955651?s=t',
    pinOffset: 10,
    drop: 20,
    restDeg: 1.3,
  },
];

interface TeamCreditsSectionProps {
  variant?: 'footer' | 'compact';
  id?: string;
}

interface SpringVal {
  v: number;
  vel: number;
  to: number;
}

const makeSpring = (v: number): SpringVal => ({ v, vel: 0, to: v });
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export const TeamCreditsSection: React.FC<TeamCreditsSectionProps> = ({
  variant = 'footer',
  id,
}) => {
  const isCompact = variant === 'compact';
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({});
  const lineRef = useRef<HTMLDivElement | null>(null);
  const hangRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pendRefs = useRef<Array<HTMLDivElement | null>>([]);
  const tiltRefs = useRef<Array<HTMLDivElement | null>>([]);
  const frontSheenRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const backSheenRefs = useRef<Array<HTMLSpanElement | null>>([]);

  // Keep imperative physics state outside React renders so animations stay at 60fps
  const physicsRef = useRef(
    SOMMA_CREDITS.map((m, i) => ({
      rest: m.restDeg,
      th: 0,
      w: 0,
      push: 0,
      shift: 0,
      rx: makeSpring(0),
      ry: makeSpring(0),
      mx: makeSpring(50),
      my: makeSpring(50),
      glow: makeSpring(0),
      lx: 0,
      lt: 0,
      phase: i * 1.45,
      rate: (Math.PI * 2) / (3.8 + i * 0.45),
      wake: 0,
      settle: 0,
      seenPend: '',
      seenTilt: '',
      seenLight: '',
    }))
  );

  useEffect(() => {
    if (isCompact) return;
    const lineEl = lineRef.current;
    if (!lineEl || typeof window === 'undefined') return;

    const calmMedia = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const isReduced = () => Boolean(calmMedia?.matches);

    const K = 290;
    const C = 11;
    const C_ARRIVE = 4.5;
    const KT = 360;
    const CT = 18;
    const IDLE = 0.28;

    let rafId = 0;
    let lastTime = 0;
    let onScreen = false;
    let arrived = false;

    const resetStyles = () => {
      physicsRef.current.forEach((p, idx) => {
        const pend = pendRefs.current[idx];
        const tilt = tiltRefs.current[idx];
        if (pend) pend.style.transform = `rotate(${p.rest}deg)`;
        if (tilt) tilt.style.transform = '';
        p.seenPend = '';
        p.seenTilt = '';
        p.seenLight = '';
        frontSheenRefs.current[idx]?.style.setProperty('--glow', '0');
        backSheenRefs.current[idx]?.style.setProperty('--glow', '0');
      });
    };

    const step = (now: number) => {
      rafId = 0;
      const dt = lastTime ? Math.min(0.032, (now - lastTime) / 1000) : 1 / 60;
      lastTime = now;
      const t = now / 1000;

      physicsRef.current.forEach((c, idx) => {
        if (now < c.wake) return;
        const target = c.shift + IDLE * Math.sin(t * c.rate + c.phase);
        const damping = now < c.settle ? C_ARRIVE : C;
        c.w += (-K * (c.th - target) - damping * c.w + c.push) * dt;
        c.th += c.w * dt;
        c.push *= Math.exp(-dt / 0.045);

        for (const s of [c.rx, c.ry, c.mx, c.my, c.glow]) {
          s.vel += (-KT * (s.v - s.to) - CT * s.vel) * dt;
          s.v += s.vel * dt;
        }

        const pendTransform = `rotate(${(c.rest + c.th).toFixed(2)}deg)`;
        const tiltTransform = `rotateX(${c.rx.v.toFixed(2)}deg) rotateY(${c.ry.v.toFixed(2)}deg)`;
        const glowStr = Math.max(0, c.glow.v).toFixed(3);
        const lightKey =
          glowStr === '0.000'
            ? glowStr
            : `${glowStr} ${c.mx.v.toFixed(1)} ${c.my.v.toFixed(1)}`;

        const pendEl = pendRefs.current[idx];
        const tiltEl = tiltRefs.current[idx];
        if (pendEl && pendTransform !== c.seenPend) {
          pendEl.style.transform = pendTransform;
          c.seenPend = pendTransform;
        }
        if (tiltEl && tiltTransform !== c.seenTilt) {
          tiltEl.style.transform = tiltTransform;
          c.seenTilt = tiltTransform;
        }
        if (lightKey !== c.seenLight) {
          c.seenLight = lightKey;
          const mxStr = `${c.mx.v.toFixed(1)}%`;
          const myStr = `${c.my.v.toFixed(1)}%`;
          for (const sheen of [frontSheenRefs.current[idx], backSheenRefs.current[idx]]) {
            if (!sheen) continue;
            sheen.style.setProperty('--glow', glowStr);
            sheen.style.setProperty('--mx', mxStr);
            sheen.style.setProperty('--my', myStr);
          }
        }
      });

      if (onScreen && !isReduced()) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    const startLoop = () => {
      if (!rafId && onScreen && !isReduced()) {
        lastTime = 0;
        rafId = window.requestAnimationFrame(step);
      }
    };

    const triggerArrive = () => {
      arrived = true;
      const now = performance.now();
      physicsRef.current.forEach((c, idx) => {
        c.wake = now + idx * 80;
        c.settle = c.wake + 1000;
        c.w = -65;
      });
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          onScreen = entries.some((entry) => entry.isIntersecting);
          if (onScreen && !arrived && !isReduced()) {
            triggerArrive();
          }
          startLoop();
        },
        { threshold: 0.08 }
      );
      observer.observe(lineEl);
    } else {
      onScreen = true;
      startLoop();
    }

    const onMotionPrefChange = () => {
      if (isReduced()) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        resetStyles();
      } else {
        startLoop();
      }
    };

    calmMedia?.addEventListener?.('change', onMotionPrefChange);

    return () => {
      observer?.disconnect();
      calmMedia?.removeEventListener?.('change', onMotionPrefChange);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isCompact]);

  const toggleFlip = (memberId: string, idx: number) => {
    setFlippedIds((prev) => {
      const nextVal = !prev[memberId];
      const p = physicsRef.current[idx];
      if (p) {
        p.w += nextVal ? 55 : -68;
      }
      return { ...prev, [memberId]: nextVal };
    });
  };

  const handlePointerEnter = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (isCompact || e.pointerType !== 'mouse') return;
    const p = physicsRef.current[idx];
    const hangEl = hangRefs.current[idx];
    if (!p || !hangEl) return;
    p.lx = e.clientX;
    p.lt = e.timeStamp;
    p.w += 85;
    hangEl.style.zIndex = '4';
  };

  const handlePointerMove = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (isCompact || e.pointerType !== 'mouse') return;
    const p = physicsRef.current[idx];
    const target = e.currentTarget;
    if (!p) return;

    const r = target.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;

    const fx = clamp((e.clientX - r.left) / r.width, 0, 1);
    const fy = clamp((e.clientY - r.top) / r.height, 0, 1);

    p.rx.to = (0.5 - fy) * 14;
    p.ry.to = (fx - 0.5) * 14;
    p.mx.to = fx * 100;
    p.my.to = fy * 100;
    p.glow.to = 0.85;
    p.shift = (fx - 0.5) * 2.1;

    const dt = (e.timeStamp - p.lt) / 1000;
    if (dt > 0.004 && dt < 0.12) {
      const vx = (e.clientX - p.lx) / dt;
      const lever = clamp((fy - 0.12) / 0.55, 0, 1.2);
      p.push = clamp(2.8 * vx * lever, -950, 950);
    }
    p.lx = e.clientX;
    p.lt = e.timeStamp;
  };

  const handlePointerLeave = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (isCompact || e.pointerType !== 'mouse') return;
    const p = physicsRef.current[idx];
    const hangEl = hangRefs.current[idx];
    if (!p) return;
    p.rx.to = 0;
    p.ry.to = 0;
    p.mx.to = 50;
    p.my.to = 50;
    p.glow.to = 0;
    p.shift = 0;
    if (hangEl) {
      window.setTimeout(() => {
        hangEl.style.zIndex = '';
      }, 650);
    }
  };

  const handleCardKeyDown = (
    memberId: string,
    idx: number,
    e: React.KeyboardEvent<HTMLDivElement>
  ) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleFlip(memberId, idx);
    }
  };

  return (
    <section
      id={id}
      aria-label="Somma team and credits"
      data-testid={isCompact ? 'team-credits-compact' : 'team-credits-footer'}
      className={
        isCompact
          ? 'w-full space-y-5'
          : 'border-t border-border bg-base py-16 sm:py-20 overflow-hidden'
      }
    >
      <div className={isCompact ? 'w-full' : 'max-w-6xl mx-auto px-4 sm:px-6'}>
        {/* Header / Intro */}
        <div
          className={
            isCompact
              ? 'flex flex-col gap-1.5 pb-4 border-b border-border'
              : 'flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-border'
          }
        >
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-[10.5px] font-mono uppercase tracking-[0.14em] text-text-3">
              <span className="inline-block size-1.5 bg-text-1" aria-hidden="true" />
              <span>Credits · Team Faena</span>
            </div>
            <h2
              className={
                isCompact
                  ? 'font-heading text-xl font-bold text-text-1 tracking-tight'
                  : 'font-heading text-2xl sm:text-4xl font-bold text-text-1 tracking-tight leading-tight'
              }
            >
              Built by Team Faena.
            </h2>
          </div>

          <div className={isCompact ? 'text-xs text-text-2' : 'max-w-xs space-y-2'}>
            <p className="text-xs sm:text-sm text-text-2 leading-relaxed">
              Four builders covering product direction, backend systems, file compression, and full-stack engineering.
            </p>
            {!isCompact && (
              <p className="text-[10.5px] font-mono uppercase tracking-[0.12em] text-text-3">
                Click or tap any badge to flip for links
              </p>
            )}
          </div>
        </div>

        {/* Hanging Lanyard Track */}
        <div ref={lineRef} className={isCompact ? 'mt-5' : 'relative mt-8'}>
          <div
            className={
              isCompact
                ? 'grid grid-cols-1 sm:grid-cols-2 gap-4'
                : 'relative grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-5 items-start pb-6'
            }
          >
            {/* Catenary Rope SVG (Desktop footer layout) */}
            {!isCompact && (
              <svg
                className="somma-credits-rope hidden lg:block"
                viewBox="0 0 1000 40"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M 0 6 Q 500 42 1000 6" />
              </svg>
            )}

            {SOMMA_CREDITS.map((member, idx) => {
              const isFlipped = Boolean(flippedIds[member.id]);
              return (
                <div
                  key={member.id}
                  ref={(el) => {
                    hangRefs.current[idx] = el;
                  }}
                  className={isCompact ? 'relative w-full' : 'somma-credits-hang'}
                  style={
                    isCompact
                      ? undefined
                      : ({
                          '--pin': `${member.pinOffset}px`,
                          '--drop': `${member.drop}px`,
                        } as React.CSSProperties)
                  }
                >
                  {!isCompact && <span className="somma-credits-pin hidden lg:block" aria-hidden="true" />}

                  <div
                    ref={(el) => {
                      pendRefs.current[idx] = el;
                    }}
                    className={isCompact ? 'relative w-full' : 'somma-credits-pendulum'}
                    style={
                      isCompact
                        ? undefined
                        : { transform: `rotate(${member.restDeg}deg)` }
                    }
                  >
                    {!isCompact && <span className="somma-credits-string hidden lg:block" aria-hidden="true" />}

                    <article
                      className={`somma-credits-card ${isFlipped ? 'is-flipped' : ''}`}
                      data-testid={`credit-card-${member.id}`}
                    >
                      {!isCompact && <span className="somma-credits-clip hidden lg:block" aria-hidden="true" />}

                      <div
                        ref={(el) => {
                          tiltRefs.current[idx] = el;
                        }}
                        className="somma-credits-tilt"
                        role="button"
                        tabIndex={0}
                        aria-pressed={isFlipped}
                        aria-label={`${isFlipped ? 'Flip back' : 'View contact links for'} ${member.name}, ${member.role}`}
                        onClick={() => toggleFlip(member.id, idx)}
                        onKeyDown={(e) => handleCardKeyDown(member.id, idx, e)}
                        onPointerEnter={(e) => handlePointerEnter(idx, e)}
                        onPointerMove={(e) => handlePointerMove(idx, e)}
                        onPointerLeave={(e) => handlePointerLeave(idx, e)}
                      >
                        <div className="somma-credits-inner">
                          {/* FRONT FACE */}
                          <div
                            className="somma-credits-face somma-credits-front border border-border bg-surface-1"
                            aria-hidden={isFlipped}
                          >
                            <span
                              ref={(el) => {
                                frontSheenRefs.current[idx] = el;
                              }}
                              className="somma-credits-sheen"
                              aria-hidden="true"
                            />

                            <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.12em] text-text-3 mb-3">
                              <span>Faena · Somma</span>
                              <span className="text-text-2">#{member.num}</span>
                            </div>

                            {/* Portrait or Architectural Monogram Tile */}
                            <div className="relative w-full aspect-[4/3.6] border border-border bg-surface-2 overflow-hidden mb-3.5">
                              {member.photoSrc ? (
                                <img
                                  src={member.photoSrc}
                                  alt={`${member.name} portrait`}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover object-top"
                                  style={member.photoPosition ? { objectPosition: member.photoPosition } : undefined}
                                />
                              ) : (
                                <div className="somma-credits-monogram w-full h-full flex flex-col items-center justify-center p-4">
                                  <span className="font-heading text-4xl font-bold tracking-tight text-text-1">
                                    {member.initials}
                                  </span>
                                  <span className="mt-2 px-2 py-0.5 border border-border bg-base/80 text-[9.5px] font-mono uppercase tracking-[0.14em] text-text-3">
                                    Core Builder
                                  </span>
                                </div>
                              )}
                            </div>

                            <div className="flex items-baseline justify-between gap-2">
                              <h3 className="text-sm sm:text-[15px] font-semibold text-text-1 leading-snug truncate">
                                {member.name}
                              </h3>
                              {member.alias && (
                                <span className="px-1.5 py-0.5 border border-border bg-surface-2 text-[9.5px] font-mono uppercase tracking-wider text-text-2 shrink-0">
                                  {member.alias}
                                </span>
                              )}
                            </div>

                            <p className="mt-0.5 text-xs text-text-2 leading-snug line-clamp-2 min-h-[2rem]">
                              {member.role}
                            </p>

                            <div className="mt-auto pt-3 border-t border-border flex items-center justify-between text-[10.5px] font-mono uppercase tracking-[0.1em] text-text-2">
                              <span>View links</span>
                              <span className="inline-flex size-6 items-center justify-center border border-border bg-base text-text-1">
                                <ArrowUpRight className="size-3.5" aria-hidden="true" />
                              </span>
                            </div>
                          </div>

                          {/* BACK FACE */}
                          <div
                            className="somma-credits-face somma-credits-back border border-foreground/40 bg-surface-2"
                            aria-hidden={!isFlipped}
                          >
                            <span
                              ref={(el) => {
                                backSheenRefs.current[idx] = el;
                              }}
                              className="somma-credits-sheen somma-credits-sheen-back"
                              aria-hidden="true"
                            />

                            <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.12em] text-text-3 mb-3.5">
                              <span>Profile / {member.num}</span>
                              <span className="inline-flex items-center gap-1 text-text-2">
                                <RotateCcw className="size-3" aria-hidden="true" />
                                <span>Flip</span>
                              </span>
                            </div>

                            <div className="flex items-center gap-2.5 pb-3 border-b border-border">
                              <div className="size-10 border border-border bg-surface-1 overflow-hidden shrink-0 flex items-center justify-center">
                                {member.photoSrc ? (
                                  <img
                                    src={member.photoSrc}
                                    alt=""
                                    className="w-full h-full object-cover object-top"
                                    style={member.photoPosition ? { objectPosition: member.photoPosition } : undefined}
                                  />
                                ) : (
                                  <span className="font-mono text-xs font-semibold text-text-1">
                                    {member.initials}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-text-1 truncate">
                                  {member.name}
                                  {member.alias ? ` (${member.alias})` : ''}
                                </p>
                                <p className="text-[11px] text-text-2 truncate">{member.role}</p>
                              </div>
                            </div>

                            <p className="mt-3 text-xs text-text-2 leading-relaxed">
                              {member.focus}
                            </p>

                            <div className="mt-auto pt-4 space-y-2">
                              <span className="block text-[9.5px] font-mono uppercase tracking-[0.12em] text-text-3">
                                Connect
                              </span>
                              <div className="flex flex-col gap-1.5">
                                {member.linkedinUrl && (
                                  <a
                                    href={member.linkedinUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex h-8 w-full items-center justify-between px-2.5 border border-primary bg-primary text-primary-foreground text-[11px] font-mono font-semibold hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    <span className="inline-flex items-center gap-2">
                                      <LinkedinIcon className="size-3.5 shrink-0" />
                                      <span>LinkedIn</span>
                                    </span>
                                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                                  </a>
                                )}
                                {member.whatsappUrl && (
                                  <a
                                    href={member.whatsappUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex h-8 w-full items-center justify-between px-2.5 border border-border bg-base text-text-1 text-[11px] font-mono font-semibold hover:border-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    <span className="inline-flex items-center gap-2">
                                      <WhatsAppIcon className="size-3.5 shrink-0" />
                                      <span>WhatsApp</span>
                                    </span>
                                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Section Footnote */}
        {!isCompact && (
          <div className="mt-4 pt-4 border-t border-border/70 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono uppercase tracking-[0.12em] text-text-3">
            <span>Team Faena · Good work has names on it.</span>
            <span>Hover to tilt · Click or tap a badge to view links</span>
          </div>
        )}
      </div>
    </section>
  );
};

export default TeamCreditsSection;
