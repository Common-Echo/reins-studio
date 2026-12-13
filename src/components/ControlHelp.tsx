import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

type OpenHelp = {
  key: string;
  label: string;
  description: string;
  left: number;
  top?: number;
  bottom?: number;
};

export function useControlHelp(): {
  info: (key: string, label: string, description: string, compact?: boolean) => ReactNode;
  tooltip: ReactNode;
} {
  const [open, setOpen] = useState<OpenHelp | null>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-help-key]')) setOpen(null);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(null); };
    const close = () => setOpen(null);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const show = (key: string, label: string, description: string, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2));
    setOpen({
      key, label, description, left,
      ...(window.innerHeight - rect.bottom < 150
        ? { bottom: window.innerHeight - rect.top + 8 }
        : { top: rect.bottom + 8 }),
    });
  };

  const info = (key: string, label: string, description: string, compact = false): ReactNode =>
    <button
      key={key}
      type="button"
      className={`control-help ${compact ? 'control-help-compact' : ''}`}
      data-help-key={key}
      aria-label={`About ${label}`}
      aria-describedby={open?.key === key ? `help-${key}` : undefined}
      aria-expanded={open?.key === key}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse') show(key, label, description, event.currentTarget);
      }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') setOpen(current => current?.key === key ? null : current);
      }}
      onPointerDown={event => {
        event.stopPropagation();
        if (event.pointerType !== 'mouse') {
          if (open?.key === key) setOpen(null);
          else show(key, label, description, event.currentTarget);
        }
      }}
      onClick={event => {
        event.stopPropagation();
        if (event.detail === 0) show(key, label, description, event.currentTarget);
      }}
      onFocus={event => {
        if (event.currentTarget.matches(':focus-visible')) show(key, label, description, event.currentTarget);
      }}
      onBlur={() => setOpen(current => current?.key === key ? null : current)}
    ><Info size={compact ? 13 : 15} aria-hidden="true"/></button>;

  const tooltip = open && createPortal(
    <div id={`help-${open.key}`} className="control-help-tooltip" role="tooltip"
      style={{ left: open.left, top: open.top, bottom: open.bottom }}>
      <strong>{open.label}</strong>
      <span>{open.description}</span>
    </div>,
    document.body,
  );

  return { info, tooltip };
}