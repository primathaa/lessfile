import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { motion, useDragControls, type PanInfo } from 'motion/react';
import { usePresence } from '@/lib/use-presence';

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

function useModalAccessibility(
  open: boolean,
  onClose: () => void,
  containerRef: React.RefObject<HTMLDivElement | null>,
) {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const container = containerRef.current;
      if (!container) return;
      // Never hijack focus if the user already focused an input/control inside the modal
      if (document.activeElement && container.contains(document.activeElement)) return;
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    }, 10);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Tab') {
        const container = containerRef.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
        previousFocusRef.current.focus();
      }
    };
  }, [open, containerRef]);
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  closeLabel?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  closeLabel = 'Close dialog',
  maxWidthClass = 'max-w-lg',
  children,
  footer,
}: DialogProps) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { mounted, state } = usePresence(open, 175);
  useModalAccessibility(open, onClose, panelRef);

  if (!mounted) return null;

  return (
    <div
      data-state={state}
      aria-hidden={!open || undefined}
      className="ax-overlay-backdrop fixed inset-0 z-[140] flex items-center justify-center p-3 sm:p-5"
      style={{ backgroundColor: 'rgba(10, 19, 23, 0.56)' }}
      onMouseDown={(e) => {
        if (open && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role={open ? 'dialog' : undefined}
        aria-modal={open ? 'true' : undefined}
        aria-labelledby={open ? titleId : undefined}
        aria-describedby={open && description ? descId : undefined}
        tabIndex={-1}
        data-state={state}
        className={`ax-dialog-panel w-full ${maxWidthClass} flex flex-col rounded-[var(--radius-container)] overflow-hidden`}
        style={{
          maxHeight: 'min(88vh, 88dvh)',
          backgroundColor: 'var(--color-bg-popover)',
          border: '1px solid var(--color-border-default)',
          boxShadow: 'var(--shadow-high)',
        }}
      >
        <div
          className="flex items-start justify-between gap-3 px-4 py-3.5 shrink-0"
          style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
        >
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-[17px] font-bold m-0 leading-snug"
              style={{ color: 'var(--color-text-primary)' }}
            >
              {title}
            </h2>
            {description ? (
              <p
                id={descId}
                className="text-[13px] m-0 mt-0.5"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={onClose}
            className="ax-pressable inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] -my-1 -mr-1 rounded-[var(--radius-element)] cursor-pointer hover:opacity-80"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 min-h-0">{children}</div>

        {footer ? (
          <div
            className="flex items-center justify-end gap-2.5 px-4 py-3 shrink-0 flex-wrap"
            style={{
              borderTop: '1px solid var(--color-border-subtle)',
              backgroundColor: 'var(--color-bg-surface)',
            }}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: 'bottom' | 'right' | 'left';
  closeLabel?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function Sheet({
  open,
  onClose,
  title,
  side = 'bottom',
  closeLabel = 'Close panel',
  children,
  footer,
}: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragControls = useDragControls();
  const { mounted, state } = usePresence(open, 175);
  useModalAccessibility(open, onClose, panelRef);

  if (!mounted) return null;

  const isBottom = side === 'bottom';
  const isLeft = side === 'left';

  const handleBottomDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 90 || info.velocity.y > 480) {
      onClose();
    }
  };

  const sheetHeaderAndBody = (
    <>
      {isBottom ? (
        <div
          className="flex justify-center pt-2.5 pb-1.5 shrink-0 touch-none cursor-grab active:cursor-grabbing select-none"
          aria-hidden="true"
          onPointerDown={(e) => dragControls.start(e)}
        >
          <span
            className="w-11 h-1.5 rounded-full"
            style={{ backgroundColor: 'var(--color-border-default)' }}
          />
        </div>
      ) : null}

      <div
        className={`flex items-center justify-between gap-3 px-4 py-3 shrink-0 ${
          isBottom ? 'touch-none cursor-grab active:cursor-grabbing select-none' : ''
        }`}
        style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
        onPointerDown={isBottom ? (e) => dragControls.start(e) : undefined}
      >
        <h2
          id={titleId}
          className="text-[16px] font-bold m-0 truncate"
          style={{ color: 'var(--color-text-primary)' }}
        >
          {title}
        </h2>
        <button
          type="button"
          aria-label={closeLabel}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onClose}
          className="ax-pressable inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] -my-1 -mr-1 rounded-[var(--radius-element)] cursor-pointer hover:opacity-80"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 overflow-y-auto flex-1 min-h-0">{children}</div>

      {footer ? (
        <div
          className="px-4 py-3 shrink-0"
          style={{
            borderTop: '1px solid var(--color-border-subtle)',
            backgroundColor: 'var(--color-bg-surface)',
          }}
        >
          {footer}
        </div>
      ) : null}
    </>
  );

  return (
    <div
      data-state={state}
      aria-hidden={!open || undefined}
      className={`ax-overlay-backdrop fixed inset-0 z-[140] flex ${
        isBottom ? 'items-end justify-center' : isLeft ? 'items-stretch justify-start' : 'items-stretch justify-end'
      }`}
      style={{ backgroundColor: 'rgba(10, 19, 23, 0.56)' }}
      onMouseDown={(e) => {
        if (open && e.target === e.currentTarget) onClose();
      }}
    >
      {isBottom ? (
        <div
          data-side="bottom"
          data-state={state}
          className="ax-sheet-panel w-full max-w-2xl flex justify-center"
        >
          <motion.div
            ref={panelRef}
            role={open ? 'dialog' : undefined}
            aria-modal={open ? 'true' : undefined}
            aria-labelledby={open ? titleId : undefined}
            tabIndex={-1}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.65 }}
            dragMomentum={false}
            onDragEnd={handleBottomDragEnd}
            className="flex flex-col overflow-hidden w-full rounded-t-[16px]"
            style={{
              maxHeight: 'min(90vh, 90dvh)',
              backgroundColor: 'var(--color-bg-popover)',
              borderTop: '1px solid var(--color-border-default)',
              boxShadow: 'var(--shadow-high)',
              paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            }}
          >
            {sheetHeaderAndBody}
          </motion.div>
        </div>
      ) : (
        <div
          ref={panelRef}
          role={open ? 'dialog' : undefined}
          aria-modal={open ? 'true' : undefined}
          aria-labelledby={open ? titleId : undefined}
          tabIndex={-1}
          data-side={side}
          data-state={state}
          className="ax-sheet-panel flex flex-col overflow-hidden w-full max-w-[380px] ax-h-dvh"
          style={{
            backgroundColor: 'var(--color-bg-popover)',
            borderLeft: !isLeft ? '1px solid var(--color-border-default)' : undefined,
            borderRight: isLeft ? '1px solid var(--color-border-default)' : undefined,
            boxShadow: 'var(--shadow-high)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        >
          {sheetHeaderAndBody}
        </div>
      )}
    </div>
  );
}
