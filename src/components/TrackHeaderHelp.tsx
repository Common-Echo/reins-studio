import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, X } from 'lucide-react';

const explanations = [
  ['Track volume', 'Changes how loud just this track plays. The other tracks stay the same.'],
  ['Track color', 'Pick a color for this track so it is easy to spot on the timeline.'],
  ['Effects', 'Adds or changes sound effects on this track, like echo or tone controls.'],
  ['Remove track', 'Removes this whole track and its clips from the song. You can undo it right away.'],
] as const;

export function TrackHeaderHelp({ trackId, trackName }: { trackId: string; trackName: string }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 8, top: 8 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const popupId = `track-help-${trackId}`;

  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !popupRef.current) return;
    const button = buttonRef.current.getBoundingClientRect();
    const popup = popupRef.current.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(button.right - popup.width, window.innerWidth - popup.width - 8)),
      top: Math.max(8, Math.min(button.bottom + 8, window.innerHeight - popup.height - 8)),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !buttonRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); }
    };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !popupRef.current?.contains(event.target)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return <>
    <button ref={buttonRef} type="button" className="track-help-button" aria-label={`About ${trackName} controls`}
      aria-expanded={open} aria-controls={open ? popupId : undefined} aria-haspopup="dialog"
      onClick={event => { event.stopPropagation(); setOpen(value => !value); }}
      data-testid={`button-track-info-${trackId}`}><Info size={18}/></button>
    {open && createPortal(<div ref={popupRef} id={popupId} className="track-help-popup" role="dialog"
      aria-label={`${trackName} controls`} style={position} onClick={event => event.stopPropagation()}>
      <div className="track-help-heading"><strong>Track controls</strong>
        <button type="button" aria-label="Close track help" onClick={() => { setOpen(false); buttonRef.current?.focus(); }}><X size={17}/></button>
      </div>
      <dl>{explanations.map(([label, description]) => <div key={label}><dt>{label}</dt><dd>{description}</dd></div>)}</dl>
    </div>, document.body)}
  </>;
}