import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Bell, ChevronDown, ChevronLeft, ChevronRight, CircleDot, CircleHelp, Drum, FolderOpen, GripHorizontal, Guitar, Info, Keyboard, Megaphone, Mic2, Minus, Music2, Piano, Play, Plus, Save, Scissors, Settings2, SlidersHorizontal, Sparkles, Square, Trash2, Upload, Volume2, Waves, Wind, X } from 'lucide-react';
import { type Song, type Clip, type Track, type TrackEffect, type EffectType, createSong, createTrack } from './studio/model';
import { EFFECT_GROUPS, EFFECT_DEFINITIONS } from './studio/effects';
import { type InstrumentId, INSTRUMENTS, INSTRUMENT_RANGES, DRUM_PADS } from './studio/instruments';
import { listSongs, readSong, saveSong, saveStarter, deleteSong, saveAudio, isBlank } from './studio/storage';
import { openStudio, firstLook, startSync, sendNow, olderSongs, answerOlder, type SyncStatus } from './studio/sync';
import { getSongs } from './studio/bring';
import { StudioEngine } from './studio/engine';
import { clipSourceOffset, splitClip, trimClip, MIN_CLIP_DURATION } from './studio/clipEdits';
import { importRecording } from './studio/import';
import { ReinRaccoon } from './ReinArt';
import { RibbonBow } from './RibbonBow';
import { PlayheadShark } from './SharkArt';
import { useControlHelp } from './components/ControlHelp';
import { TrackHeaderHelp } from './components/TrackHeaderHelp';
import { clipLayout, moveRestriction, transferClip } from './studio/trackMoves';
import { clampPlayhead, playheadScrollLeft } from './studio/playhead';
import { usePlayheadSeek } from './hooks/use-playhead-seek';

type Dialog = 'songs' | 'settings' | 'delete-song' | 'delete-clip' | 'delete-track' | 'move-clip' | 'older-songs' | null;
type ClipDrag = { clipId: string; trackId: string; x: number; y: number; lastX: number; lastY: number; scrollLeft: number; pointerType: string; start: number; moved: boolean; horizontalMoved: boolean; drop: ClipDrop | null };
type ClipDrop = { trackId: string | null; start: number; reason: string | null };
type Mode = 'idle' | 'playing' | 'instrument-recording' | 'voice-recording';
type RemovedTrack = { songId: string; track: Track; index: number };
const INSTRUMENT_CHOICES = [
  { id: 'piano', name: 'Piano', icon: Piano },
  { id: 'drums', name: 'Drums', icon: Drum },
  { id: 'acoustic-guitar', name: 'Acoustic guitar', icon: Guitar },
  { id: 'electric-guitar', name: 'Electric guitar', icon: Sparkles },
  { id: 'bass-guitar', name: 'Bass guitar', icon: Waves },
  { id: 'violin', name: 'Violin', icon: Music2 },
  { id: 'flute', name: 'Flute', icon: Wind },
  { id: 'saxophone', name: 'Saxophone', icon: AudioLines },
  { id: 'trumpet', name: 'Trumpet', icon: Megaphone },
  { id: 'harp', name: 'Harp', icon: CircleDot },
  { id: 'bells', name: 'Bells', icon: Bell },
] as const;
const WHITE_OFFSETS = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17];
const BLACK_OFFSETS = [1, 3, 6, 8, 10, 13, 15];
const WHITE_LETTERS = ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'"];
const BLACK_LETTERS = ['W', 'E', 'T', 'Y', 'U', 'O', 'P'];
const DRUM_LETTERS = WHITE_LETTERS.slice(0, 10);
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = (midi: number) => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const instruments = INSTRUMENTS.map(item => ({ ...item, icon: INSTRUMENT_CHOICES.find(choice => choice.id === item.id)!.icon }));
const drumPads: ReadonlyArray<{ midi: number; name: string }> = DRUM_PADS;
const instrumentName = (id?: InstrumentId) => instruments.find(item => item.id === (id ?? 'piano'))?.name ?? 'Piano';
const nextTrackName = (song: Song, base: string) => {
  const taken = new Set(song.tracks.map(track => track.name.trim().toLowerCase()));
  let number = 1;
  while (taken.has(`${base} ${number}`.toLowerCase())) number++;
  return `${base} ${number}`;
};
const uid = () => crypto.randomUUID();
const syncLine = (sync: SyncStatus) => sync.problem && sync.state === 'saved' ? 'Some of this is only on this device' : ({
  off: 'Saved on this device', saved: 'Saved to your account', working: 'Saving to your account…',
  offline: sync.waiting ? "Saved here, sends when there's signal" : 'No signal, saved on this device',
  'sign-in': 'Saved here, sign in to send', trouble: 'Saved here, trying your account again',
})[sync.state];
const syncHelp = (sync: SyncStatus) => sync.problem && sync.state === 'saved' ? sync.problem : ({
  off: '', saved: 'These songs open on any device where you sign in.', working: 'Sending your latest changes. You can keep making music.',
  offline: "Everything is safe on this device. It's sent to your account when there's a signal again.",
  'sign-in': 'Your sign-in ran out. Everything is safe on this device. Sign in again to send it to your account.',
  trouble: "Your account can't be reached right now. Everything is safe on this device, and it keeps trying.",
})[sync.state];
const fmt = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;
const musicLength = (song: Song) => Math.max(0, ...song.tracks.flatMap(t => t.clips.map(c => c.start + c.duration)));
const songLength = (song: Song) => Math.max(16, ...song.tracks.flatMap(t => t.clips.map(c => c.start + c.duration + 4)));
const beatLength = (song: Song) => 60 / Math.max(40, song.tempo || 120);
const clampDock = (x: number, y: number, width: number, height: number) => {
  const view = window.visualViewport;
  const left = (view?.offsetLeft ?? 0) + 8;
  const top = (view?.offsetTop ?? 0) + 8;
  return {
    x: Math.max(left, Math.min(x, (view?.offsetLeft ?? 0) + (view?.width ?? window.innerWidth) - width - 8)),
    y: Math.max(top, Math.min(y, (view?.offsetTop ?? 0) + (view?.height ?? window.innerHeight) - height - 8)),
  };
};
const SHADES = [
  { name: 'Bubblegum', bg: '#f4a4cb', border: '#bd4f87', ink: '#572745' },
  { name: 'Lagoon', bg: '#8dd5d5', border: '#3b8995', ink: '#234d5a' },
  { name: 'Grape Soda', bg: '#c4a9e8', border: '#8966af', ink: '#48335e' },
  { name: 'Glitter Bomb', bg: '#f3c8df', border: '#ad6d9d', ink: '#5b3457' },
  { name: 'Pink Current', bg: '#ee82b7', border: '#b13e7d', ink: '#52233f' },
  { name: 'Sea Glass', bg: '#afe3d9', border: '#5c9c9b', ink: '#245658' },
] as const;
const shadeAt = (track: Track & { shade?: string }, index: number) =>
  SHADES.find(shade => shade.name === track.shade) ?? SHADES[index % SHADES.length];
const shadeVars = (shade: typeof SHADES[number]) => ({
  '--shade-bg': shade.bg, '--shade-border': shade.border, '--shade-ink': shade.ink,
}) as CSSProperties;
const EFFECT_PRESETS = [{ name: 'Subtle', value: .18 }, { name: 'Medium', value: .5 }, { name: 'Big', value: .85 }] as const;
const EFFECT_SETTING_LABELS = {
  speed: { label: 'Speed', low: 'Slow', high: 'Fast' },
  repeats: { label: 'Repeats', low: 'A few', high: 'Lots' },
  tone: { label: 'Tone', low: 'Dark', high: 'Bright' },
  threshold: { label: 'Threshold', low: 'Gentle', high: 'Strong' },
} as const;

