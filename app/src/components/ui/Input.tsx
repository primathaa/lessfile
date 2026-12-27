import React, { useId } from 'react';

export interface FieldProps {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: (props: { id: string; describedBy?: string; invalid: boolean }) => React.ReactNode;
  className?: string;
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  required,
  children,
  className = '',
}: FieldProps) {
  const autoId = useId();
  const id = htmlFor ?? autoId;
  const errorId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label
        htmlFor={id}
        className="text-[13px] font-semibold leading-snug"
        style={{ color: 'var(--color-text-primary)' }}
      >
        {label}
        {required ? (
          <span className="ml-1" style={{ color: 'var(--color-text-accent)' }} aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[12px] font-medium m-0"
          style={{ color: 'var(--color-error)' }}
        >
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-[12px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const INPUT_BASE_CLASS =
  'w-full min-h-[44px] md:min-h-[40px] px-3 rounded-[var(--radius-element)] text-[16px] md:text-[14px] leading-normal transition-colors duration-[var(--duration-fast)] disabled:opacity-60 disabled:cursor-not-allowed';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  leftAdornment?: React.ReactNode;
  rightAdornment?: React.ReactNode;
  mobileOnlyLeftAdornment?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    invalid = false,
    leftAdornment,
    rightAdornment,
    mobileOnlyLeftAdornment = false,
    className = '',
    style,
    ...rest
  },
  ref,
) {
  if (leftAdornment || rightAdornment) {
    return (
      <div className="relative flex items-center w-full">
        {leftAdornment ? (
          <span
            className={`absolute left-3 items-center pointer-events-none ${
              mobileOnlyLeftAdornment ? 'flex md:hidden' : 'flex'
            }`}
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {leftAdornment}
          </span>
        ) : null}
        <input
          ref={ref}
          aria-invalid={invalid || undefined}
          className={`${INPUT_BASE_CLASS} ${
            leftAdornment ? (mobileOnlyLeftAdornment ? 'pl-9 md:pl-3' : 'pl-9') : ''
          } ${rightAdornment ? 'pr-10' : ''} ${className}`}
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            color: 'var(--color-text-primary)',
            border: `1px solid ${invalid ? 'var(--color-error)' : 'var(--color-border-default)'}`,
            ...style,
          }}
          {...rest}
        />
        {rightAdornment ? (
          <span className="absolute right-2 flex items-center">{rightAdornment}</span>
        ) : null}
      </div>
    );
  }

  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={`${INPUT_BASE_CLASS} ${className}`}
      style={{
        backgroundColor: 'var(--color-bg-surface)',
        color: 'var(--color-text-primary)',
        border: `1px solid ${invalid ? 'var(--color-error)' : 'var(--color-border-default)'}`,
        ...style,
      }}
      {...rest}
    />
  );
});

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { invalid = false, className = '', style, children, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={`${INPUT_BASE_CLASS} ${className}`}
      style={{
        backgroundColor: 'var(--color-bg-surface)',
        color: 'var(--color-text-primary)',
        border: `1px solid ${invalid ? 'var(--color-error)' : 'var(--color-border-default)'}`,
        ...style,
      }}
      {...rest}
    >
      {children}
    </select>
  );
});

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid = false, className = '', style, rows = 3, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={`w-full py-2.5 px-3 rounded-[var(--radius-element)] text-[16px] md:text-[14px] leading-relaxed transition-colors duration-[var(--duration-fast)] disabled:opacity-60 ${className}`}
      style={{
        backgroundColor: 'var(--color-bg-surface)',
        color: 'var(--color-text-primary)',
        border: `1px solid ${invalid ? 'var(--color-error)' : 'var(--color-border-default)'}`,
        ...style,
      }}
      {...rest}
    />
  );
});
