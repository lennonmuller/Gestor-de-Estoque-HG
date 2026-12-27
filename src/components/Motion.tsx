import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface SegmentedTabOption<T extends string> {
  id: T;
  label: string;
}

/**
 * GPU-composited sliding segmented control.
 * Measures active button geometry via offsetLeft/offsetWidth and translates the pill using transform.
 */
export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  variant = 'forest',
  ariaLabel,
  className = '',
}: {
  options: ReadonlyArray<SegmentedTabOption<T>>;
  value: T;
  onChange: (next: T) => void;
  variant?: 'forest' | 'white';
  ariaLabel?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const update = () => {
      const container = containerRef.current;
      const activeBtn = btnRefs.current[value];
      if (!container || !activeBtn) return;
      setIndicator({
        x: activeBtn.offsetLeft,
        w: activeBtn.offsetWidth,
        ready: true,
      });
    };

    update();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(container);
    return () => ro.disconnect();
  }, [value, options]);

  const shellClass =
    variant === 'forest'
      ? 'bg-[#F6F5F0] border-[#E2DFD5]'
      : 'bg-[#F6F5F0] border-[#E2DFD5]';
  const pillClass =
    variant === 'forest'
      ? 'bg-[#1E4D3B]'
      : 'bg-white border border-[#E2DFD5] shadow-[0_1px_2px_rgba(26,36,30,0.06)]';

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex max-w-full items-center overflow-x-auto rounded-lg border p-1 ${shellClass} ${className}`}
    >
      {indicator.ready ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-1 top-1 left-0 rounded-md ${pillClass}`}
          style={{
            width: `${indicator.w}px`,
            transform: `translate3d(${indicator.x}px, 0, 0)`,
            transition: 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
      ) : null}
      {options.map((opt) => {
        const active = opt.id === value;
        const activeText = variant === 'forest' ? 'text-white' : 'text-[#1E4D3B]';
        const inactiveText = 'text-[#5B665F] hover:text-[#1A241E]';
        return (
          <button
            key={opt.id}
            ref={(el) => {
              btnRefs.current[opt.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 shrink-0 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 whitespace-nowrap active:scale-[0.98] ${
              active ? activeText : inactiveText
            } ${!indicator.ready && active ? (variant === 'forest' ? 'bg-[#1E4D3B]' : 'bg-white') : ''}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Lightweight below-the-fold reveal for editorial landing sections.
 * Always leaves content accessible; removes hidden state once intersected.
 */
export function ScrollReveal({
  children,
  delayMs = 0,
  className = '',
}: {
  children: React.ReactNode;
  delayMs?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            io.disconnect();
            break;
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -32px 0px' }
    );
    io.observe(node);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`scroll-reveal ${visible ? 'is-visible' : ''} ${className}`}
      style={delayMs ? { transitionDelay: `${delayMs}ms` } : undefined}
    >
      {children}
    </div>
  );
}

/**
 * Origin-aware animated modal dialog with scrim fade and Escape close.
 */
export function AnimatedDialog({
  open,
  onClose,
  ariaLabel,
  maxWidthClass = 'max-w-md',
  children,
}: {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="animate-scrim fixed inset-0 bg-[#1A241E]/40 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        className={`animate-modal relative z-10 max-h-[calc(100vh-2rem)] w-full ${maxWidthClass} overflow-y-auto rounded-xl border border-[#E2DFD5] bg-white p-5 shadow-[0_24px_48px_-16px_rgba(26,36,30,0.22)]`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