function App() {
  const [song, setSong] = useState<Song | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [selectedTrack, setSelectedTrack] = useState<string | null>(null);
  const [selectedClip, setSelectedClip] = useState<string | null>(null);
  const [clipDrop, setClipDrop] = useState<ClipDrop | null>(null);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const [removeTrackId, setRemoveTrackId] = useState<string | null>(null);
  const [undoRemoved, setUndoRemoved] = useState<RemovedTrack | null>(null);
  const [shadeTrack, setShadeTrack] = useState<string | null>(null);
  const [effectsTrack, setEffectsTrack] = useState<string | null>(null);
  const [effectInfo, setEffectInfo] = useState<string | null>(null);
  const [effectMore, setEffectMore] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [instrumentPicker, setInstrumentPicker] = useState(false);
  const [mode, setMode] = useState<Mode>('idle');
  const [time, setTime] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [recordSettingsOpen, setRecordSettingsOpen] = useState(false);
  const [dockBottom, setDockBottom] = useState(64);
  const [dockPosition, setDockPosition] = useState<{ x: number; y: number } | null>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('rein-dock-position') || 'null');
      return Number.isFinite(saved?.x) && Number.isFinite(saved?.y) ? saved : null;
    } catch { return null; }
  });
  const [dockMinimized, setDockMinimized] = useState(() => localStorage.getItem('rein-dock-minimized') === 'true');
  const [snap, setSnap] = useState(false);
  const [octave, setOctave] = useState(4);
  const [metronome, setMetronome] = useState(false);
  const [countIn, setCountIn] = useState(false);
  const [hearOtherTracks, setHearOtherTracks] = useState(false);
  const [midiStatus, setMidiStatus] = useState('MIDI: checking…');
  const [voiceDelay, setVoiceDelay] = useState(() => Number(localStorage.getItem('rein-voice-delay') || 0));
  const [masterVolume, setMasterVolume] = useState(() => {
    const stored = localStorage.getItem('rein-master-volume');
    if (stored === null) return 1;
    const saved = Number(stored);
    return Number.isFinite(saved) && saved >= 0 && saved <= 2 ? saved : 1;
  });
  const [tip, setTip] = useState(false);
  const [status, setStatus] = useState('Ready to make something.');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingSounds, setLoadingSounds] = useState(false);
  const [saveState, setSaveState] = useState('Saved');
  const [sync, setSync] = useState<SyncStatus>({ state: 'off', waiting: 0 });
  const [syncNotice, setSyncNotice] = useState('');
  const [older, setOlder] = useState<Song[]>([]);
  const [bringing, setBringing] = useState('');
  const [pressed, setPressed] = useState<number[]>([]);
  const { info, tooltip } = useControlHelp();
  const engineRef = useRef<StudioEngine | null>(null);
  const songRef = useRef<Song | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saving = useRef(0);
  const inUse = useRef(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const bottomPanelRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const dockDragRef = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const keybedRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const playActionRef = useRef<() => void>(() => {});
  const recordActionRef = useRef<() => void>(() => {});
  const backToStartActionRef = useRef<() => void>(() => {});
  const playbackStartRef = useRef(0);
  useEffect(() => {
    if (!recordSettingsOpen) return;
    const dismiss = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !settingsRef.current?.contains(event.target)) setRecordSettingsOpen(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setRecordSettingsOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [recordSettingsOpen]);
  useLayoutEffect(() => {
    const panel = bottomPanelRef.current;
    if (!panel) return;
    const update = () => setDockBottom(Math.max(44, window.innerHeight - panel.getBoundingClientRect().top + 8));
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    window.addEventListener('resize', update);
    update();
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [loading, selectedTrack, selectedClip, song?.id]);
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    const update = () => {
      const rect = dock.getBoundingClientRect();
      setDockPosition(pos => {
        const next = clampDock(pos?.x ?? rect.left, pos?.y ?? rect.top, rect.width, rect.height);
        if (!pos) return next.x === rect.left && next.y === rect.top ? null : next;
        return next.x === pos.x && next.y === pos.y ? pos : next;
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    update();
    return () => { observer.disconnect(); window.removeEventListener('resize', update); window.visualViewport?.removeEventListener('resize', update); window.visualViewport?.removeEventListener('scroll', update); };
  }, [loading, song?.id, dockMinimized, dockBottom]);
  useEffect(() => {
    if (dockPosition) localStorage.setItem('rein-dock-position', JSON.stringify(dockPosition));
  }, [dockPosition]);
  useEffect(() => { localStorage.setItem('rein-dock-minimized', String(dockMinimized)); }, [dockMinimized]);
  const heldNotes = useRef<Map<string, { midi: number; release?: () => void; ended: boolean }>>(new Map());
  const soundUpdateTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const midiInputs = useRef<Map<string, { onmidimessage: ((event: { data: Uint8Array }) => void) | null }>>(new Map());
  const playHeldRef = useRef<(key: string, midi: number) => void>(() => {});
  const releaseHeldRef = useRef<(key: string) => void>(() => {});
  const recordStart = useRef(0);
  const recordingOffset = useRef(0);
  const recordingTrackRef = useRef<string | null>(null);
  const dragRef = useRef<ClipDrag | null>(null);
  const suppressClipClick = useRef<string | null>(null);
  const trimRef = useRef<{ clipId: string; trackId: string; x: number; edge: 'left' | 'right'; original: Clip } | null>(null);
  useEffect(() => {
    if (!moveNotice) return;
    const timer = window.setTimeout(() => setMoveNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [moveNotice]);
  useEffect(() => {
    dragRef.current = null;
    setClipDrop(null);
  }, [mode, song?.id]);

  const persist = useCallback((value: Song) => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    setSaveState('Saving…');
    saving.current++;
    saveQueue.current = saveQueue.current.catch(() => {}).then(() => saveSong(value)).finally(() => { saving.current--; });
    saveQueue.current.then(() => {
      setSongs(prev => [value, ...prev.filter(s => s.id !== value.id)]);
      if (songRef.current?.id === value.id && songRef.current.updatedAt === value.updatedAt) setSaveState('Saved');
    }).catch(err => { setSaveState('Could not save'); setError(`Save failed: ${String(err)}`); });
    return saveQueue.current;
  }, []);

  const changeSong = useCallback((updater: (s: Song) => Song) => {
    const current = songRef.current;
    if (!current) return;
    const next = { ...updater(current), updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
    songRef.current = next;
    setSong(next);
    setSaveState('Unsaved');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void persist(next); }, 650);
  }, [persist]);

  useEffect(() => {
    const engine = new StudioEngine();
    engine.setMasterVolume(masterVolume);
    engineRef.current = engine;
    let mounted = true;
    let stopSync = () => {};
    const open = (next: Song) => { songRef.current = next; setSong(next); setSelectedTrack(null); setSelectedClip(null); setSaveState('Saved'); };
    const relist = async () => { const items = await listSongs(); if (mounted) setSongs(items); return items; };
    const keepInStep = async (followsSignIn: boolean) => {
      stopSync = startSync({
        busy: id => songRef.current?.id === id && (inUse.current || !!saveTimer.current || saving.current > 0 || !!dragRef.current || !!trimRef.current),
        show: next => { if (songRef.current?.id === next.id) { songRef.current = next; setSong(next); } },
        becameCopy: (from, copy) => { if (songRef.current?.id === from) { songRef.current = copy; setSong(copy); } },
        closed: id => { void relist().then(async items => {
          if (!mounted || songRef.current?.id !== id) return;
          if (!items.length) { const fresh = createSong('My first song'); await saveStarter(fresh); if (!mounted) return; items = [fresh]; setSongs(items); }
          open(items[0]);
        }); },
        listChanged: () => { void relist(); },
        notice: setSyncNotice,
        status: setSync,
      });
      if (!followsSignIn) return;
      const before = await olderSongs();
      if (!mounted) return;
      setOlder(before.songs);
      if (before.songs.length && !before.answered) setDialog('older-songs');
    };
    openStudio().then(async followsSignIn => {
      await firstLook().catch(err => { console.warn(err); });
      return followsSignIn;
    }).then(async followsSignIn => {
      const items = await listSongs();
      if (!mounted) return;
      const ordered = [...items].sort((a, b) => b.updatedAt - a.updatedAt);
      if (!ordered.length) {
        const fresh = createSong('My first song');
        await saveStarter(fresh);
        if (!mounted) return;
        setSongs([fresh]);
        songRef.current = fresh;
        setSong(fresh);
      } else {
        setSongs(ordered);
        songRef.current = ordered[0];
        setSong(ordered[0]);
      }
      setLoading(false);
      await keepInStep(followsSignIn);
    }).catch(err => { if (mounted) { setError(`Couldn't open your songs: ${String(err)}`); setLoading(false); } });
    return () => {
      mounted = false;
      stopSync();
      if (saveTimer.current) { clearTimeout(saveTimer.current); if (songRef.current) void saveSong(songRef.current); }
      heldNotes.current.forEach(note => { note.ended = true; note.release?.(); });
      heldNotes.current.clear();
      if (undoTimer.current) clearTimeout(undoTimer.current);
      soundUpdateTimers.current.forEach(timer => clearTimeout(timer));
      soundUpdateTimers.current.clear();
      midiInputs.current.forEach(input => { input.onmidimessage = null; });
      engine.stop();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  inUse.current = mode !== 'idle' || !!busy;
  useEffect(() => {
    // Phones often put a page away without warning, so the last change is saved right then.
    const putAway = () => {
      if (!document.hidden) return;
      if (saveTimer.current && songRef.current) void persist(songRef.current).catch(() => {});
      void saveQueue.current.catch(() => {}).then(sendNow);
    };
    document.addEventListener('visibilitychange', putAway);
    return () => document.removeEventListener('visibilitychange', putAway);
  }, [persist]);

  const changeMasterVolume = (value: number) => {
    setMasterVolume(value);
    engineRef.current?.setMasterVolume(value);
    localStorage.setItem('rein-master-volume', String(value));
  };

  const releaseHeld = useCallback((key: string) => {
    const note = heldNotes.current.get(key);
    if (!note) return;
    note.ended = true;
    note.release?.();
    heldNotes.current.delete(key);
    setPressed([...heldNotes.current.values()].map(item => item.midi));
  }, []);
  const releaseAll = useCallback(() => {
    for (const key of [...heldNotes.current.keys()]) releaseHeld(key);
  }, [releaseHeld]);
  const playHeld = useCallback((key: string, midi: number) => {
    if (!engineRef.current || heldNotes.current.has(key) || document.hidden || loadingSounds) return;
    const track = songRef.current?.tracks.find(item => item.id === selectedTrack);
    if (!track || track.type !== 'piano') return;
    // A keyboard's C4 and following notes can play the kit even when it does
    // not send General MIDI drum note numbers.
    if (track.instrument === 'drums' && key.startsWith('midi:')) {
      midi = drumPads.find(pad => pad.midi === midi)?.midi
        ?? drumPads[((midi - 60) % drumPads.length + drumPads.length) % drumPads.length].midi;
    }
    if (track.instrument !== 'drums') {
      const [low, high] = INSTRUMENT_RANGES[track.instrument ?? 'piano'];
      if (midi < low || midi > high) return;
    }
    const note = { midi, ended: false, release: undefined as (() => void) | undefined };
    heldNotes.current.set(key, note);
    setPressed([...heldNotes.current.values()].map(item => item.midi));
    void engineRef.current.playNote(midi, track.instrument ?? 'piano', track, songRef.current?.tempo).then(release => {
      note.release = release;
      if (note.ended) release();
    }).catch(err => {
      if (heldNotes.current.get(key) === note) releaseHeld(key);
      setError(`Could not play note: ${String(err)}`);
    });
  }, [selectedTrack, releaseHeld, loadingSounds]);
  playHeldRef.current = playHeld;
  releaseHeldRef.current = releaseHeld;

  useEffect(() => { releaseAll(); }, [selectedTrack, octave, releaseAll]);
  useEffect(() => {
    if (!selectedTrack) return;
    const instrument = songRef.current?.tracks.find(track => track.id === selectedTrack)?.instrument;
    setOctave(instrument === 'bass-guitar' ? 2 : instrument === 'acoustic-guitar' || instrument === 'electric-guitar' ? 3 : instrument === 'bells' ? 5 : 4);
    if (keybedRef.current) keybedRef.current.scrollLeft = 0;
  }, [selectedTrack]);
  const selectedInstrument = song?.tracks.find(track => track.id === selectedTrack)?.instrument ?? 'piano';
  useEffect(() => {
    const track = songRef.current?.tracks.find(item => item.id === selectedTrack);
    if (!track || track.type !== 'piano') { setLoadingSounds(false); return; }
    let cancelled = false;
    setLoadingSounds(true);
    void engineRef.current?.prepareInstrument(track.instrument ?? 'piano').then(() => {
      if (!cancelled) {
        setLoadingSounds(false);
        setError(current => current.startsWith('Could not load ') ? '' : current);
      }
    }).catch(err => {
      if (!cancelled) {
        setLoadingSounds(false);
        setError(`Could not load ${instrumentName(track.instrument)} sounds: ${String(err)}`);
      }
    });
    return () => { cancelled = true; };
  }, [selectedTrack, selectedInstrument, song?.id]);
  useEffect(() => {
    const onBlur = () => releaseAll();
    const onVisibility = () => { if (document.hidden) releaseAll(); };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { window.removeEventListener('blur', onBlur); document.removeEventListener('visibilitychange', onVisibility); };
  }, [releaseAll]);

  useEffect(() => {
    const onDown = (event: globalThis.KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return;
      const track = songRef.current?.tracks.find(item => item.id === selectedTrack);
      if (track?.type !== 'piano' || selectedClip) return;
      const key = event.key.toLowerCase();
      if (key === 'z' || key === 'x') {
        event.preventDefault();
        const range = INSTRUMENT_RANGES[track.instrument === 'drums' ? 'piano' : track.instrument ?? 'piano'];
        setOctave(value => Math.max(Math.max(0, Math.floor(range[0] / 12) - 2), Math.min(Math.min(7, Math.floor(range[1] / 12) - 1), value + (key === 'z' ? -1 : 1))));
        return;
      }
      const isDrum = track.instrument === 'drums';
      const offset = isDrum ? DRUM_LETTERS.indexOf(event.key.toUpperCase()) : WHITE_LETTERS.indexOf(event.key.toUpperCase());
      const black = isDrum ? -1 : BLACK_LETTERS.indexOf(event.key.toUpperCase());
      const midi = isDrum ? Number(drumPads[offset]?.midi ?? 36 + offset)
        : (octave + 1) * 12 + (black >= 0 ? BLACK_OFFSETS[black] : WHITE_OFFSETS[offset]);
      if (offset < 0 && black < 0) return;
      event.preventDefault();
      playHeldRef.current(`key:${event.code}`, midi);
    };
    const onUp = (event: globalThis.KeyboardEvent) => releaseHeldRef.current(`key:${event.code}`);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => { window.removeEventListener('keydown', onDown); window.removeEventListener('keyup', onUp); };
  }, [selectedTrack, selectedClip, octave]);

  useEffect(() => {
    type Input = { id: string; name?: string; onmidimessage: ((event: { data: Uint8Array }) => void) | null };
    type Access = { inputs: Map<string, Input>; onstatechange: (() => void) | null };
    const request = (navigator as unknown as { requestMIDIAccess?: () => Promise<Access> }).requestMIDIAccess;
    if (!request) { setMidiStatus('MIDI unavailable in this browser'); return; }
    let disposed = false;
    let access: Access | undefined;
    const sync = () => {
      if (!access || disposed) return;
      const next = new Map<string, Input>();
      access.inputs.forEach(input => {
        next.set(input.id, input);
        input.onmidimessage = event => {
          const [status, midi, velocity] = event.data;
          const kind = status & 0xf0;
          const key = `midi:${input.id}:${status & 0x0f}:${midi}`;
          if (kind === 0x90 && velocity > 0) playHeldRef.current(key, midi);
          else if (kind === 0x80 || kind === 0x90 && velocity === 0) releaseHeldRef.current(key);
        };
      });
      midiInputs.current.forEach((input, id) => {
        if (next.has(id)) return;
        input.onmidimessage = null;
        for (const key of [...heldNotes.current.keys()]) if (key.startsWith(`midi:${id}:`)) releaseHeldRef.current(key);
      });
      midiInputs.current = next;
      setMidiStatus(next.size ? `MIDI: ${[...next.values()].map(input => input.name || 'keyboard').join(', ')}` : 'MIDI: connect a keyboard');
    };
    void request.call(navigator).then(result => {
      if (disposed) return;
      access = result;
      access.onstatechange = sync;
      sync();
    }).catch(() => { if (!disposed) setMidiStatus('MIDI permission unavailable'); });
    return () => {
      disposed = true;
      if (access) access.onstatechange = null;
      midiInputs.current.forEach(input => { input.onmidimessage = null; });
      midiInputs.current.clear();
    };
  }, []);

  useEffect(() => {
    if (mode !== 'instrument-recording' && mode !== 'voice-recording') return;
    const interval = window.setInterval(() => setTime(recordingOffset.current + (performance.now() - recordStart.current) / 1000), 50);
    return () => clearInterval(interval);
  }, [mode]);

  useEffect(() => {
    if (mode.includes('recording') || !timelineRef.current) return;
    const el = timelineRef.current;
    el.scrollLeft = playheadScrollLeft(time, 64 * zoom, el.scrollLeft, el.clientWidth);
  }, [time, mode, zoom]);

  const stop = useCallback(async () => {
    const engine = engineRef.current;
    const current = songRef.current;
    if (!engine) return;
    try {
      if (mode === 'instrument-recording') {
        releaseAll();
        const notes = engine.stopInstrumentRecording();
        engine.stop();
        const recordingTrack = recordingTrackRef.current;
        if (current && recordingTrack && notes.length) {
          const end = Math.max(...notes.map(n => n.start + n.duration));
          const clip = { id: uid(), type: 'piano' as const, start: recordingOffset.current, duration: Math.max(.1, end), notes };
          changeSong(s => ({ ...s, tracks: s.tracks.map(t => t.id === recordingTrack ? { ...t, clips: [...t.clips, clip] } : t) }));
          setSelectedClip(clip.id);
          setStatus('Instrument take added to the timeline.');
        } else setStatus('Nothing played this time. Try another take.');
      } else if (mode === 'voice-recording') {
        setBusy('Finishing recording…');
        const result = await engine.stopVoiceRecording(voiceDelay);
        engine.stop();
        const recordingTrack = recordingTrackRef.current;
        if (current && recordingTrack && result.duration > 0) {
          const audioId = await saveAudio(result.blob);
          const clip = { id: uid(), type: 'audio' as const, start: recordingOffset.current, duration: result.duration, audioId, sourceOffset: result.sourceOffset, name: 'Voice take', normalizationGain: result.normalizationGain, normalizationVersion: 2 };
          changeSong(s => ({ ...s, tracks: s.tracks.map(t => t.id === recordingTrack ? { ...t, clips: [...t.clips, clip] } : t) }));
          setSelectedClip(clip.id);
          setStatus('Voice take added to the timeline.');
        }
      } else {
        releaseAll();
        engine.stop();
        setStatus('Stopped.');
      }
    } catch (err) {
      engine.stop();
      setError(`Could not finish recording: ${String(err)}`);
    } finally {
      setBusy('');
      setMode('idle');
      setTime(mode === 'playing' ? playbackStartRef.current : 0);
      recordingTrackRef.current = null;
    }
  }, [mode, voiceDelay, changeSong, releaseAll]);

  const play = async () => {
    if (!song || !engineRef.current || busy) return;
    if (mode !== 'idle') { await stop(); return; }
    setError('');
    const from = Math.max(0, time);
    playbackStartRef.current = from;
    try {
      setBusy('loading sounds...');
      engineRef.current.setMetronome(metronome);
      setMode('playing');
      setStatus(`Playing from ${fmt(from)}.`);
      await engineRef.current.play(song, t => setTime(t), () => { setMode('idle'); setTime(from); setStatus('Finished playing.'); }, false, from);
    } catch (err) { setMode('idle'); setTime(from); setError(`Playback failed: ${String(err)}`); }
    finally { setBusy(''); }
  };

  const seekPosition = (position: number) => {
    if (!song || busy || mode.includes('recording')) return;
    if (mode === 'playing') {
      releaseAll();
      engineRef.current?.stop();
      setMode('idle');
    }
    const next = clampPlayhead(position, songLength(song));
    playbackStartRef.current = next;
    setTime(next);
    setStatus(`Playback starts at ${fmt(next)}.`);
  };

  const record = async () => {
    if (!song || !engineRef.current || busy) return;
    if (mode === 'instrument-recording' || mode === 'voice-recording') { await stop(); return; }
    const startAt = Math.max(0, time);
    if (mode === 'playing') { engineRef.current.stop(); setMode('idle'); }
    const track = song.tracks.find(t => t.id === selectedTrack);
    if (!track) {
      setAddOpen(true);
      setStatus('Choose an instrument or voice track first.');
      return;
    }
    setError('');
    setSelectedClip(null);
    recordingOffset.current = startAt;
    setTime(startAt);
    if (startAt === 0) timelineRef.current?.scrollTo({ left: 0, behavior: 'smooth' });
    try {
      setBusy(track.type === 'piano' ? 'loading sounds...' : countIn ? 'Counting in…' : 'Getting ready to record…');
      recordingTrackRef.current = track.id;
      engineRef.current.setMetronome(metronome);
      if (track.type === 'piano') {
        await engineRef.current.startInstrumentRecording(song, track.instrument ?? 'piano', track.id, hearOtherTracks, countIn, startAt);
        recordStart.current = performance.now();
        setMode('instrument-recording');
        setStatus(`Recording ${instrumentName(track.instrument)}. Play the notes below.`);
      } else {
        if (!localStorage.getItem('rein-voice-tip-seen')) {
          localStorage.setItem('rein-voice-tip-seen', 'yes');
          setTip(true);
        }
        await engineRef.current.startVoiceRecording(song, track.id, hearOtherTracks, countIn, startAt);
        recordStart.current = performance.now();
        setMode('voice-recording');
        setStatus('Recording voice. Tap Stop when you are done.');
      }
    } catch (err) {
      engineRef.current.stop();
      setMode('idle');
      recordingTrackRef.current = null;
      setError(`Recording could not start. Check microphone permission and try again. ${String(err)}`);
    } finally { setBusy(''); }
  };
  playActionRef.current = () => { void play(); };
  recordActionRef.current = () => { void record(); };
  backToStartActionRef.current = () => seekPosition(0);
  useEffect(() => {
    const onShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code !== 'Space' && event.code !== 'Enter' && event.code !== 'Home') return;
      if (document.querySelector('.overlay')) return;
      if (event.code === 'Home') {
        if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return;
        event.preventDefault();
        backToStartActionRef.current();
        return;
      }
      if (event.target instanceof Element && event.target.closest('input,textarea,select,button,a,[contenteditable="true"],[role="dialog"]')) return;
      event.preventDefault();
      if (event.code === 'Space') playActionRef.current();
      else recordActionRef.current();
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  const answerOlderSongs = async (add: boolean) => {
    setDialog(null);
    try {
      await answerOlder(add);
      if (!add) return;
      setOlder([]);
      const items = await listSongs();
      setSongs(items);
      const newest = items.find(item => !isBlank(item));
      if (newest && songRef.current && isBlank(songRef.current)) await selectSong(newest);
      setSyncNotice('Your songs are in, and on their way to your account.');
    } catch (err) { setError(`Could not add the songs: ${String(err)}`); }
  };
  const bringSongs = async () => {
    setBringing('Waiting for the other page…');
    try {
      const { added, already } = await getSongs();
      const items = await listSongs();
      setSongs(items);
      if (added && songRef.current && isBlank(songRef.current) && !isBlank(items[0])) await selectSong(items[0]);
      setBringing(added ? `Brought in ${added} ${added === 1 ? 'song' : 'songs'}.${already ? ` ${already} ${already === 1 ? 'was' : 'were'} here already.` : ''}`
        : already ? 'Every song from there is here already.' : 'There are no songs at the old address on this device.');
    } catch (err) { setBringing(err instanceof Error ? err.message : String(err)); }
  };
  const selectSong = async (choice: Song) => {
    if (mode !== 'idle') await stop();
    releaseAll();
    if (saveTimer.current && songRef.current) { clearTimeout(saveTimer.current); saveTimer.current = null; await persist(songRef.current).catch(() => {}); }
    const next = await readSong(choice.id).catch(() => undefined) ?? choice; // it may have changed on another device
    songRef.current = next;
    setSong(next);
    setSelectedTrack(null);
    setSelectedClip(null);
    setRemoveTrackId(null);
    setUndoRemoved(null);
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setEffectsTrack(null);
    playbackStartRef.current = 0;
    setTime(0);
    setDialog(null);
    setSaveState('Saved');
    timelineRef.current?.scrollTo({ left: 0 });
  };
  const newSong = async () => {
    if (saveTimer.current && songRef.current) await persist(songRef.current).catch(() => {});
    const fresh = createSong('Untitled song');
    await persist(fresh).catch(() => {});
    await selectSong(fresh);
    setStatus('New song created. Add a track to begin.');
  };
  const removeSong = async () => {
    if (!song) return;
    try {
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
      await saveQueue.current.catch(() => {});
      await deleteSong(song.id);
      setUndoRemoved(null);
      if (undoTimer.current) clearTimeout(undoTimer.current);
      const remaining = songs.filter(s => s.id !== song.id);
      setSongs(remaining);
      if (remaining.length) await selectSong(remaining[0]);
      else {
        const fresh = createSong('My first song');
        await saveStarter(fresh);
        setSongs([fresh]); songRef.current = fresh; setSong(fresh);
        setSelectedTrack(null); setSelectedClip(null);
      }
      setDialog(null);
      setStatus('Song deleted.');
    } catch (err) { setError(`Could not delete song: ${String(err)}`); }
  };
  const addTrack = (type: 'piano' | 'audio', instrument?: InstrumentId) => {
    if (!song) return;
    const track = createTrack(type, nextTrackName(song, type === 'piano' ? instrumentName(instrument) : 'Voice'), instrument);
    changeSong(s => ({ ...s, tracks: [...s.tracks, { ...track, shade: SHADES[s.tracks.length % SHADES.length].name }] }));
    setSelectedTrack(track.id);
    setSelectedClip(null);
    setAddOpen(false);
    setInstrumentPicker(false);
    setStatus(`${track.name} added. Tap Record to make a clip.`);
  };
  const chooseTrack = (track: Track) => {
    setSelectedTrack(track.id);
    setSelectedClip(null);
    setStatus(`Tap Record to start recording ${track.name}.`);
  };
  const confirmRemoveTrack = () => {
    const current = songRef.current;
    if (!current || !removeTrackId || mode !== 'idle' || busy) return;
    const index = current.tracks.findIndex(track => track.id === removeTrackId);
    if (index < 0) { setDialog(null); setRemoveTrackId(null); return; }
    const track = current.tracks[index];
    releaseAll();
    engineRef.current?.stop();
    const soundTimer = soundUpdateTimers.current.get(track.id);
    if (soundTimer) clearTimeout(soundTimer);
    soundUpdateTimers.current.delete(track.id);
    changeSong(s => ({ ...s, tracks: s.tracks.filter(item => item.id !== track.id) }));
    if (selectedTrack === track.id) setSelectedTrack(null);
    if (track.clips.some(clip => clip.id === selectedClip)) setSelectedClip(null);
    if (effectsTrack === track.id) setEffectsTrack(null);
    if (shadeTrack === track.id) setShadeTrack(null);
    setDialog(null);
    setRemoveTrackId(null);
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndoRemoved({ songId: current.id, track, index });
    undoTimer.current = setTimeout(() => { setUndoRemoved(null); undoTimer.current = null; }, 6500);
    setStatus('Track removed.');
  };
  const undoRemoveTrack = () => {
    const removed = undoRemoved;
    if (!removed || songRef.current?.id !== removed.songId) return;
    changeSong(s => {
      if (s.tracks.some(track => track.id === removed.track.id)) return s;
      const tracks = [...s.tracks];
      tracks.splice(Math.min(removed.index, tracks.length), 0, removed.track);
      return { ...s, tracks };
    });
    setSelectedTrack(removed.track.id);
    setSelectedClip(null);
    setUndoRemoved(null);
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    setStatus('Track restored.');
  };
  const updateTrackSound = (trackId: string, update: (track: Track) => Track, immediate = true) => {
    const current = songRef.current;
    const track = current?.tracks.find(item => item.id === trackId);
    if (!current || !track) return;
    const nextTrack = update(track);
    changeSong(s => ({ ...s, tracks: s.tracks.map(item => item.id === trackId ? nextTrack : item) }));
    const pending = soundUpdateTimers.current.get(trackId);
    if (pending) clearTimeout(pending);
    soundUpdateTimers.current.delete(trackId);
    const apply = () => {
      const latest = songRef.current;
      const target = latest?.tracks.find(item => item.id === trackId);
      if (!latest || !target) return;
      void engineRef.current?.setTrackEffects(target, latest.tempo).catch(err => {
        setError(`Could not update ${target.name}'s sound: ${String(err)}`);
      });
    };
    if (immediate) apply();
    else soundUpdateTimers.current.set(trackId, setTimeout(() => {
      soundUpdateTimers.current.delete(trackId);
      apply();
    }, 70));
  };
  const updateEffect = (trackId: string, effectId: string, update: (effect: TrackEffect) => TrackEffect, immediate = true) => {
    updateTrackSound(trackId, track => ({
      ...track, effects: (track.effects ?? []).map(effect => effect.id === effectId ? update(effect) : effect),
    }), immediate);
  };
  const addEffect = (trackId: string, type: EffectType) => {
    const id = uid();
    updateTrackSound(trackId, track => ({
      ...track, effects: track.effects?.some(effect => effect.type === type) ? track.effects
        : [...(track.effects ?? []), { id, type, enabled: true, amount: .5,
          settings: type === 'equalizer' ? { bass: 4, middle: 0, treble: 4 } : undefined }],
    }));
    setEffectMore(null);
    setEffectInfo(null);
  };
  const removeEffect = (trackId: string, effectId: string) => {
    updateTrackSound(trackId, track => ({
      ...track, effects: (track.effects ?? []).filter(effect => effect.id !== effectId),
    }));
    if (effectInfo === effectId) setEffectInfo(null);
    if (effectMore === effectId) setEffectMore(null);
  };
  const doImport = async (file: File) => {
    setAddOpen(false);
    setBusy('Preparing recording… This can take a little while for video.');
    setError('');
    try {
      const result = await importRecording(file);
      setBusy('Adding recording to your song…');
      const audioId = await saveAudio(result.blob);
      if (!songRef.current) throw new Error('Choose a song before importing.');
      const track = createTrack('audio', nextTrackName(songRef.current, 'Imported'));
        const clip = { id: uid(), type: 'audio' as const, start: 0, duration: result.duration, audioId, sourceOffset: 0, name: file.name.replace(/\.[^.]+$/, ''), normalizationGain: result.normalizationGain, normalizationVersion: 2 };
      changeSong(s => ({ ...s, tracks: [...s.tracks, { ...track, shade: SHADES[s.tracks.length % SHADES.length].name, clips: [clip] }] }));
      setSelectedTrack(track.id);
      setSelectedClip(clip.id);
      setStatus('Recording imported. Drag the clip to place it.');
    } catch (err) { setError(`Import failed: ${String(err)}`); }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = ''; }
  };

  const activeTrack = song?.tracks.find(t => t.id === selectedTrack);
  const activeRange = INSTRUMENT_RANGES[activeTrack?.instrument === 'drums' ? 'piano' : activeTrack?.instrument ?? 'piano'];
  const minOctave = Math.max(0, Math.floor(activeRange[0] / 12) - 2);
  const maxOctave = Math.min(7, Math.floor(activeRange[1] / 12) - 1);
  const trackToRemove = song?.tracks.find(t => t.id === removeTrackId);
  const effectsPanelTrack = song?.tracks.find(t => t.id === effectsTrack);
  const infoEffect = effectsPanelTrack?.effects?.find(effect => effect.id === effectInfo);
  const activeClip = activeTrack?.clips.find(c => c.id === selectedClip) ?? song?.tracks.flatMap(t => t.clips).find(c => c.id === selectedClip);
  const activeClipTrack = song?.tracks.find(t => t.clips.some(c => c.id === selectedClip));
  const pxPerSecond = 64 * zoom;
  const duration = song ? songLength(song) : 16;
  const { rulerRef, rulerHandlers, sharkHandlers } = usePlayheadSeek({
    time, duration, pixelsPerSecond: pxPerSecond, timeline: timelineRef,
    disabled: !!busy || mode.includes('recording'), onSeek: seekPosition,
  });
  const timelineWidth = Math.max(1100, duration * pxPerSecond);
  const totalBeats = song ? Math.ceil(duration / beatLength(song)) : 0;
  const layouts = new Map(song?.tracks.map(track => [track.id, clipLayout(track.clips)]));
  const overlapStyle = (track: Track, clip: Clip): CSSProperties => {
    const layout = layouts.get(track.id)?.get(clip.id);
    if (!layout) return {};
    const style: CSSProperties = { top: 12 + Math.min(3, layout.level) * 22 };
    if (layout.overlaps.length) {
      const solid = 'var(--shade-bg)';
      const transparent = 'color-mix(in srgb, var(--shade-bg) 45%, transparent)';
      const stops = [`${solid} 0%`];
      for (const [from, to] of layout.overlaps) {
        const left = from / clip.duration * 100, right = to / clip.duration * 100;
        stops.push(`${solid} ${left}%`, `${transparent} ${left}%`, `${transparent} ${right}%`, `${solid} ${right}%`);
      }
      stops.push(`${solid} 100%`);
      style.backgroundColor = 'transparent';
      style.backgroundImage = `linear-gradient(90deg, ${stops.join(',')})`;
    }
    return style;
  };
  const commitClipMove = (sourceId: string, clipId: string, targetId: string, start?: number) => {
    if (!songRef.current || mode !== 'idle') return false;
    const result = transferClip(songRef.current, sourceId, clipId, targetId, start);
    if (result.reason) { setMoveNotice(result.reason); return false; }
    changeSong(() => result.song);
    setSelectedTrack(targetId);
    setSelectedClip(clipId);
    setMoveNotice(null);
    setStatus(`Clip moved to ${result.song.tracks.find(track => track.id === targetId)?.name}.`);
    return true;
  };

  const moveClip = (trackId: string, clipId: string, start: number) => {
    changeSong(s => ({ ...s, tracks: s.tracks.map(t => t.id === trackId ? { ...t, clips: t.clips.map(c => c.id === clipId ? { ...c, start: Math.max(0, start) } : c) } : t) }));
  };
  const clipPointerDown = (event: ReactPointerEvent<HTMLDivElement>, trackId: string, clip: Clip) => {
    if (mode !== 'idle' || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    suppressClipClick.current = null;
    setMoveNotice(null);
    dragRef.current = { clipId: clip.id, trackId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, scrollLeft: timelineRef.current?.scrollLeft ?? 0, pointerType: event.pointerType, start: clip.start, moved: false, horizontalMoved: false, drop: null };
    setSelectedTrack(trackId);
    setSelectedClip(clip.id);
  };
  const updateClipPreview = (drag: ClipDrag) => {
    const timeline = timelineRef.current;
    const current = songRef.current;
    if (!timeline || !current) return;
    const dx = drag.lastX - drag.x + timeline.scrollLeft - drag.scrollLeft;
    if (Math.abs(dx) >= (drag.pointerType === 'touch' ? 12 : 6)) drag.horizontalMoved = true;
    let start = drag.horizontalMoved ? Math.max(0, drag.start + dx / pxPerSecond) : drag.start;
    if (drag.horizontalMoved && snap) start = Math.round(start / beatLength(current)) * beatLength(current);
    const pane = timeline.closest('.timeline-shell')!.getBoundingClientRect();
    const lane = drag.lastX >= pane.left && drag.lastX <= pane.right
      ? [...timeline.querySelectorAll<HTMLElement>('[data-track-lane]')].find(element => {
        const rect = element.getBoundingClientRect();
        return drag.lastY >= Math.max(rect.top, pane.top) && drag.lastY < Math.min(rect.bottom, pane.bottom);
      }) : undefined;
    const target = current.tracks.find(track => track.id === lane?.dataset.trackLane);
    const clip = current.tracks.find(track => track.id === drag.trackId)?.clips.find(item => item.id === drag.clipId);
    const reason = target && clip ? moveRestriction(clip, target) : 'Drop the clip onto a track.';
    const next = { trackId: target?.id ?? null, start, reason };
    drag.drop = next;
    setClipDrop(previous => previous?.trackId === next.trackId && previous.start === next.start && previous.reason === next.reason ? previous : next);
  };
  const clipPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (!drag.moved && Math.hypot(drag.lastX - drag.x, drag.lastY - drag.y) < (drag.pointerType === 'touch' ? 12 : 6)) return;
    drag.moved = true;
    event.preventDefault();
    updateClipPreview(drag);
  };
  const cancelClipDrag = () => { dragRef.current = null; setClipDrop(null); };
  const clipPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.moved) {
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      updateClipPreview(drag);
      suppressClipClick.current = drag.clipId;
      if (drag.drop?.trackId && !drag.drop.reason) commitClipMove(drag.trackId, drag.clipId, drag.drop.trackId, drag.drop.start);
      else setMoveNotice(drag.drop?.reason ?? 'Drop the clip onto a track.');
    }
    cancelClipDrag();
  };
  useEffect(() => {
    if (!clipDrop) return;
    let frame: number;
    const scroll = () => {
      const drag = dragRef.current;
      const timeline = timelineRef.current;
      if (!drag?.moved || !timeline) return;
      const rect = timeline.getBoundingClientRect();
      const beforeTop = timeline.scrollTop, beforeLeft = timeline.scrollLeft;
      if (drag.lastY < rect.top + 28) timeline.scrollTop -= 8;
      else if (drag.lastY > rect.bottom - 28) timeline.scrollTop += 8;
      if (drag.horizontalMoved) {
        if (drag.lastX >= rect.left && drag.lastX < rect.left + 18) timeline.scrollLeft -= 6;
        else if (drag.lastX > rect.right - 18 && drag.lastX <= rect.right) timeline.scrollLeft += 6;
      }
      if (timeline.scrollTop !== beforeTop || timeline.scrollLeft !== beforeLeft) updateClipPreview(drag);
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [!!clipDrop, zoom, snap]);
  const updateTrim = (trackId: string, clipId: string, original: Clip, edge: 'left' | 'right', delta: number) => {
    const trimmed = trimClip(original, edge, delta, snap && song ? beatLength(song) : undefined);
    changeSong(s => ({ ...s, tracks: s.tracks.map(track => track.id === trackId
      ? { ...track, clips: track.clips.map(clip => clip.id === clipId ? trimmed : clip) } : track) }));
  };
  const trimPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, trackId: string, clip: Clip, edge: 'left' | 'right') => {
    event.stopPropagation();
    if (mode !== 'idle') return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    trimRef.current = { clipId: clip.id, trackId, x: event.clientX, edge: rect.width < 56 ? (event.clientX < rect.left + rect.width / 2 ? 'left' : 'right') : edge, original: clip };
    setSelectedTrack(trackId);
    setSelectedClip(clip.id);
  };
  const trimPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = trimRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    updateTrim(drag.trackId, drag.clipId, drag.original, drag.edge, (event.clientX - drag.x) / pxPerSecond);
  };
  const trimKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, trackId: string, clip: Clip, edge: 'left' | 'right') => {
    if (mode !== 'idle' || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    updateTrim(trackId, clip.id, clip, edge, (event.key === 'ArrowLeft' ? -1 : 1) * (snap && song ? beatLength(song) : .05));
  };
  const splitSelectedClip = () => {
    if (!activeClip || !activeClipTrack || mode !== 'idle') return;
    const halves = splitClip(activeClip, time, uid());
    if (!halves) return;
    changeSong(s => ({ ...s, tracks: s.tracks.map(track => track.id === activeClipTrack.id
      ? { ...track, clips: track.clips.flatMap(clip => clip.id === activeClip.id ? halves : [clip]) } : track) }));
    setSelectedClip(halves[1].id);
    setStatus('Clip split. Select a half to trim or delete it.');
  };
  const dockGripDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (!dockMinimized) event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = dockRef.current!.getBoundingClientRect();
    dockDragRef.current = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, moved: false };
  };
  const dockGripMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dockDragRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 6) return;
    drag.moved = true;
    const rect = dockRef.current!.getBoundingClientRect();
    setDockPosition(clampDock(drag.left + event.clientX - drag.x, drag.top + event.clientY - drag.y, rect.width, rect.height));
  };
  const toggleDock = () => {
    const rect = dockRef.current!.getBoundingClientRect();
    if (!dockPosition) setDockPosition({ x: rect.left, y: rect.top });
    setDockMinimized(value => !value);
  };
  const dockPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dockDragRef.current;
    dockDragRef.current = null;
    // Handle touch taps on release instead of relying on a synthetic click
    // after pointer capture, which mobile browsers can omit following a drag.
    if (dockMinimized && drag && !drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 6) {
      event.preventDefault();
      toggleDock();
    }
  };
  const pressKey = (event: ReactPointerEvent<HTMLButtonElement>, midi: number) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    playHeld(`pointer:${event.pointerId}`, midi);
  };
  const releaseKey = (pointerId: number) => releaseHeld(`pointer:${pointerId}`);

  if (loading) return <div className="app"><header className="topbar"><div className="brand"><div className="brand-mark"><Music2 size={18}/></div><strong className="brand-name">Rein&apos;s Studio<RibbonBow className="title-bow"/><ReinRaccoon className="title-raccoon" decorative/></strong></div></header><div className="zero-state"><strong>Opening your studio…</strong><span>Getting your songs ready.</span></div></div>;
  if (!song) return <div className="app"><div className="zero-state"><strong>Couldn't open the studio</strong><span>{error}</span><button className="btn btn-primary" onClick={() => window.location.reload()} data-testid="button-retry">Try again</button></div></div>;

  return <div className="app">
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><AudioLines size={20} strokeWidth={2.5}/></div><div><div className="brand-name">Rein&apos;s Studio<RibbonBow className="title-bow"/><ReinRaccoon className="title-raccoon" decorative/></div><div className="brand-sub">Your music space</div></div></div>
      <div className="song-control"><input aria-label="Song name" data-testid="input-song-name" className="song-name" value={song.name} onChange={e => changeSong(s => ({ ...s, name: e.target.value }))} onBlur={() => { if (!songRef.current?.name.trim()) changeSong(s => ({ ...s, name: 'Untitled song' })); }}/><span className="saved-indicator" data-testid="status-save">{saveState === 'Saved' && sync.state !== 'off' ? syncLine(sync) : saveState}</span></div>
      <div className="top-actions">
        <button className="btn btn-icon-mobile" onClick={() => setDialog('songs')} data-testid="button-open-songs"><FolderOpen size={16}/><span className="label-hide">My songs</span></button>
        <button className="btn btn-icon-mobile" onClick={() => { void persist(song); setStatus(sync.state === 'off' ? 'Song saved on this device.' : 'Song saved.'); sendNow(); }} data-testid="button-save-song"><Save size={16}/><span className="label-hide">Save</span></button>
        <button className="btn btn-icon" aria-label="Settings" title="Settings" onClick={() => setDialog('settings')} data-testid="button-settings"><Settings2 size={18}/></button>
      </div>
    </header>
    <div className="transport-wrap">
      <div className="transport">
        <div className="transport-help-pair"><div className="timebox" data-testid="text-playback-time">{fmt(time)}<small>/ {fmt(musicLength(song))}</small></div>{info('time', 'Time', 'Where the playhead is now / how long the song is.')}</div>
        <div className="transport-help-pair">
          <label className="master-volume"><Volume2 size={15}/><span>Master volume</span><input type="range" min="0" max="2" step=".05" value={masterVolume} onChange={e => changeMasterVolume(Number(e.target.value))} aria-label="Master volume" data-testid="input-master-volume"/><output>{Math.round(masterVolume * 100)}%</output></label>
          {info('master', 'Master volume', 'How loud the whole song plays. 100% is normal; go higher to boost it.')}
        </div>
        <div className="settings-wrap" ref={settingsRef}>
          <button type="button" className="btn recording-settings-toggle" onClick={() => setRecordSettingsOpen(value => !value)} aria-expanded={recordSettingsOpen} aria-controls="recording-settings-panel" data-testid="button-recording-settings"><Settings2 size={17}/> Recording settings</button>
          {recordSettingsOpen && <div className="recording-settings" id="recording-settings-panel" role="region" aria-label="Recording settings">
            <div className="recording-settings-head"><strong>Recording settings</strong><button type="button" className="dialog-close" aria-label="Close recording settings" onClick={() => setRecordSettingsOpen(false)}><X size={16}/></button></div>
            <div className="setting-row"><label className="control-label" htmlFor="song-tempo">Tempo (BPM)</label><div className="setting-control"><input id="song-tempo" className="tempo-input" type="number" min="40" max="240" aria-label="Tempo in beats per minute" data-testid="input-tempo" value={song.tempo} onChange={e => changeSong(s => ({ ...s, tempo: Math.min(240, Math.max(40, Number(e.target.value) || 40)) }))}/>{info('tempo', 'Tempo (BPM)', "How fast the song's beat is, in beats per minute. Higher is faster. It sets the metronome, count-in, and beat lines.")}</div></div>
            <div className="setting-row"><span className="control-label">Zoom</span><div className="setting-control"><button className="btn btn-small btn-icon" aria-label="Zoom out" onClick={() => setZoom(v => Math.max(.5, +(v - .25).toFixed(2)))} disabled={zoom <= .5} data-testid="button-zoom-out"><Minus size={15}/></button><span className="zoom-level">{Math.round(zoom * 100)}%</span><button className="btn btn-small btn-icon" aria-label="Zoom in" onClick={() => setZoom(v => Math.min(2.5, +(v + .25).toFixed(2)))} disabled={zoom >= 2.5} data-testid="button-zoom-in"><Plus size={15}/></button>{info('zoom', 'Zoom', 'Zoom in to place clips very precisely; zoom out to see the whole song.')}</div></div>
            <div className="setting-row"><span className="control-label">Snap to beat</span><div className="setting-control"><button className={`switch-btn ${snap ? 'active' : ''}`} onClick={() => setSnap(v => !v)} aria-pressed={snap} data-testid="button-toggle-snap">Snap to beat: {snap ? 'On' : 'Off'}</button>{info('snap', 'Snap to beat', 'When on, clips jump to the nearest beat line when you let go, so they line up perfectly. When off, they stay exactly where you drop them.')}</div></div>
            <div className="setting-row"><span className="control-label">Metronome</span><div className="setting-control"><button className={`switch-btn ${metronome ? 'active' : ''}`} onClick={() => setMetronome(value => !value)} aria-pressed={metronome} data-testid="button-toggle-metronome">Metronome: {metronome ? 'On' : 'Off'}</button>{info('metronome', 'Metronome', "Plays a steady tick-tock on every beat while you record or play, like a musical clock. You hear it, but it isn't saved in your song.")}</div></div>
            <div className="setting-row"><span className="control-label">Count-in</span><div className="setting-control"><button className={`switch-btn ${countIn ? 'active' : ''}`} onClick={() => setCountIn(value => !value)} aria-pressed={countIn} data-testid="button-toggle-count-in">Count-in: {countIn ? 'On' : 'Off'}</button>{info('count-in', 'Count-in', 'Before recording starts, you hear four clicks (1, 2, 3, 4) so you know exactly when to start singing or playing.')}</div></div>
            <div className="setting-row setting-row-wide"><span className="control-label">Other tracks</span><div className="setting-control"><button className={`switch-btn ${hearOtherTracks ? 'active' : ''}`} onClick={() => setHearOtherTracks(value => !value)} aria-pressed={hearOtherTracks} disabled={!!busy || mode === 'instrument-recording' || mode === 'voice-recording'} data-testid="button-toggle-record-accompaniment">Hear other tracks while recording: {hearOtherTracks ? 'On' : 'Off'}</button>{info('record-accompaniment', 'Hear other tracks while recording', "Off: only the track you're recording can be heard, so you record each part on its own. On: the rest of your song plays while you record, so you can play or sing along in time. Use headphones when this is on, so the other tracks don't get picked up by the microphone.")}</div></div>
          </div>}
        </div>
      </div>
    </div>
    <main className="work">
      <div className="workspace-head"><div className="workspace-title">Timeline <span className="workspace-subtitle">Drag clips to place them anywhere</span></div><div className="head-right">
        <div className="add-wrap"><button className="btn btn-primary" onClick={() => setAddOpen(v => !v)} aria-expanded={addOpen} data-testid="button-add-track"><Plus size={17}/> Add Track <ChevronDown size={14}/></button>{info('add-track', 'Add Track', 'Adds a new layer to your song: an instrument, your voice, or a recording from your phone.')}
          {addOpen && <div className="add-menu" role="menu">
             <button className="menu-item" onClick={() => { setAddOpen(false); setInstrumentPicker(true); }} data-testid="button-add-instrument"><span className="menu-icon piano"><Keyboard size={18}/></span><span className="menu-copy"><strong>Instrument</strong><small>Choose your sound</small></span></button>
            <button className="menu-item" onClick={() => addTrack('audio')} data-testid="button-add-voice"><span className="menu-icon voice"><Mic2 size={18}/></span><span className="menu-copy"><strong>Voice / Recording</strong><small>Use your microphone</small></span></button>
            <button className="menu-item" onClick={() => { setAddOpen(false); fileRef.current?.click(); }} data-testid="button-import-recording"><span className="menu-icon import"><Upload size={18}/></span><span className="menu-copy"><strong>Import Recording</strong><small>Audio or video from your device</small></span></button>
          </div>}</div>
      </div></div>
      <input ref={fileRef} type="file" accept="audio/*,video/*" style={{ display: 'none' }} aria-label="Choose a recording" data-testid="input-import-file" onChange={e => { const f = e.target.files?.[0]; if (f) void doImport(f); }}/>
      <div className="timeline-shell">
        <div className="track-headers"><div className="ruler-corner">Tracks · {song.tracks.length}</div><div className="track-header-scroll" ref={headerScrollRef}>
          {song.tracks.map((track, index) => <div key={track.id} className={`track-header ${selectedTrack === track.id ? 'selected' : ''} ${clipDrop?.trackId === track.id ? (clipDrop.reason ? 'drop-invalid' : 'drop-target') : ''}`} style={shadeVars(shadeAt(track, index))} onClick={() => chooseTrack(track)} data-testid={`row-track-${track.id}`}>
              <div className="track-title-line">
                <span className={`track-type-icon ${track.type}`}>{track.type === 'piano' ? <Keyboard size={15}/> : <Mic2 size={15}/>}</span>
                <input className="track-name" value={track.name} title={track.name} aria-label={`Name of ${track.name} track`} data-testid={`input-track-name-${track.id}`} onFocus={() => chooseTrack(track)} onClick={e => { e.stopPropagation(); chooseTrack(track); }} onChange={e => changeSong(s => ({ ...s, tracks: s.tracks.map(t => t.id === track.id ? { ...t, name: e.target.value } : t) }))}/>
                <TrackHeaderHelp trackId={track.id} trackName={track.name}/>
              </div>
              <div className="track-volume">
                <Volume2 size={14}/>
                <div className="track-volume-control">
                  <input type="range" min="0" max="2" step=".01" value={track.volume} aria-label={`${track.name} volume`} data-testid={`input-volume-${track.id}`} onClick={e => e.stopPropagation()} onChange={e => updateTrackSound(track.id, t => ({ ...t, volume: Number(e.target.value) }), false)}/>
                </div>
                <span>{Math.round(track.volume * 100)}%</span>
              </div>
              <div className="track-tools">
                  <button type="button" className="shade-trigger" style={shadeVars(shadeAt(track, index))} aria-label={`Choose nail polish shade for ${track.name}, current shade ${shadeAt(track, index).name}`} aria-haspopup="dialog" onClick={e => { e.stopPropagation(); setShadeTrack(track.id); }} data-testid={`button-track-shade-${track.id}`}><span className="shade-swatch" aria-hidden="true"/></button>
                  <button type="button" className={`effects-trigger ${(track.effects?.length ?? 0) > 0 ? 'has-effects' : ''}`} aria-label={`Effects for ${track.name}`} title={`Effects for ${track.name}`} onClick={e => { e.stopPropagation(); setEffectsTrack(track.id); setEffectInfo(null); setEffectMore(null); }} data-testid={`button-effects-${track.id}`}><SlidersHorizontal size={14}/><span>Effects</span>{track.effects?.length ? <small>{track.effects.length}</small> : null}</button>
                  <button type="button" className="track-remove" aria-label={`Remove ${track.name} track`} title={`Remove ${track.name} track`} disabled={mode !== 'idle' || !!busy} onClick={e => { e.stopPropagation(); setRemoveTrackId(track.id); setDialog('delete-track'); }} data-testid={`button-remove-track-${track.id}`}><Trash2 size={18}/></button>
              </div>
          </div>)}
        </div></div>
        <div className="timeline-scroll" ref={timelineRef} onScroll={e => { if (headerScrollRef.current) {
          headerScrollRef.current.style.paddingBottom = `${e.currentTarget.offsetHeight - e.currentTarget.clientHeight}px`;
          headerScrollRef.current.scrollTop = e.currentTarget.scrollTop;
        } }}>
          <div className="timeline-content" style={{ width: timelineWidth }}>
            <div className="ruler" ref={rulerRef} {...rulerHandlers} title="Tap the ruler or drag the shark to choose where playback starts" aria-label="Choose playback start on the timeline ruler" data-testid="timeline-ruler">{Array.from({ length: totalBeats + 1 }, (_, i) => {
              const x = i * beatLength(song) * pxPerSecond;
              return i % 4 === 0 ? <div key={i} className="tick" style={{ left: x }}><span>{i / 4 + 1}</span></div> : <div key={i} className="tick beat" style={{ left: x }}/>;
            })}</div>
            {song.tracks.map((track, index) => <div key={track.id} data-track-lane={track.id} className={`lane ${selectedTrack === track.id ? 'selected' : ''} ${clipDrop?.trackId === track.id ? (clipDrop.reason ? 'drop-invalid' : 'drop-target') : ''}`} style={{ backgroundSize: `${beatLength(song) * pxPerSecond * 4}px 100%` }} onClick={() => { setSelectedTrack(track.id); setSelectedClip(null); }}>
               {!track.clips.length && <span className="empty-lane">{track.type === 'piano' ? `Record to add ${instrumentName(track.instrument)} notes` : 'Record or import audio'}</span>}
               {track.clips.map(clip => <div key={clip.id} className={`clip ${clip.type} ${selectedClip === clip.id ? 'chosen' : ''} ${clipDrop && dragRef.current?.clipId === clip.id ? 'drag-source' : ''}`} data-overlap={layouts.get(track.id)?.get(clip.id)?.overlaps.length ? 'true' : undefined} style={{ left: clip.start * pxPerSecond, width: Math.max(18, clip.duration * pxPerSecond), ...shadeVars(shadeAt(track, index)), ...overlapStyle(track, clip) }} onClick={e => { e.stopPropagation(); if (suppressClipClick.current === clip.id) { suppressClipClick.current = null; return; } setSelectedTrack(track.id); setSelectedClip(clip.id); }} onPointerDown={e => clipPointerDown(e, track.id, clip)} onPointerMove={clipPointerMove} onPointerUp={clipPointerUp} onPointerCancel={cancelClipDrag} onLostPointerCapture={cancelClipDrag} data-testid={`clip-${clip.id}`}>
                 <div className="clip-label">{clip.type === 'piano' ? `${instrumentName(track.instrument)} take` : clip.name}</div><div className="clip-sub">{fmt(clip.duration)}</div>
                 <div className="clip-drag-zone" aria-hidden="true"/>
                 {clip.type === 'piano' ? <div className="note-preview">{clip.notes.filter(note => note.start < clipSourceOffset(clip) + clip.duration && note.start + note.duration > clipSourceOffset(clip)).slice(0, 24).map((note, i) => {
                   const start = Math.max(note.start, clipSourceOffset(clip)) - clipSourceOffset(clip);
                   const end = Math.min(note.start + note.duration, clipSourceOffset(clip) + clip.duration) - clipSourceOffset(clip);
                   return <i key={i} style={{ left: `${start / clip.duration * 100}%`, width: `${Math.max(3, (end - start) / clip.duration * 100)}%`, bottom: `${(note.midi % 8) * 1.3}px` }}/>;
                 })}</div> : <div className="wave-preview"/>}
                 <button type="button" className="clip-trim-handle left" aria-label={`Trim left edge of ${clip.type === 'piano' ? instrumentName(track.instrument) + ' take' : clip.name}`} data-testid={`trim-left-${clip.id}`} onClick={e => e.stopPropagation()} onPointerDown={e => trimPointerDown(e, track.id, clip, 'left')} onPointerMove={trimPointerMove} onPointerUp={() => { trimRef.current = null; }} onPointerCancel={() => { trimRef.current = null; }} onLostPointerCapture={() => { trimRef.current = null; }} onKeyDown={e => trimKeyDown(e, track.id, clip, 'left')} disabled={mode !== 'idle'}><span aria-hidden="true"/></button>
                 <button type="button" className="clip-trim-handle right" aria-label={`Trim right edge of ${clip.type === 'piano' ? instrumentName(track.instrument) + ' take' : clip.name}`} data-testid={`trim-right-${clip.id}`} onClick={e => e.stopPropagation()} onPointerDown={e => trimPointerDown(e, track.id, clip, 'right')} onPointerMove={trimPointerMove} onPointerUp={() => { trimRef.current = null; }} onPointerCancel={() => { trimRef.current = null; }} onLostPointerCapture={() => { trimRef.current = null; }} onKeyDown={e => trimKeyDown(e, track.id, clip, 'right')} disabled={mode !== 'idle'}><span aria-hidden="true"/></button>
               </div>)}
               {clipDrop?.trackId === track.id && activeClip && <div className={`clip-drop-preview ${clipDrop.reason ? 'invalid' : ''}`} style={{ left: clipDrop.start * pxPerSecond, width: Math.max(56, activeClip.duration * pxPerSecond) }} data-testid="clip-drop-preview"><strong>{clipDrop.reason ? 'Not compatible' : `Move to ${track.name}`}</strong><small>{clipDrop.start.toFixed(2)}s</small></div>}
            </div>)}
            <div className="playhead" style={{ left: time * pxPerSecond }}><button type="button" className="playhead-seek-handle" {...sharkHandlers} aria-label="Drag shark to choose playback start" disabled={!!busy || mode.includes('recording')} data-testid="playhead-shark" onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              seekPosition(time + (event.key === 'ArrowLeft' ? -1 : 1) * .1);
            }}><PlayheadShark swimming={mode === 'playing'}/></button></div>
            {!song.tracks.length && <div className="zero-state"><ReinRaccoon/><strong>Let's make a song!</strong><div className="empty-steps"><span>1. Tap + Add Track</span><span>2. Tap Record</span><span>3. Tap Play to hear it</span></div></div>}
          </div>
        </div>
      </div>
      <div ref={bottomPanelRef} className={`bottom-panel ${activeTrack?.type === 'piano' && !activeClip ? 'keyboard-open' : !activeTrack && !activeClip ? 'is-empty' : ''}`} data-testid="bottom-panel">
          {activeClip && activeClipTrack ? <><div className="panel-info"><span className="panel-eyebrow">Selected clip · {activeClipTrack.name}</span><strong>{activeClip.type === 'piano' ? `${instrumentName(activeClipTrack.instrument)} take` : activeClip.name}</strong><small>Starts at {activeClip.start.toFixed(2)}s · {activeClip.duration.toFixed(2)}s long</small><small>Drag clip edges to trim · Tap ruler to split</small><div className="clip-edge-links"><button type="button" onClick={() => timelineRef.current?.scrollTo({ left: Math.max(0, activeClip.start * pxPerSecond - 18), behavior: 'smooth' })} data-testid="button-show-clip-start"><ChevronLeft size={14}/> Start edge</button><button type="button" onClick={() => { const timeline = timelineRef.current; timeline?.scrollTo({ left: Math.max(0, (activeClip.start + activeClip.duration) * pxPerSecond - (timeline?.clientWidth ?? 0) + 18), behavior: 'smooth' }); }} data-testid="button-show-clip-end">End edge <ChevronRight size={14}/></button></div></div><div className="clip-tools">
            <span className="nudge-note">Fine placement</span>
            <button className="btn btn-small" onClick={() => moveClip(activeClipTrack.id, activeClip.id, Math.max(0, activeClip.start - .05))} data-testid="button-nudge-left"><ChevronLeft size={16}/> 0.05s</button>
            <button className="btn btn-small" onClick={() => moveClip(activeClipTrack.id, activeClip.id, activeClip.start + .05)} data-testid="button-nudge-right">0.05s <ChevronRight size={16}/></button>
            <button className="btn btn-small" onClick={splitSelectedClip} disabled={mode !== 'idle' || time <= activeClip.start + MIN_CLIP_DURATION || time >= activeClip.start + activeClip.duration - MIN_CLIP_DURATION} title="Tap the ruler inside the selected clip, then Split" data-testid="button-split-clip"><Scissors size={15}/> Split</button>
            <button className="btn btn-small" disabled={mode !== 'idle' || !!busy} onClick={() => { setMoveNotice(null); setDialog('move-clip'); }} data-testid="button-move-to-track">Move to track</button>
            <button className="btn btn-small btn-danger" onClick={() => setDialog('delete-clip')} data-testid="button-delete-clip"><Trash2 size={15}/> Delete clip</button>
          </div></>
            : activeTrack?.type === 'piano' ? <div className="keyboard-panel"><div className="keyboard-head"><strong>{activeTrack.name} · {instrumentName(activeTrack.instrument)}</strong><span>{loadingSounds ? 'Loading sounds…' : 'Hold notes to play · Record to keep a take'}</span>{activeTrack.instrument !== 'drums' && <div className="octave-controls"><button className="btn btn-small btn-icon" aria-label="Octave down" onClick={() => setOctave(v => Math.max(minOctave, v - 1))} disabled={octave <= minOctave} data-testid="button-octave-down"><Minus size={15}/></button><b>C{octave}–F{octave + 1}</b><button className="btn btn-small btn-icon" aria-label="Octave up" onClick={() => setOctave(v => Math.min(maxOctave, v + 1))} disabled={octave >= maxOctave} data-testid="button-octave-up"><Plus size={15}/></button></div>}</div>
                {activeTrack.instrument === 'drums' ? <div className="drum-grid" aria-label="Drum pads">{drumPads.map((pad, i) => { const midi = pad.midi; return <button key={pad.midi} disabled={loadingSounds} className={`drum-pad ${pressed.includes(midi) ? 'active' : ''}`} onPointerDown={e => pressKey(e, midi)} onPointerUp={e => releaseKey(e.pointerId)} onPointerCancel={e => releaseKey(e.pointerId)} onLostPointerCapture={e => releaseKey(e.pointerId)} aria-label={`Play ${pad.name}`} data-testid={`pad-drum-${i}`}><span>{pad.name}</span><small>{DRUM_LETTERS[i]}</small></button>; })}</div> : <><label className="instrument-range">Lower notes<input type="range" min={minOctave} max={maxOctave} step="1" value={octave} onChange={e => setOctave(Number(e.target.value))} aria-label="Keyboard note range" data-testid="input-keyboard-range"/>Higher notes</label><div className="keybed-scroll" ref={keybedRef} onScroll={releaseAll} aria-label="Swipe to see more keys" data-testid="scroll-keybed"><div className="keys" aria-label="Instrument keyboard">{WHITE_OFFSETS.map((offset, i) => { const midi = (octave + 1) * 12 + offset; return <button key={offset} disabled={loadingSounds || midi < activeRange[0] || midi > activeRange[1]} className={`key-white ${pressed.includes(midi) ? 'active' : ''}`} onPointerDown={e => pressKey(e, midi)} onPointerUp={e => releaseKey(e.pointerId)} onPointerCancel={e => releaseKey(e.pointerId)} onLostPointerCapture={e => releaseKey(e.pointerId)} aria-label={`Play ${noteName(midi)}`} data-testid={`key-${midi}`}><span>{noteName(midi)}<small>{WHITE_LETTERS[i]}</small></span></button>; })}
                {BLACK_OFFSETS.map((offset, i) => { const midi = (octave + 1) * 12 + offset; const precedingWhite = WHITE_OFFSETS.filter(n => n < offset).length; return <button key={offset} disabled={loadingSounds || midi < activeRange[0] || midi > activeRange[1]} className={`key-black ${pressed.includes(midi) ? 'active' : ''}`} style={{ left: `${precedingWhite / WHITE_OFFSETS.length * 100}%` }} onPointerDown={e => pressKey(e, midi)} onPointerUp={e => releaseKey(e.pointerId)} onPointerCancel={e => releaseKey(e.pointerId)} onLostPointerCapture={e => releaseKey(e.pointerId)} aria-label={`Play ${noteName(midi)}`} data-testid={`key-${midi}`}><span>{BLACK_LETTERS[i]}</span></button>; })}</div></div></>}
               <div className="playing-hint">Computer keys: middle row for light keys, upper row for dark keys · Z / X changes range <span className="midi-status" data-testid="status-midi">· {midiStatus}</span></div></div>
          : activeTrack ? <div className="panel-info"><span className="panel-eyebrow">Voice track selected</span><strong>{activeTrack.name}</strong><small>Tap Record and speak or sing. Use headphones to avoid echoes.</small></div>
           : <div className="panel-empty"><CircleHelp size={15} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 7 }}/>Tap a track, then tap Record.</div>}
      </div>
    </main>
    {createPortal(<div ref={dockRef} className={`record-dock ${mode.includes('recording') ? 'is-recording' : ''} ${dockMinimized ? 'minimized' : ''}`} style={dockPosition ? { left: dockPosition.x, top: dockPosition.y, right: 'auto' } : { bottom: dockBottom }} role="group" aria-label="Playback and recording controls" data-testid="record-dock">
      {dockMinimized ? <button type="button" className="dock-expand" aria-label="Expand playback and recording controls" title="Tap to show Play and Record; drag to move" onPointerDown={dockGripDown} onPointerMove={dockGripMove} onPointerUp={dockPointerUp} onPointerCancel={() => { dockDragRef.current = null; }} onLostPointerCapture={() => { dockDragRef.current = null; }} onClick={event => { if (event.detail === 0) toggleDock(); }} data-testid="button-expand-dock"><Play size={20} fill="currentColor"/><span className="record-dot"/></button> : <>
      <div className="record-dock-header">
        <button type="button" className="dock-grip" aria-label="Drag to move playback and recording controls" title="Drag to move" onPointerDown={dockGripDown} onPointerMove={dockGripMove} onPointerUp={dockPointerUp} onPointerCancel={() => { dockDragRef.current = null; }} onLostPointerCapture={() => { dockDragRef.current = null; }} data-testid="dock-grip"><GripHorizontal size={18}/></button>
        {mode.includes('recording') ? <div className="record-dock-banner" role="status">Recording into: {song.tracks.find(track => track.id === recordingTrackRef.current)?.name ?? activeTrack?.name}</div> : <div className="record-dock-track">{activeTrack ? `Selected: ${activeTrack.name}` : 'Select a track to record'}</div>}
        <button type="button" className="dock-minimize" aria-label="Minimize playback and recording controls" title="Minimize" onClick={toggleDock} data-testid="button-minimize-dock"><Minus size={17}/></button>
      </div>
      <div className="record-dock-actions">
        <div className="transport-help-pair">
          <button className="btn btn-primary play" onClick={() => void play()} disabled={!!busy || mode === 'instrument-recording' || mode === 'voice-recording'} data-testid="button-play-stop">{mode === 'playing' ? <><Square size={19} fill="currentColor"/> Stop</> : <><Play size={20} fill="currentColor"/> Play</>}</button>
          {info('play', 'Play', 'Tap the ruler or drag the shark to choose where playback starts. Stop brings you back to that spot. On a laptop, press Space to Play or Stop.')}
        </div>
        <button type="button" className="btn back-to-start" onClick={() => seekPosition(0)} disabled={!!busy || mode.includes('recording')} title="Back to start (Home)" data-testid="button-back-to-start">⏮ Back to start</button>
        <div className="transport-help-pair">
          <button className={`btn record-btn ${mode.includes('recording') ? 'is-recording' : ''}`} onClick={() => void record()} disabled={!!busy} aria-label={mode.includes('recording') ? `Stop recording ${song.tracks.find(track => track.id === recordingTrackRef.current)?.name ?? ''}` : `Record on ${activeTrack?.name ?? 'a selected track'}`} data-testid="button-record">{mode.includes('recording') ? <><Square size={19} fill="currentColor"/><span>Stop</span><span className="recording-pulse"/><span className="record-elapsed" aria-live="off">{fmt(Math.max(0, time - recordingOffset.current))}</span></> : <><span className="record-dot"/> Record</>}</button>
          {info('record', 'Record', 'Records your voice or instrument onto the selected track. Other tracks stay silent unless you turn on Hear other tracks while recording. On a laptop, press Enter to Record or Stop.')}
        </div>
      </div></>}
    </div>, document.body)}
    <footer className="status-bar"><span className={error ? 'status-error' : ''} data-testid="status-message">{error || (loadingSounds || busy === 'loading sounds...' ? 'loading sounds...' : status)}</span><span data-testid="status-account">{syncLine(sync)}</span></footer>
    {moveNotice && dialog !== 'move-clip' && <div className="clip-move-notice" role="status" data-testid="clip-move-notice">{moveNotice}</div>}
    {undoRemoved && <div className="undo-toast" role="status" data-testid="toast-track-removed">Track removed <span aria-hidden="true">·</span> <button type="button" onClick={undoRemoveTrack} data-testid="button-undo-remove-track">Undo</button></div>}
    {syncNotice && <div className="sync-notice" role="status" data-testid="notice-sync"><span>{syncNotice}</span><button type="button" onClick={() => setSyncNotice('')} data-testid="button-close-sync-notice">Got it</button></div>}
    {busy && <div className="busy" role="status" data-testid="status-busy">{busy}</div>}
    {instrumentPicker && <div className="overlay" onClick={() => setInstrumentPicker(false)}><div className="dialog instrument-picker" role="dialog" aria-modal="true" aria-label="Choose an instrument" onClick={e => e.stopPropagation()}><div className="dialog-head"><div><h2>Pick your sound</h2><p>Which instrument will play this track?</p></div><button className="dialog-close" aria-label="Close instrument picker" onClick={() => setInstrumentPicker(false)} data-testid="button-close-instrument-picker"><X size={17}/></button></div><div className="instrument-grid">{instruments.map(item => <button key={item.id} className="instrument-choice" onClick={() => addTrack('piano', item.id)} data-testid={`button-instrument-${item.id}`}><item.icon size={24} strokeWidth={1.8}/><span>{item.name}</span></button>)}</div></div></div>}
    {tip && <div className="overlay" onClick={() => setTip(false)}><div className="dialog" onClick={e => e.stopPropagation()}><div className="dialog-head"><div><h2>A quick recording tip</h2><p>Your microphone is ready.</p></div><button className="dialog-close" aria-label="Close tip" onClick={() => setTip(false)} data-testid="button-close-tip"><X size={17}/></button></div><div className="tip tip-with-raccoon"><ReinRaccoon/><span>For the cleanest recording, use wired or USB-C headphones.</span></div><div className="dialog-actions"><button className="btn btn-primary" onClick={() => setTip(false)} data-testid="button-dismiss-tip">Got it</button></div></div></div>}
    {shadeTrack && song.tracks.some(t => t.id === shadeTrack) && <div className="overlay" onClick={() => setShadeTrack(null)}><div className="dialog shade-dialog" role="dialog" aria-modal="true" aria-label="Choose track nail polish shade" onClick={e => e.stopPropagation()}><div className="dialog-head"><div><h2>Pick a polish shade</h2><p>{song.tracks.find(t => t.id === shadeTrack)?.name}</p></div><button className="dialog-close" aria-label="Close shade picker" onClick={() => setShadeTrack(null)} data-testid="button-close-shades"><X size={17}/></button></div><div role="radiogroup" aria-label="Nail polish shades">{SHADES.map(shade => <button key={shade.name} type="button" className="shade-option" role="radio" aria-checked={shadeAt(song.tracks.find(t => t.id === shadeTrack)!, song.tracks.findIndex(t => t.id === shadeTrack)).name === shade.name} style={shadeVars(shade)} onClick={() => { changeSong(s => ({ ...s, tracks: s.tracks.map(t => t.id === shadeTrack ? { ...t, shade: shade.name } : t) })); setShadeTrack(null); }} data-testid={`button-shade-${shade.name.toLowerCase().replace(/\s+/g, '-')}`}><span className="shade-dot"/>{shade.name}<span className="shade-check">{shadeAt(song.tracks.find(t => t.id === shadeTrack)!, song.tracks.findIndex(t => t.id === shadeTrack)).name === shade.name ? 'Selected' : ''}</span></button>)}</div></div></div>}
    {effectsPanelTrack && <div className="overlay" onClick={() => setEffectsTrack(null)}><div className="dialog effects-dialog" role="dialog" aria-modal="true" aria-label={`Effects for ${effectsPanelTrack.name}`} data-testid="panel-effects" onClick={e => e.stopPropagation()}>
       <div className="dialog-head"><div><h2><SlidersHorizontal size={19}/> Track effects</h2><p data-testid="text-effects-track">{effectsPanelTrack.name} · Sounds change as you move the controls.</p></div><button className="dialog-close" aria-label="Close effects" onClick={() => { setEffectsTrack(null); setEffectInfo(null); }} data-testid="button-close-effects"><X size={17}/></button></div>
      <div className="effects-scroll">
        <p className="effects-intro">Build your sound one effect at a time. They play in the order shown here. Turn one off to hear the difference without losing your settings.</p>
        {(effectsPanelTrack.effects ?? []).length === 0 && <div className="effects-empty" data-testid="empty-effects">Nothing on this track yet. Choose an effect below to try your first sound.</div>}
        <div className="effects-stack">{(effectsPanelTrack.effects ?? []).map((effect, index) => {
          const definition = EFFECT_DEFINITIONS[effect.type];
          if (!definition) return null;
          const setting = definition.setting;
          return <article key={effect.id} className={`effect-card ${effect.enabled ? '' : 'is-off'}`} data-testid={`card-effect-${effect.id}`}>
             <div className="effect-card-top"><span className="effect-order" aria-label={`Effect ${index + 1}`}>{index + 1}</span><div className="effect-card-title"><strong>{definition.name}</strong><p>{definition.description}</p></div><button type="button" className="effect-info-button" aria-label={`About ${definition.name}`} aria-haspopup="dialog" onClick={() => setEffectInfo(effect.id)} data-testid={`button-effect-info-${effect.id}`}><Info size={17}/></button><button type="button" className="effect-switch" aria-label={`${effect.enabled ? 'Turn off' : 'Turn on'} ${definition.name}`} aria-pressed={effect.enabled} onClick={() => updateEffect(effectsPanelTrack.id, effect.id, item => ({ ...item, enabled: !item.enabled }))} data-testid={`button-effect-toggle-${effect.id}`}>{effect.enabled ? 'On' : 'Off'}</button></div>
             <label className="effect-control"><span className="effect-control-head"><span>Amount</span><output>{Math.round(effect.amount * 100)}%</output></span><input type="range" min="0" max="1" step=".01" value={effect.amount} aria-label={`${definition.name} amount`} onChange={e => updateEffect(effectsPanelTrack.id, effect.id, item => ({ ...item, amount: Number(e.target.value) }), false)} data-testid={`input-effect-amount-${effect.id}`}/><small>A little on the left, a lot on the right.</small></label>
             <div className="effect-presets"><span>Quick start</span>{EFFECT_PRESETS.map(preset => <button type="button" key={preset.name} className={`effect-preset ${effect.amount === preset.value ? 'is-selected' : ''}`} onClick={() => updateEffect(effectsPanelTrack.id, effect.id, item => ({ ...item, amount: preset.value, enabled: true }))} data-testid={`button-effect-preset-${preset.name.toLowerCase()}-${effect.id}`}>{preset.name}</button>)}</div>
             {effect.type === 'equalizer' && <div className="effect-eq" data-testid={`settings-effect-${effect.id}`}><strong className="effect-eq-heading">Shape the sound</strong>{(['bass', 'middle', 'treble'] as const).map(band => <label key={band} className="effect-control"><span className="effect-control-head"><span>{band === 'bass' ? 'Bass' : band === 'middle' ? 'Middle' : 'Treble'}</span><output>{(effect.settings?.[band] ?? 0) > 0 ? '+' : ''}{effect.settings?.[band] ?? 0} dB</output></span><input type="range" min="-12" max="12" step="1" value={effect.settings?.[band] ?? 0} aria-label={`${definition.name} ${band}`} onChange={e => updateEffect(effectsPanelTrack.id, effect.id, item => ({ ...item, settings: { ...item.settings, [band]: Number(e.target.value) } }), false)} data-testid={`input-effect-${band}-${effect.id}`}/></label>)}</div>}
             <div className="effect-card-footer">{setting && <button type="button" className="effect-more" aria-expanded={effectMore === effect.id} onClick={() => setEffectMore(value => value === effect.id ? null : effect.id)} data-testid={`button-effect-more-${effect.id}`}>More settings <ChevronDown size={14}/></button>}<button type="button" className="effect-remove" onClick={() => removeEffect(effectsPanelTrack.id, effect.id)} data-testid={`button-effect-remove-${effect.id}`}><Trash2 size={13}/> Remove</button></div>
             {effectMore === effect.id && setting && <div className="effect-advanced" data-testid={`settings-effect-${effect.id}`}><label className="effect-control"><span className="effect-control-head"><span>{EFFECT_SETTING_LABELS[setting].label}</span><output>{Math.round((effect.settings?.[setting] ?? .5) * 100)}%</output></span><input type="range" min="0" max="1" step=".01" value={effect.settings?.[setting] ?? .5} aria-label={`${definition.name} ${setting}`} onChange={e => updateEffect(effectsPanelTrack.id, effect.id, item => ({ ...item, settings: { ...item.settings, [setting]: Number(e.target.value) } }), false)} data-testid={`input-effect-${setting}-${effect.id}`}/><small>{EFFECT_SETTING_LABELS[setting].low} on the left · {EFFECT_SETTING_LABELS[setting].high} on the right</small></label></div>}
          </article>;
        })}</div>
         <div className="effect-add" data-testid="picker-effects"><h3 className="effect-add-title"><Plus size={16}/> Add an effect</h3>{EFFECT_GROUPS.map(group => <section className="effect-group" key={group.name}><h3>{group.name}</h3><div className="effect-choices">{group.effects.map(type => { const definition = EFFECT_DEFINITIONS[type]; const added = effectsPanelTrack.effects?.some(effect => effect.type === type) ?? false; return <button type="button" key={type} className="effect-choice" disabled={added} onClick={() => addEffect(effectsPanelTrack.id, type)} data-testid={`button-add-effect-${type}`}><span><strong>{definition.name}</strong><small>{added ? 'Already on this track' : definition.description}</small></span>{added ? <span aria-hidden="true">✓</span> : <Plus size={16} aria-hidden="true"/>}</button>; })}</div></section>)}</div>
      </div>
    </div></div>}
    {infoEffect && <div className="overlay effect-info-overlay" onClick={() => setEffectInfo(null)}><div className="dialog effect-info-dialog" role="dialog" aria-modal="true" aria-label={`About ${EFFECT_DEFINITIONS[infoEffect.type].name}`} data-testid={`info-effect-${infoEffect.id}`} onClick={e => e.stopPropagation()}><div className="dialog-head"><div><h2>{EFFECT_DEFINITIONS[infoEffect.type].name}</h2><p>What this effect does</p></div><button className="dialog-close" aria-label="Close effect explanation" onClick={() => setEffectInfo(null)} data-testid="button-close-effect-info"><X size={17}/></button></div><p>{EFFECT_DEFINITIONS[infoEffect.type].explanation}</p><strong>What it sounds like</strong><p>{EFFECT_DEFINITIONS[infoEffect.type].soundsLike}</p><strong>When to try it</strong><p>{EFFECT_DEFINITIONS[infoEffect.type].whenToUse}</p><button className="btn btn-primary" onClick={() => setEffectInfo(null)}>Got it</button></div></div>}
    {dialog && <div className="overlay" onClick={() => setDialog(null)}><div className={`dialog ${dialog === 'songs' ? 'wide' : ''}`} role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
      <div className="dialog-head"><div><h2>{dialog === 'move-clip' ? 'Move to track' : dialog === 'songs' ? 'My songs' : dialog === 'settings' ? 'Settings' : dialog === 'delete-song' ? 'Delete this song?' : dialog === 'delete-track' ? 'Remove this track?' : dialog === 'older-songs' ? 'Songs already on this device' : 'Delete this clip?'}</h2><p>{dialog === 'move-clip' ? 'Choose a track. Timing and trims stay the same.' : dialog === 'songs' ? (sync.state === 'off' ? 'Music saved on this device.' : syncLine(sync)) : dialog === 'older-songs' ? 'They were made before songs followed your sign-in.' : dialog === 'settings' ? 'Fine-tune your recording setup.' : dialog === 'delete-track' ? 'You can undo this right after removing it.' : 'This cannot be undone.'}</p></div><button className="dialog-close" aria-label="Close dialog" onClick={() => setDialog(null)} data-testid="button-close-dialog"><X size={17}/></button></div>
      {dialog === 'move-clip' && activeClip && activeClipTrack && <>
        {moveNotice && <p className="move-track-reason" role="status" data-testid="clip-move-notice">{moveNotice}</p>}
        <div className="move-track-list">{song.tracks.map(track => <button type="button" key={track.id} className="move-track-option" disabled={track.id === activeClipTrack.id} data-testid={`move-to-track-${track.id}`} onClick={() => {
          if (commitClipMove(activeClipTrack.id, activeClip.id, track.id)) setDialog(null);
        }}><strong>{track.name}</strong><small>{track.id === activeClipTrack.id ? 'Current track' : track.type === 'audio' ? 'Voice / imported audio' : instrumentName(track.instrument)}{moveRestriction(activeClip, track) ? ' · Not compatible' : ''}</small></button>)}</div>
      </>}
      {dialog === 'older-songs' && <><p className="older-ask">Are these yours? Add them, and they'll open on any device where you sign in.</p><ul className="older-list">{older.map(item => <li key={item.id}>{item.name || 'Untitled song'}</li>)}</ul><div className="dialog-actions"><button className="btn" onClick={() => void answerOlderSongs(false)} data-testid="button-older-leave">Leave them out</button><button className="btn btn-primary" onClick={() => void answerOlderSongs(true)} data-testid="button-older-add">Add them to mine</button></div></>}
      {dialog === 'songs' && <>{sync.state !== 'off' && <div className="tip sync-tip" data-testid="text-sync-help"><span>{syncHelp(sync)}</span>{sync.state === 'sign-in' && <button className="btn btn-small" onClick={() => window.location.reload()} data-testid="button-sign-in-again">Sign in again</button>}</div>}<div className="song-list">{songs.map(item => <div className={`song-row ${item.id === song.id ? 'current' : ''}`} key={item.id}><button className="song-open" onClick={() => void selectSong(item)} data-testid={`button-open-song-${item.id}`}><strong>{item.name || 'Untitled song'} {item.id === song.id ? '· Open' : ''}</strong><small>{item.tracks.length} {item.tracks.length === 1 ? 'track' : 'tracks'} · Updated {new Date(item.updatedAt).toLocaleDateString()}</small></button>{item.id === song.id && <button className="btn btn-small btn-danger" aria-label="Delete current song" onClick={() => setDialog('delete-song')} data-testid="button-delete-song"><Trash2 size={15}/></button>}</div>)}</div><div className="dialog-actions"><button className="btn btn-primary" onClick={() => void newSong()} data-testid="button-new-song"><Plus size={16}/> New song</button></div></>}
       {dialog === 'settings' && <><label className="field">Voice recording delay (milliseconds)<input type="number" min="-1000" max="1000" step="10" value={voiceDelay} onChange={e => { const n = Math.max(-1000, Math.min(1000, Number(e.target.value) || 0)); setVoiceDelay(n); localStorage.setItem('rein-voice-delay', String(n)); }} data-testid="input-voice-delay"/><span className="field-hint">Adjust if your voice sounds a little early or late beside your music. Start at 0 ms.</span></label>{sync.state !== 'off' && <div className="field older-tools"><span>Songs from before</span>
        {older.length > 0 && <button className="btn btn-small" onClick={() => setDialog('older-songs')} data-testid="button-older-songs">{older.length} {older.length === 1 ? 'song' : 'songs'} left out on this device</button>}
        <button className="btn btn-small" onClick={() => void bringSongs()} data-testid="button-bring-songs">Bring songs from the old address</button>
        <span className="field-hint" role="status" data-testid="text-bringing">{bringing || "For songs made in this browser at reins-studio.lisa-265.workers.dev. It opens that page for a moment, and nothing there changes."}</span></div>}
        <a className="field-hint" href={`${import.meta.env.BASE_URL}samples/ATTRIBUTION.txt`} target="_blank" rel="noopener noreferrer">Instrument sound credits and licenses</a><div className="dialog-actions"><button className="btn btn-primary" onClick={() => setDialog(null)} data-testid="button-done-settings">Done</button></div></>}
      {dialog === 'delete-song' && <><div className="tip">“{song.name}” and all its tracks will be removed from your song list{sync.state === 'off' ? '' : ' on every device'}.</div><div className="dialog-actions"><button className="btn" onClick={() => setDialog('songs')} data-testid="button-cancel-delete-song">Cancel</button><button className="btn btn-danger" onClick={() => void removeSong()} data-testid="button-confirm-delete-song">Delete song</button></div></>}
      {dialog === 'delete-track' && <><div className="tip">“{trackToRemove?.name}” and all its clips will be removed.</div><div className="dialog-actions"><button className="btn" onClick={() => { setRemoveTrackId(null); setDialog(null); }} data-testid="button-cancel-delete-track">Cancel</button><button className="btn btn-danger" disabled={!trackToRemove} onClick={confirmRemoveTrack} data-testid="button-confirm-delete-track">Remove</button></div></>}
      {dialog === 'delete-clip' && <><div className="tip">Remove this take from the timeline?</div><div className="dialog-actions"><button className="btn" onClick={() => setDialog(null)} data-testid="button-cancel-delete-clip">Cancel</button><button className="btn btn-danger" onClick={() => { changeSong(s => ({ ...s, tracks: s.tracks.map(t => ({ ...t, clips: t.clips.filter(c => c.id !== selectedClip) })) })); setSelectedClip(null); setDialog(null); }} data-testid="button-confirm-delete-clip">Delete clip</button></div></>}
    </div></div>}
    {tooltip}
  </div>;
}

export default App;