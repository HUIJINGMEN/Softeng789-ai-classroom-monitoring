/** Minimal Web Speech API boundary, including browsers that expose the prefixed constructor. */
export interface DictationRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }>;
  }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => DictationRecognition;
type SpeechHost = { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
type Phase = 'starting' | 'listening' | 'finishing';
type Outcome = { transcript: string } | { error: string };

export function browserRecognition(host: SpeechHost & object): RecognitionConstructor | undefined {
  return host.SpeechRecognition ?? host.webkitSpeechRecognition;
}

export function appendTranscript(draft: string, transcript: string): string {
  const addition = transcript.trim();
  if (!addition) return draft;
  return draft + (draft && !/\s$/.test(draft) ? ' ' : '') + addition;
}

function errorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed': return 'Microphone or speech recognition was blocked. Check your browser permissions or keep typing.';
    case 'audio-capture': return 'No microphone was available. Check your input device or keep typing.';
    case 'no-speech': return 'No speech was detected. Try again or keep typing.';
    case 'network': return 'The browser could not reach its speech service. Try again or keep typing.';
    case 'language-not-supported': return 'English dictation is not available in this browser. Keep typing to add feedback.';
    default: return 'Voice input stopped unexpectedly. Try again or keep typing.';
  }
}

export function createDictationSession(recognition: DictationRecognition, language: string, callbacks: {
  onPhase: (phase: Phase) => void;
  onFinish: (outcome: Outcome) => void;
}) {
  let phase: Phase | 'idle' | 'closed' = 'idle';
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const segments = new Map<number, string>();

  function dispose(abort: boolean) {
    if (phase === 'closed') return;
    phase = 'closed';
    clearTimeout(deadline);
    recognition.onstart = recognition.onend = recognition.onerror = recognition.onresult = null;
    if (abort) {
      try { recognition.abort(); } catch { /* Already stopped by the browser. */ }
    }
    segments.clear();
  }

  function finish(outcome: Outcome, abort: boolean) {
    if (phase === 'closed') return;
    dispose(abort);
    callbacks.onFinish(outcome);
  }

  function stop() {
    if (phase !== 'listening') return;
    phase = 'finishing';
    clearTimeout(deadline);
    callbacks.onPhase(phase);
    deadline = setTimeout(() => finish({ error: 'The browser did not return a transcript. Try again or keep typing.' }, true), 8000);
    try { recognition.stop(); } catch { finish({ error: errorMessage('aborted') }, true); }
  }

  function start() {
    if (phase !== 'idle') return;
    phase = 'starting';
    callbacks.onPhase(phase);
    deadline = setTimeout(() => finish({ error: 'The microphone did not start. Check permissions or keep typing.' }, true), 20000);
    try {
      recognition.lang = language;
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onstart = () => {
        if (phase !== 'starting') return;
        phase = 'listening';
        clearTimeout(deadline);
        deadline = setTimeout(stop, 60000);
        callbacks.onPhase(phase);
      };
      recognition.onresult = ({ resultIndex, results }) => {
        if (phase !== 'listening' && phase !== 'finishing') return;
        for (let index = resultIndex; index < results.length; index++) {
          const result = results[index];
          if (result?.isFinal && result[0]?.transcript) segments.set(index, result[0].transcript.trim());
        }
      };
      recognition.onerror = ({ error }) => finish({ error: errorMessage(error) }, true);
      recognition.onend = () => {
        const transcript = [...segments].sort(([a], [b]) => a - b).map(([, text]) => text).filter(Boolean).join(' ');
        finish(transcript ? { transcript } : { error: errorMessage('no-speech') }, false);
      };
      recognition.start();
    } catch {
      finish({ error: 'Voice input could not start. Check your microphone or keep typing.' }, true);
    }
  }

  return { start, stop, cancel: () => dispose(true) };
}
