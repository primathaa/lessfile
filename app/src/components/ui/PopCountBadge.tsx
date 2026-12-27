import { useEffect, useRef } from 'react';
import { motion, useAnimationControls } from 'motion/react';
import type React from 'react';
import { AX_SPRING_POP } from '@/lib/motion-tokens';

export interface PopCountBadgeProps {
  count: number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/** Badge that springs briefly whenever `count` changes (never on first mount). */
export function PopCountBadge({ count, className = '', style, children }: PopCountBadgeProps) {
  const controls = useAnimationControls();
  const prevCountRef = useRef(count);

  useEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = count;
    if (count !== prev) {
      controls.set({ scale: count > prev ? 1.34 : 0.86 });
      void controls.start({ scale: 1, transition: AX_SPRING_POP });
    }
  }, [count, controls]);

  return (
    <motion.span animate={controls} className={className} style={style}>
      {children}
    </motion.span>
  );
}
