import React from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: number;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  fullWidth?: boolean;
  size?: 'sm' | 'md';
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fullWidth = false,
  size = 'md',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex items-center p-1 rounded-[var(--radius-element)] gap-1 ${
        fullWidth ? 'w-full' : ''
      }`}
      style={{
        backgroundColor: 'var(--color-bg-muted)',
        border: '1px solid var(--color-border-subtle)',
      }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-[6px] font-semibold transition-colors duration-[var(--duration-fast)] cursor-pointer min-w-[40px] ${
              size === 'sm'
                ? 'min-h-[40px] md:min-h-[34px] px-2.5 text-[12px]'
                : 'min-h-[40px] md:min-h-[36px] px-3 text-[13px]'
            } ${fullWidth ? 'flex-1 min-w-0' : ''}`}
            style={
              active
                ? {
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                    boxShadow: 'var(--shadow-low)',
                  }
                : {
                    backgroundColor: 'transparent',
                    color: 'var(--color-text-secondary)',
                  }
            }
          >
            <span className="truncate">{opt.label}</span>
            {typeof opt.badge === 'number' && opt.badge > 0 ? (
              <span
                className="ax-tabular px-1.5 py-0.5 rounded-full text-[11px] font-bold"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--color-sunflare)',
                        color: 'var(--color-on-sunflare)',
                      }
                    : {
                        backgroundColor: 'var(--color-bg-surface)',
                        color: 'var(--color-text-primary)',
                      }
                }
              >
                {opt.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface PillProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  count?: number;
}

export function Pill({
  active = false,
  count,
  className = '',
  children,
  type = 'button',
  ...rest
}: PillProps) {
  return (
    <button
      type={type}
      aria-pressed={active}
      className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[38px] min-w-[44px] px-3.5 rounded-[var(--radius-full)] text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-[var(--duration-fast)] ${className}`}
      style={
        active
          ? {
              backgroundColor: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
              border: '1px solid var(--color-accent)',
            }
          : {
              backgroundColor: 'var(--color-bg-surface)',
              color: 'var(--color-text-secondary)',
              border: '1px solid var(--color-border-default)',
            }
      }
      {...rest}
    >
      <span>{children}</span>
      {typeof count === 'number' ? (
        <span
          className="ax-tabular text-[11px] px-1.5 py-0.5 rounded-full font-bold"
          style={
            active
              ? {
                  backgroundColor: 'rgba(255, 255, 255, 0.2)',
                  color: 'var(--color-on-accent)',
                }
              : {
                  backgroundColor: 'var(--color-bg-muted)',
                  color: 'var(--color-text-secondary)',
                }
          }
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}
