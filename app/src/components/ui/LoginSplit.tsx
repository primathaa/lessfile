import React from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { Badge } from './BadgeCard';

export interface LoginSplitProps {
  badgeText: string;
  title: string;
  subtitle: string;
  visualTitle: string;
  visualSubtitle: string;
  visualPoints: string[];
  logoSrc: string;
  logoAlt: string;
  successTitle?: string;
  successDescription?: string;
  isSuccess?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function LoginSplit({
  badgeText,
  title,
  subtitle,
  visualTitle,
  visualSubtitle,
  visualPoints,
  logoSrc,
  logoAlt,
  successTitle,
  successDescription,
  isSuccess = false,
  children,
  footer,
}: LoginSplitProps) {
  return (
    <div className="ax-login-split-container">
      <div className="ax-login-split-grid">
        {/* Form Column */}
        <div className="ax-login-split-form p-5 sm:p-8 flex flex-col justify-center min-w-0">
          {isSuccess ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col items-center justify-center text-center py-8 px-4"
            >
              <div
                className="w-12 h-12 rounded-full flex items-center justify-center mb-3"
                style={{
                  backgroundColor: 'var(--color-success-muted)',
                  color: 'var(--color-success)',
                }}
              >
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              </div>
              <h1
                className="text-[20px] font-bold m-0 mb-1"
                style={{ color: 'var(--color-text-primary)' }}
              >
                {successTitle}
              </h1>
              {successDescription ? (
                <p className="text-[13px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
                  {successDescription}
                </p>
              ) : null}
            </div>
          ) : (
            <>
              <div className="mb-5">
                <Badge tone="accent" className="mb-2.5">
                  {badgeText}
                </Badge>
                <h1
                  className="text-[24px] font-bold m-0 leading-tight"
                  style={{ color: 'var(--color-text-primary)' }}
                >
                  {title}
                </h1>
                <p
                  className="text-[13px] m-0 mt-1.5"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {subtitle}
                </p>
              </div>

              {children}

              {footer ? <div className="mt-5 pt-4 border-t border-[var(--color-border-subtle)]">{footer}</div> : null}
            </>
          )}
        </div>

        {/* Brand / Operations Visual Panel (stacks above form with max-height 180px when container <= 511px) */}
        <div
          className="ax-login-split-visual p-5 sm:p-8 flex flex-col justify-between overflow-hidden min-w-0"
          style={{
            backgroundColor: 'var(--color-accent-secondary)',
            color: 'var(--color-on-accent-secondary)',
          }}
        >
          <div className="flex items-center gap-3">
            <img
              src={logoSrc}
              alt={logoAlt}
              width={48}
              height={48}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover shrink-0"
              style={{ border: '2px solid var(--color-sunflare)' }}
            />
            <div className="min-w-0">
              <div className="text-[16px] sm:text-[18px] font-bold leading-snug truncate">
                {visualTitle}
              </div>
              <div className="text-[12px] opacity-85 truncate">{visualSubtitle}</div>
            </div>
          </div>

          <div className="mt-4 space-y-2.5 hidden sm:block">
            {visualPoints.map((pt) => (
              <div key={pt} className="flex items-start gap-2 text-[13px] leading-snug">
                <ShieldCheck
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: 'var(--color-sunflare)' }}
                  aria-hidden="true"
                />
                <span className="opacity-95">{pt}</span>
              </div>
            ))}
          </div>

          <div className="mt-3 pt-2.5 border-t border-white/15 flex items-center justify-between text-[11px] opacity-85">
            <span>Solo Raya · Jawa Tengah</span>
            <span>Google Sheets Sync</span>
          </div>
        </div>
      </div>
    </div>
  );
}
