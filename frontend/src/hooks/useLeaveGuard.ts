import { useEffect, useRef, useState, type MutableRefObject } from 'react';

/** Returns true when it has asked the user to confirm, so the caller must not leave yet. */
export type ExitGuard = MutableRefObject<(() => boolean) | null>;
export interface LeavePrompt { readonly onStay: () => void; readonly onLeave: () => void }

/** Asks before typed details are lost: our own exit button, browser Back (through `guard`), and refresh or tab close. */
export function useLeaveGuard(unsaved: boolean, onLeave?: () => void, guard?: ExitGuard) {
  const [asking, setAsking] = useState(false);
  const released = useRef(false);

  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      if (released.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  useEffect(() => {
    if (!guard) return undefined;
    guard.current = () => {
      if (!unsaved || released.current) return false;
      setAsking(true);
      return true;
    };
    return () => { guard.current = null; };
  }, [guard, unsaved]);

  /** Stops asking, once the details are submitted or the user has chosen to leave. */
  function release() { released.current = true; }
  const prompt: LeavePrompt | null = asking ? {
    onStay: () => setAsking(false),
    onLeave: () => { release(); setAsking(false); onLeave?.(); },
  } : null;
  return { prompt, release, requestLeave: onLeave && (() => { if (unsaved) setAsking(true); else onLeave(); }) };
}
