import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'subtle' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
}

const VARIANT_STYLES: Record<ButtonVariant, React.CSSProperties> = {
  primary: {
    backgroundColor: 'var(--color-accent)',
    color: 'var(--color-on-accent)',
    border: '1px solid transparent',
  },
  secondary: {
    backgroundColor: 'var(--color-bg-muted)',
    color: 'var(--color-text-primary)',
    border: '1px solid var(--color-border-subtle)',
  },
  outline: {
    backgroundColor: 'var(--color-bg-surface)',
    color: 'var(--color-text-primary)',
    border: '1px solid var(--color-border-default)',
  },
  subtle: {
    backgroundColor: 'transparent',
    color: 'var(--color-text-primary)',
    border: '1px solid transparent',
  },
  danger: {
    backgroundColor: 'var(--color-error)',
    color: '#ffffff',
    border: '1px solid transparent',
  },
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] px-3 text-[13px] gap-1.5',
  md: 'min-h-[44px] md:min-h-[40px] px-4 text-[14px] gap-2',
  lg: 'min-h-[48px] px-5 text-[15px] gap-2.5',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    leftIcon,
    rightIcon,
    fullWidth = false,
    disabled,
    className = '',
    style,
    children,
    type = 'button',
    ...rest
  },
  ref,
) {
  const isDisabled = disabled || loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center font-semibold rounded-[var(--radius-element)] select-none transition-[opacity,transform,background-color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${
        SIZE_CLASSES[size]
      } ${fullWidth ? 'w-full' : ''} ${
        isDisabled ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer hover:opacity-92 active:scale-[0.99]'
      } ${className}`}
      style={{
        ...VARIANT_STYLES[variant],
        ...style,
      }}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" /> : leftIcon}
      <span className="truncate">{children}</span>
      {!loading && rightIcon}
    </button>
  );
});

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  'aria-label': string;
  variant?: 'outline' | 'subtle' | 'secondary' | 'primary' | 'danger';
  badgeCount?: number;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant = 'outline', badgeCount, className = '', style, children, type = 'button', disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      className={`relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] rounded-[var(--radius-element)] transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:opacity-90'
      } ${className}`}
      style={{
        ...VARIANT_STYLES[variant],
        ...style,
      }}
      {...rest}
    >
      {children}
      {typeof badgeCount === 'number' && badgeCount > 0 ? (
        <span
          aria-hidden="true"
          className="ax-tabular absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold flex items-center justify-center"
          style={{
            backgroundColor: 'var(--color-sunflare)',
            color: 'var(--color-on-sunflare)',
          }}
        >
          {badgeCount > 99 ? '99+' : badgeCount}
        </span>
      ) : null}
    </button>
  );
});
