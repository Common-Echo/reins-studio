import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { clampPlayhead } from '../studio/playhead';

type Options = {
  time: number; duration: number; pixelsPerSecond: number;
  timeline: RefObject<HTMLDivElement | null>;
  disabled: boolean; onSeek: (time: number) => void;
};

export function usePlayheadSeek(options: Options) {
  const rulerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; offset: number } | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const [active, setActive] = useState(false);
  const update = () => {
    const rect = rulerRef.current?.getBoundingClientRect();
    if (!rect || !drag.current || latest.current.disabled) return;
    latest.current.onSeek(clampPlayhead(
      (drag.current.x - rect.left - drag.current.offset) / latest.current.pixelsPerSecond,
      latest.current.duration,
    ));
  };
  const down = (event: PointerEvent<HTMLElement>, shark: boolean) => {
    const current = latest.current;
    if (current.disabled || !event.isPrimary || event.button !== 0 || !rulerRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = rulerRef.current.getBoundingClientRect();
    drag.current = { x: event.clientX, offset: shark ? event.clientX - rect.left - current.time * current.pixelsPerSecond : 0 };
    setActive(true);
    update();
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    event.preventDefault();
    drag.current.x = event.clientX;
    update();
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    if (drag.current) { drag.current.x = event.clientX; update(); }
    drag.current = null;
    setActive(false);
  };
  const cancel = () => { drag.current = null; setActive(false); };
  useEffect(() => {
    if (!active) return;
    let frame: number;
    const scroll = () => {
      const timeline = latest.current.timeline.current;
      if (!drag.current || !timeline || latest.current.disabled) return;
      const rect = timeline.getBoundingClientRect();
      const before = timeline.scrollLeft;
      if (drag.current.x < rect.left + 24) timeline.scrollLeft -= 8;
      else if (drag.current.x > rect.right - 24) timeline.scrollLeft += 8;
      if (timeline.scrollLeft !== before) update();
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  useEffect(() => { if (options.disabled) cancel(); }, [options.disabled]);
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: cancel, onLostPointerCapture: cancel };
  return {
    rulerRef,
    rulerHandlers: { ...handlers, onPointerDown: (event: PointerEvent<HTMLElement>) => down(event, false) },
    sharkHandlers: { ...handlers, onPointerDown: (event: PointerEvent<HTMLElement>) => down(event, true) },
  };
}
