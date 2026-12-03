import { useId, type ReactNode } from 'react';
import type { useFeedbackDictation } from './useFeedbackDictation';
import './feedbackVoiceInput.css';

export function FeedbackVoiceInput({ voice, disabled, children, counter }: {
  readonly voice: ReturnType<typeof useFeedbackDictation>;
  readonly disabled: boolean;
  readonly children: ReactNode;
  readonly counter?: ReactNode;
}) {
  const hintId = useId();
  const activeLabel = {
    idle: '', starting: 'Allow mic access', listening: 'Listening…', finishing: 'Transcribing…'
  }[voice.phase];
  const listening = voice.phase === 'listening';

  return (
    <>
      <div className="feedback-editor" data-phase={voice.phase}>
        {children}
        <div className="feedback-editor__toolbar">
          {!voice.supported ? (
            <span className="feedback-editor__meta">Voice input unavailable</span>
          ) : (
            <>
              <span className="feedback-editor__live" role="status">
                {voice.active && <><span className="feedback-editor__signal" aria-hidden="true" />{activeLabel}</>}
              </span>
              {listening && (
                <button type="button" className="feedback-editor__action feedback-editor__discard"
                  aria-label="Discard dictation" onClick={voice.cancel}>Discard</button>
              )}
              <button type="button"
                className={`feedback-editor__action ${listening ? 'feedback-editor__stop' : voice.active ? 'feedback-editor__discard' : 'feedback-editor__dictate'}`}
                aria-describedby={!voice.active ? hintId : undefined}
                aria-label={listening ? 'Stop voice input' : voice.active ? 'Discard dictation' : undefined}
                disabled={disabled} onClick={listening ? voice.stop : voice.active ? voice.cancel : voice.start}>
                {listening ? <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /></svg> : !voice.active && (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
                    <rect x="9" y="3" width="6" height="12" rx="3" />
                    <path d="M6 11v1a6 6 0 0 0 12 0v-1m-6 7v3m-3 0h6" />
                  </svg>
                )}
                {listening ? 'Stop' : voice.active ? 'Discard' : 'Dictate'}
              </button>
              {!voice.active && <span id={hintId} className="feedback-editor__meta" title="English dictation. ClassLens does not store recordings.">
                Audio may be processed online
              </span>}
            </>
          )}
          {counter}
        </div>
      </div>
      <p className="feedback-editor__notice" role="status">{!voice.active && voice.message}</p>
      {voice.error && <p className="feedback-editor__notice feedback-editor__notice--error" role="alert">{voice.error}</p>}
    </>
  );
}
