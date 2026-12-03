import { useId, type ReactNode } from 'react';
import type { useFeedbackDictation } from './useFeedbackDictation';
import './feedbackVoiceInput.css';

type Voice = ReturnType<typeof useFeedbackDictation>;

const STOP_ICON = <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>;
const MIC_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="12" rx="3" />
    <path d="M6 11v1a6 6 0 0 0 12 0v-1m-6 7v3m-3 0h6" />
  </svg>
);

/** The main button stops while listening, discards while transcribing, and starts dictation otherwise. */
function dictationButton(voice: Voice) {
  if (voice.phase === 'listening') {
    return { modifier: 'feedback-editor__stop', ariaLabel: 'Stop voice input', text: 'Stop', onClick: voice.stop, icon: STOP_ICON };
  }
  if (voice.active) {
    return { modifier: 'feedback-editor__discard', ariaLabel: 'Discard dictation', text: 'Discard', onClick: voice.cancel, icon: null };
  }
  return { modifier: 'feedback-editor__dictate', ariaLabel: undefined, text: 'Dictate', onClick: voice.start, icon: MIC_ICON };
}

const ACTIVE_LABEL = { idle: '', starting: 'Allow mic access', listening: 'Listening…', finishing: 'Transcribing…' };

function VoiceControls({ voice, disabled }: Readonly<{ voice: Voice; disabled: boolean }>) {
  const hintId = useId();
  const button = dictationButton(voice);
  return (
    <>
      <span className="feedback-editor__live" role="status">
        {voice.active && <><span className="feedback-editor__signal" aria-hidden="true" />{ACTIVE_LABEL[voice.phase]}</>}
      </span>
      {voice.phase === 'listening' && (
        <button type="button" className="feedback-editor__action feedback-editor__discard"
          aria-label="Discard dictation" onClick={voice.cancel}>Discard</button>
      )}
      <button type="button" className={`feedback-editor__action ${button.modifier}`}
        aria-describedby={voice.active ? undefined : hintId} aria-label={button.ariaLabel}
        disabled={disabled} onClick={button.onClick}>
        {button.icon}
        {button.text}
      </button>
      {!voice.active && <span id={hintId} className="feedback-editor__meta" title="English dictation. ClassLens does not store recordings.">
        Audio may be processed online
      </span>}
    </>
  );
}

export function FeedbackVoiceInput({ voice, disabled, children, counter }: {
  readonly voice: Voice;
  readonly disabled: boolean;
  readonly children: ReactNode;
  readonly counter?: ReactNode;
}) {
  return (
    <>
      <div className="feedback-editor" data-phase={voice.phase}>
        {children}
        <div className="feedback-editor__toolbar">
          {voice.supported
            ? <VoiceControls voice={voice} disabled={disabled} />
            : <span className="feedback-editor__meta">Voice input unavailable</span>}
          {counter}
        </div>
      </div>
      <p className="feedback-editor__notice" role="status">{!voice.active && voice.message}</p>
      {voice.error && <p className="feedback-editor__notice feedback-editor__notice--error" role="alert">{voice.error}</p>}
    </>
  );
}
