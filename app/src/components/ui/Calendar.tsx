import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { IconButton } from './Button';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toYmd(year: number, monthZero: number, day: number): string {
  return `${year}-${pad2(monthZero + 1)}-${pad2(day)}`;
}

function parseYmd(ymd?: string): { year: number; month: number; day: number } | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map((part) => Number.parseInt(part, 10));
  if (!y || !m || !d) return null;
  return { year: y, month: m - 1, day: d };
}

export interface MiniCalendarProps {
  selectedDate: string;
  onSelectDate: (ymd: string) => void;
  highlightedDates?: Set<string>;
  locale?: 'id' | 'en';
  prevMonthLabel: string;
  nextMonthLabel: string;
  clearLabel?: string;
}

const WEEKDAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function MiniCalendar({
  selectedDate,
  onSelectDate,
  highlightedDates,
  locale = 'id',
  prevMonthLabel,
  nextMonthLabel,
  clearLabel,
}: MiniCalendarProps) {
  const todayStr = useMemo(() => {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(new Date());
  }, []);

  const initial = parseYmd(selectedDate) ?? parseYmd(todayStr) ?? {
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
    day: 1,
  };

  const [viewYear, setViewYear] = useState(initial.year);
  const [viewMonth, setViewMonth] = useState(initial.month);

  useEffect(() => {
    const parsed = parseYmd(selectedDate);
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  }, [selectedDate]);

  const monthTitle = useMemo(() => {
    const d = new Date(viewYear, viewMonth, 1);
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'id-ID', {
      month: 'long',
      year: 'numeric',
    }).format(d);
  }, [locale, viewMonth, viewYear]);

  const cells = useMemo(() => {
    const firstDayDow = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const list: Array<{ ymd: string; day: number } | null> = [];
    for (let i = 0; i < firstDayDow; i++) {
      list.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      list.push({ ymd: toYmd(viewYear, viewMonth, day), day });
    }
    return list;
  }, [viewMonth, viewYear]);

  const weekdays = locale === 'en' ? WEEKDAYS_EN : WEEKDAYS_ID;

  const goPrev = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNext = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div
      className="w-full min-w-0 rounded-[var(--radius-container)] py-3 px-1 sm:px-3"
      style={{
        backgroundColor: 'var(--color-bg-card)',
        border: '1px solid var(--color-border-subtle)',
      }}
    >
      <div className="flex items-center justify-between gap-1 px-1 mb-2">
        <IconButton aria-label={prevMonthLabel} variant="subtle" onClick={goPrev}>
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </IconButton>
        <span
          className="text-[14px] font-bold truncate text-center"
          style={{ color: 'var(--color-text-primary)' }}
        >
          {monthTitle}
        </span>
        <IconButton aria-label={nextMonthLabel} variant="subtle" onClick={goNext}>
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </IconButton>
      </div>

      <div
        className="grid gap-[1px] sm:gap-1 mb-1"
        style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}
      >
        {weekdays.map((wd) => (
          <div
            key={wd}
            className="text-center text-[11px] font-semibold py-1 truncate"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {wd}
          </div>
        ))}
      </div>

      <div
        className="grid gap-[1px] sm:gap-1"
        style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}
      >
        {cells.map((cell, idx) => {
          if (!cell) {
            return <div key={`empty-${idx}`} className="min-h-[40px]" aria-hidden="true" />;
          }
          const isSelected = cell.ymd === selectedDate;
          const isToday = cell.ymd === todayStr;
          const hasIndicator = highlightedDates?.has(cell.ymd) ?? false;

          return (
            <button
              key={cell.ymd}
              type="button"
              aria-label={cell.ymd}
              aria-pressed={isSelected}
              onClick={() => onSelectDate(isSelected ? '' : cell.ymd)}
              className="ax-tabular relative flex flex-col items-center justify-center min-w-[40px] min-h-[42px] rounded-[var(--radius-element)] text-[13px] font-semibold cursor-pointer transition-colors duration-[var(--duration-fast)]"
              style={
                isSelected
                  ? {
                      backgroundColor: 'var(--color-accent)',
                      color: 'var(--color-on-accent)',
                    }
                  : isToday
                    ? {
                        backgroundColor: 'var(--color-accent-muted)',
                        color: 'var(--color-text-accent)',
                      }
                    : {
                        backgroundColor: 'transparent',
                        color: 'var(--color-text-primary)',
                      }
              }
            >
              <span>{cell.day}</span>
              {hasIndicator ? (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full mt-0.5"
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--color-accent-secondary)'
                      : 'var(--color-text-accent)',
                  }}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {selectedDate && clearLabel ? (
        <div className="mt-2 px-1 flex justify-end">
          <button
            type="button"
            onClick={() => onSelectDate('')}
            className="inline-flex items-center gap-1 min-h-[40px] px-3 rounded-[var(--radius-element)] text-[12px] font-semibold cursor-pointer"
            style={{
              backgroundColor: 'var(--color-bg-muted)',
              color: 'var(--color-text-primary)',
            }}
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{clearLabel}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface DatePickerInputProps {
  id?: string;
  value: string;
  onChange: (ymd: string) => void;
  placeholder: string;
  locale?: 'id' | 'en';
  prevMonthLabel: string;
  nextMonthLabel: string;
  clearLabel?: string;
  ariaLabel?: string;
}

export function DatePickerInput({
  id,
  value,
  onChange,
  placeholder,
  locale = 'id',
  prevMonthLabel,
  nextMonthLabel,
  clearLabel = 'Reset',
  ariaLabel,
}: DatePickerInputProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative w-full min-w-0">
      <div className="flex items-center gap-1">
        <button
          id={id}
          type="button"
          aria-label={ariaLabel ?? placeholder}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="ax-tabular flex-1 min-w-0 inline-flex items-center justify-between gap-2 min-h-[44px] md:min-h-[40px] px-3 rounded-[var(--radius-element)] text-[16px] md:text-[14px] text-left cursor-pointer"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            color: value ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
            border: '1px solid var(--color-border-default)',
          }}
        >
          <span className="truncate">{value || placeholder}</span>
          <CalendarIcon
            className="w-4 h-4 shrink-0"
            style={{ color: 'var(--color-text-secondary)' }}
            aria-hidden="true"
          />
        </button>
        {value ? (
          <IconButton
            aria-label={clearLabel}
            variant="outline"
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>

      {open ? (
        <div
          className="absolute left-0 right-0 sm:right-auto sm:w-[316px] mt-1.5 z-50 rounded-[var(--radius-container)]"
          style={{ boxShadow: 'var(--shadow-high)' }}
        >
          <MiniCalendar
            selectedDate={value}
            onSelectDate={(next) => {
              onChange(next);
              setOpen(false);
            }}
            locale={locale}
            prevMonthLabel={prevMonthLabel}
            nextMonthLabel={nextMonthLabel}
            clearLabel={clearLabel}
          />
        </div>
      ) : null}
    </div>
  );
}
