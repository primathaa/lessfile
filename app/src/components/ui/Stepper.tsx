import { Minus, Plus } from 'lucide-react';

export interface StepperProps {
  value: number;
  min?: number;
  max?: number;
  onDecrement: () => void;
  onIncrement: () => void;
  decrementLabel: string;
  incrementLabel: string;
  disabledIncrement?: boolean;
}

export function Stepper({
  value,
  min = 0,
  max = 99,
  onDecrement,
  onIncrement,
  decrementLabel,
  incrementLabel,
  disabledIncrement = false,
}: StepperProps) {
  const canDec = value > min;
  const canInc = !disabledIncrement && value < max;

  return (
    <div
      className="inline-flex items-center rounded-[var(--radius-element)]"
      style={{
        backgroundColor: 'var(--color-bg-muted)',
        border: '1px solid var(--color-border-default)',
      }}
    >
      <button
        type="button"
        aria-label={decrementLabel}
        disabled={!canDec}
        onClick={onDecrement}
        className="ax-pressable inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] rounded-l-[var(--radius-element)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-85"
        style={{ color: 'var(--color-text-primary)' }}
      >
        <Minus className="w-4 h-4" aria-hidden="true" />
      </button>
      <span
        aria-live="polite"
        className="ax-tabular min-w-[28px] px-1 text-center text-[14px] font-bold select-none"
        style={{ color: 'var(--color-text-primary)' }}
      >
        {value}
      </span>
      <button
        type="button"
        aria-label={incrementLabel}
        disabled={!canInc}
        onClick={onIncrement}
        className="ax-pressable inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] rounded-r-[var(--radius-element)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-85"
        style={{ color: 'var(--color-text-accent)' }}
      >
        <Plus className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}
