import { useEffect, useState } from 'react';

export type PresenceState = 'entering' | 'open' | 'closing';

/**
 * Resolves exit duration according to Astryx Motion reduced-motion policy:
 * - Standard motion: defaultExitMs (175ms, matching --duration-exit)
 * - Reduced motion + coarse pointer (touch): 200ms (opacity cross-fade)
 * - Reduced motion + fine pointer (mouse/trackpad): 0ms (instant unmount)
 */
export function getAstryxExitDurationMs(defaultExitMs = 175): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return defaultExitMs;
  }
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!prefersReduced) {
    return defaultExitMs;
  }
  const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
  return isCoarsePointer ? 200 : 0;
}

/**
 * Keeps an overlay/drawer/floating bar mounted long enough for its CSS exit
 * animation to complete before unmounting from the DOM.
 */
export function usePresence(
  open: boolean,
  defaultExitMs = 175,
): { mounted: boolean; state: PresenceState } {
  const [phase, setPhase] = useState<'unmounted' | 'open'>(open ? 'open' : 'unmounted');

  const mounted = open || phase !== 'unmounted';
  const state: PresenceState = open ? (phase === 'open' ? 'open' : 'entering') : 'closing';

  useEffect(() => {
    if (open) {
      if (phase === 'open') return undefined;
      let innerRaf = 0;
      const outerRaf = window.requestAnimationFrame(() => {
        innerRaf = window.requestAnimationFrame(() => {
          setPhase('open');
        });
      });
      return () => {
        window.cancelAnimationFrame(outerRaf);
        if (innerRaf) window.cancelAnimationFrame(innerRaf);
      };
    }

    if (phase === 'unmounted') {
      return undefined;
    }

    const exitMs = getAstryxExitDurationMs(defaultExitMs);
    const timer = window.setTimeout(() => {
      setPhase('unmounted');
    }, exitMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, phase, defaultExitMs]);

  return { mounted, state };
}
