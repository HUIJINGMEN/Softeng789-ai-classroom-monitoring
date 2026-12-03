import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { appendTranscript, browserRecognition, createDictationSession } from './browserDictation';

type FeedbackDictationState = 'idle' | 'starting' | 'listening' | 'finishing';

export function useFeedbackDictation(setDraft: Dispatch<SetStateAction<string>>, enabled = true, language = 'en-NZ') {
  const [phase, setPhase] = useState<FeedbackDictationState>('idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const session = useRef<ReturnType<typeof createDictationSession> | null>(null);
  const Recognition = typeof window === 'undefined' || !window.isSecureContext
    ? undefined : browserRecognition(window as Window & Parameters<typeof browserRecognition>[0]);

  useEffect(() => {
    if (!enabled) return;
    const cancelInBackground = () => {
      if (document.visibilityState !== 'hidden' || !session.current) return;
      session.current.cancel();
      session.current = null;
      setPhase('idle');
      setMessage('Voice input cancelled when you left this page.');
    };
    document.addEventListener('visibilitychange', cancelInBackground);
    return () => {
      document.removeEventListener('visibilitychange', cancelInBackground);
      session.current?.cancel();
      session.current = null;
    };
  }, [enabled]);

  function start() {
    if (!enabled || !Recognition || session.current || document.visibilityState === 'hidden') return;
    setMessage('');
    setError('');
    try {
      session.current = createDictationSession(new Recognition(), language, {
        onPhase: setPhase,
        onFinish: (outcome) => {
          session.current = null;
          setPhase('idle');
          if ('error' in outcome) setError(outcome.error);
          else {
            setDraft((current) => appendTranscript(current, outcome.transcript));
            setMessage('Text added. Check it before submitting.');
          }
        }
      });
      session.current.start();
    } catch {
      session.current?.cancel();
      session.current = null;
      setPhase('idle');
      setError('Voice input could not start. You can keep typing.');
    }
  }

  function cancel() {
    session.current?.cancel();
    session.current = null;
    setPhase('idle');
    setMessage('Voice input cancelled.');
  }

  return { supported: Boolean(Recognition), phase, active: phase !== 'idle', message, error, language,
    start, stop: () => session.current?.stop(), cancel };
}
