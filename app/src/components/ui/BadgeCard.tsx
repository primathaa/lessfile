import React from 'react';

export type BadgeTone =
  | 'neutral'
  | 'accent'
  | 'secondary'
  | 'sunflare'
  | 'success'
  | 'warning'
  | 'danger';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

const TONE_STYLES: Record<BadgeTone, React.CSSProperties> = {
  neutral: {
    backgroundColor: 'var(--color-bg-muted)',
    color: 'var(--color-text-secondary)',
    border: '1px solid var(--color-border-subtle)',
  },
  accent: {
    backgroundColor: 'var(--color-accent-muted)',
    color: 'var(--color-text-accent)',
    border: '1px solid transparent',
  },
  secondary: {
    backgroundColor: 'var(--color-accent-secondary-muted)',
    color: 'var(--color-text-accent-secondary)',
    border: '1px solid transparent',
  },
  sunflare: {
    backgroundColor: 'var(--color-sunflare)',
    color: 'var(--color-on-sunflare)',
    border: '1px solid transparent',
  },
  success: {
    backgroundColor: 'var(--color-success-muted)',
    color: 'var(--color-success)',
    border: '1px solid transparent',
  },
  warning: {
    backgroundColor: 'var(--color-warning-muted)',
    color: 'var(--color-warning)',
    border: '1px solid transparent',
  },
  danger: {
    backgroundColor: 'var(--color-error-muted)',
    color: 'var(--color-error)',
    border: '1px solid transparent',
  },
};

export function Badge({ tone = 'neutral', className = '', style, children, ...rest }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[var(--radius-full)] text-[12px] font-semibold leading-tight max-w-full ${className}`}
      style={{
        ...TONE_STYLES[tone],
        ...style,
      }}
      {...rest}
    >
      <span className="truncate">{children}</span>
    </span>
  );
}

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
  elevated?: boolean;
}

export function Card({
  padded = true,
  elevated = false,
  className = '',
  style,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-[var(--radius-container)] min-w-0 ${padded ? 'p-4' : ''} ${className}`}
      style={{
        backgroundColor: 'var(--color-bg-card)',
        border: '1px solid var(--color-border-subtle)',
        boxShadow: elevated ? 'var(--shadow-medium)' : 'var(--shadow-low)',
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
}
