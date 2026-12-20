import type { Transition } from 'motion/react';

/** Astryx Motion tokens mirrored for `motion/react` (seconds + cubic-bezier arrays). */
export const AX_DURATION = {
  fastMin: 0.13,
  fast: 0.175,
  fastMax: 0.23,
  mediumMin: 0.31,
  medium: 0.41,
  mediumMax: 0.55,
  exit: 0.175,
} as const;

export const AX_EASE = {
  standard: [0.24, 1, 0.4, 1] as [number, number, number, number],
  entrance: [0.24, 1, 0.4, 1] as [number, number, number, number],
  move: [0.24, 1, 0.4, 1] as [number, number, number, number],
  exit: [0.3, 0, 0.6, 0.6] as [number, number, number, number],
};

/** Sliding active indicator (category pills): native-feel critically damped spring. */
export const AX_SPRING_MOVE: Transition = {
  type: 'spring',
  visualDuration: AX_DURATION.fastMax,
  bounce: 0.12,
};

/** Short catalog filter entrance (~200ms, opacity + micro translateY). */
export const AX_FILTER_ENTER: Transition = {
  duration: 0.2,
  ease: AX_EASE.entrance,
};

/** Badge pop when cart quantity increases. */
export const AX_SPRING_POP: Transition = {
  type: 'spring',
  stiffness: 640,
  damping: 16,
  mass: 0.6,
};
