import React from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export function Skeleton({ className = '', style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden="true" className={`ax-skeleton ${className}`} style={style} />;
}

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  actions?: React.ReactNode;
  compact?: boolean;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  actions,
  compact = false,
}: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center rounded-[var(--radius-container)] ${
        compact ? 'py-6 px-4' : 'py-10 px-6'
      }`}
      style={{
        backgroundColor: 'var(--color-bg-surface)',
        border: '1px dashed var(--color-border-default)',
      }}
    >
      <div
        className="w-11 h-11 rounded-full flex items-center justify-center mb-3"
        style={{
          backgroundColor: 'var(--color-bg-muted)',
          color: 'var(--color-text-secondary)',
        }}
      >
        {icon ?? <Inbox className="w-5 h-5" aria-hidden="true" />}
      </div>
      <h3 className="text-[16px] font-bold m-0 mb-1" style={{ color: 'var(--color-text-primary)' }}>
        {title}
      </h3>
      {description ? (
        <p
          className="text-[13px] max-w-md m-0 mb-4"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          {description}
        </p>
      ) : null}
      {actions ? (
        <div className="flex items-center justify-center gap-2 flex-wrap">{actions}</div>
      ) : actionLabel && onAction ? (
        <Button variant="outline" size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}

export interface ErrorStateProps {
  title: string;
  description: string;
  retryLabel?: string;
  onRetry?: () => void;
}

export function ErrorState({ title, description, retryLabel, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center text-center rounded-[var(--radius-container)] py-8 px-5"
      style={{
        backgroundColor: 'var(--color-error-muted)',
        border: '1px solid var(--color-error)',
      }}
    >
      <AlertCircle className="w-6 h-6 mb-2" style={{ color: 'var(--color-error)' }} aria-hidden="true" />
      <h3 className="text-[16px] font-bold m-0 mb-1" style={{ color: 'var(--color-text-primary)' }}>
        {title}
      </h3>
      <p className="text-[13px] max-w-md m-0 mb-4" style={{ color: 'var(--color-text-secondary)' }}>
        {description}
      </p>
      {retryLabel && onRetry ? (
        <Button
          variant="outline"
          size="sm"
          leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
          onClick={onRetry}
        >
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
