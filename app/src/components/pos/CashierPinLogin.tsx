import React, { useState } from 'react';
import {
  AlertCircle,
  Delete,
  KeyRound,
  Lock,
  Moon,
  Store,
  Sun,
  Volume2,
} from 'lucide-react';
import { Button, Card, IconButton, SegmentedControl, useTheme } from '@/components/ui';
import { useI18n, type Locale } from '@/lib/i18n';
import { unlockPosAudio } from '@/lib/pos-audio';
import { POS_BRANCH_DIRECTORY } from '@/lib/pos-receipt';

export interface CashierPinLoginProps {
  mode: 'login' | 'lock';
  initialOutletId?: string;
  lockedOutletName?: string;
  submitting: boolean;
  errorMessage: string | null;
  onSubmit: (outletId: string, pin: string) => void | Promise<void>;
  onSwitchAccount?: () => void;
}

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function CashierPinLogin({
  mode,
  initialOutletId = POS_BRANCH_DIRECTORY[0].outlet_id,
  lockedOutletName,
  submitting,
  errorMessage,
  onSubmit,
  onSwitchAccount,
}: CashierPinLoginProps) {
  const { t, locale, setLocale } = useI18n();
  const { theme, toggleTheme } = useTheme();

  const [outletId, setOutletId] = useState(initialOutletId);
  const [pin, setPin] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const effectiveOutletId = mode === 'lock' ? initialOutletId : outletId;
  const displayError = localError || errorMessage;
  const logoSrc = `${import.meta.env.BASE_URL}img/lessfille-logo.jpg`;

  const appendDigit = (digit: string) => {
    setLocalError(null);
    setPin((prev) => (prev.length >= 6 ? prev : `${prev}${digit}`));
  };

  const handleBackspace = () => {
    setLocalError(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setLocalError(null);
    setPin('');
  };

  const handlePinInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const digitsOnly = e.target.value.replace(/\D+/g, '').slice(0, 6);
    setLocalError(null);
    setPin(digitsOnly);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    unlockPosAudio();
    if (pin.length < 4) {
      setLocalError(t('pos.pinRequiredError'));
      return;
    }
    setLocalError(null);
    void onSubmit(effectiveOutletId, pin);
  };

  return (
    <div className="ax-pos-shell items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[460px] flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={logoSrc}
              alt={t('pos.brandTitle')}
              width={40}
              height={40}
              className="w-10 h-10 rounded-full object-cover shrink-0"
              style={{ border: '2px solid var(--color-accent)' }}
            />
            <div className="min-w-0">
              <div className="text-[15px] font-extrabold leading-tight truncate">
                {t('pos.brandTitle')}
              </div>
              <div
                className="text-[12px] truncate"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('pos.brandSubtitle')}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <SegmentedControl<Locale>
              ariaLabel={t('common.language')}
              value={locale}
              onChange={setLocale}
              options={[
                { value: 'id', label: 'ID' },
                { value: 'en', label: 'EN' },
              ]}
            />
            <IconButton
              aria-label={theme === 'Dark' ? t('common.lightMode') : t('common.darkMode')}
              variant="outline"
              onClick={toggleTheme}
            >
              {theme === 'Dark' ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </IconButton>
          </div>
        </div>

        <Card elevated className="p-5 sm:p-6">
          <form onSubmit={handleFormSubmit} className="flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div
                className="w-11 h-11 rounded-[var(--radius-element)] flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--color-accent-muted)',
                  color: 'var(--color-text-accent)',
                }}
              >
                {mode === 'lock' ? (
                  <Lock className="w-5 h-5" aria-hidden="true" />
                ) : (
                  <KeyRound className="w-5 h-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <h1 className="text-[20px] font-extrabold leading-snug m-0">
                  {mode === 'lock' ? t('pos.lockScreenTitle') : t('pos.loginTitle')}
                </h1>
                <p
                  className="text-[13px] m-0 mt-1"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {mode === 'lock'
                    ? t('pos.lockScreenDesc', { branch: lockedOutletName || effectiveOutletId })
                    : t('pos.loginSubtitle')}
                </p>
              </div>
            </div>

            {mode === 'login' ? (
              <div className="flex flex-col gap-1.5">
                <span
                  className="text-[13px] font-semibold"
                  style={{ color: 'var(--color-text-primary)' }}
                >
                  {t('pos.selectBranchLabel')}
                </span>
                <div
                  role="radiogroup"
                  aria-label={t('pos.selectBranchLabel')}
                  className="grid grid-cols-1 gap-2"
                >
                  {POS_BRANCH_DIRECTORY.map((branch) => {
                    const selected = outletId === branch.outlet_id;
                    return (
                      <button
                        key={branch.outlet_id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setOutletId(branch.outlet_id);
                          setLocalError(null);
                        }}
                        className="ax-pressable flex items-center justify-between gap-2 min-h-[48px] px-3.5 py-2.5 rounded-[var(--radius-element)] text-left cursor-pointer"
                        style={
                          selected
                            ? {
                                backgroundColor: 'var(--color-accent-muted)',
                                border: '2px solid var(--color-accent)',
                                color: 'var(--color-text-primary)',
                              }
                            : {
                                backgroundColor: 'var(--color-bg-surface)',
                                border: '1px solid var(--color-border-default)',
                                color: 'var(--color-text-primary)',
                              }
                        }
                      >
                        <span className="inline-flex items-center gap-2.5 min-w-0">
                          <Store
                            className="w-4 h-4 shrink-0"
                            style={{
                              color: selected
                                ? 'var(--color-text-accent)'
                                : 'var(--color-text-secondary)',
                            }}
                            aria-hidden="true"
                          />
                          <span className="text-[14px] font-semibold truncate">{branch.name}</span>
                        </span>
                        <span
                          className="w-4 h-4 rounded-full shrink-0"
                          aria-hidden="true"
                          style={
                            selected
                              ? {
                                  backgroundColor: 'var(--color-accent)',
                                  boxShadow: 'inset 0 0 0 3px var(--color-bg-surface)',
                                }
                              : {
                                  border: '2px solid var(--color-border-default)',
                                }
                          }
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* PIN Dots Display + Direct Keyboard Input */}
            <div className="flex flex-col gap-2">
              <label
                htmlFor="pos-pin-input"
                className="text-[13px] font-semibold"
                style={{ color: 'var(--color-text-primary)' }}
              >
                {t('pos.pinLabel')}
              </label>

              <div
                aria-hidden="true"
                className="flex items-center justify-center gap-3 py-2.5 px-3 rounded-[var(--radius-element)]"
                style={{
                  backgroundColor: 'var(--color-bg-body)',
                  border: displayError
                    ? '1px solid var(--color-error)'
                    : '1px solid var(--color-border-default)',
                }}
              >
                {[0, 1, 2, 3, 4, 5].map((slot) => {
                  const filled = slot < pin.length;
                  return (
                    <span
                      key={slot}
                      className="w-4 h-4 rounded-full transition-colors"
                      style={{
                        backgroundColor: filled
                          ? 'var(--color-text-primary)'
                          : 'transparent',
                        border: filled
                          ? '2px solid var(--color-text-primary)'
                          : '2px solid var(--color-border-default)',
                      }}
                    />
                  );
                })}
              </div>

              <input
                id="pos-pin-input"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                maxLength={6}
                value={pin}
                onChange={handlePinInputChange}
                placeholder={t('pos.pinPlaceholder')}
                aria-label={t('pos.pinLabel')}
                className="w-full min-h-[44px] px-3 rounded-[var(--radius-element)] text-center text-[16px] tracking-[0.35em] font-bold"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-text-primary)',
                  border: '1px solid var(--color-border-default)',
                }}
              />
            </div>

            {/* Touchscreen Ergonomic Keypad (>= 48x48px tap targets) */}
            <div className="ax-pos-keypad" role="group" aria-label="PIN Keypad">
              {KEYPAD_DIGITS.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => appendDigit(digit)}
                  disabled={submitting}
                  className="ax-pressable min-h-[52px] min-w-[48px] rounded-[var(--radius-element)] text-[20px] font-bold ax-tabular cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-bg-muted)',
                    color: 'var(--color-text-primary)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={handleClear}
                disabled={submitting || pin.length === 0}
                className="ax-pressable min-h-[52px] min-w-[48px] rounded-[var(--radius-element)] text-[13px] font-semibold cursor-pointer disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-text-secondary)',
                  border: '1px solid var(--color-border-default)',
                }}
              >
                {t('pos.pinKeypadClear')}
              </button>
              <button
                type="button"
                onClick={() => appendDigit('0')}
                disabled={submitting}
                className="ax-pressable min-h-[52px] min-w-[48px] rounded-[var(--radius-element)] text-[20px] font-bold ax-tabular cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-bg-muted)',
                  color: 'var(--color-text-primary)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              >
                0
              </button>
              <button
                type="button"
                onClick={handleBackspace}
                disabled={submitting || pin.length === 0}
                aria-label={t('pos.pinKeypadBackspace')}
                className="ax-pressable min-h-[52px] min-w-[48px] rounded-[var(--radius-element)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-text-secondary)',
                  border: '1px solid var(--color-border-default)',
                }}
              >
                <Delete className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {displayError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3 rounded-[var(--radius-element)] text-[13px] font-medium"
                style={{
                  backgroundColor: 'var(--color-error-muted)',
                  color: 'var(--color-error)',
                  border: '1px solid var(--color-error)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{displayError}</span>
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              fullWidth
              loading={submitting}
              leftIcon={
                mode === 'lock' ? (
                  <Lock className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )
              }
            >
              {mode === 'lock' ? t('pos.unlockBtn') : t('pos.loginSubmitBtn')}
            </Button>

            {mode === 'login' ? (
              <p
                className="text-[12px] text-center m-0"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {t('pos.loginHintAudio')}
              </p>
            ) : onSwitchAccount ? (
              <Button variant="subtle" size="sm" fullWidth onClick={onSwitchAccount}>
                {t('pos.logoutShiftBtn')}
              </Button>
            ) : null}
          </form>
        </Card>
      </div>
    </div>
  );
}
