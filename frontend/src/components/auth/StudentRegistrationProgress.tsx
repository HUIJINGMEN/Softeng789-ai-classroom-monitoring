export type RegistrationStep = 1 | 2 | 3 | 4;

const STEPS = ['Account', 'About you', 'Parent or guardian', 'Face photos'] as const;

interface Props {
  readonly currentStep: RegistrationStep;
  /** Students under 18 take no photos at signup (their guardian decides on face attendance first), so their registration has no face step. */
  readonly includeFace?: boolean;
}

function CheckMark() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/**
 * A segmented progress bar: one track per step, lit up to the current step, with the step name beneath.
 * Narrow screens keep the tracks and swap the names for a single "Step n of N" caption.
 */
export default function StudentRegistrationProgress({ currentStep, includeFace = true }: Props) {
  const steps = includeFace ? STEPS : STEPS.slice(0, -1);
  return (
    <nav className="registration-steps" aria-label="Student registration progress">
      <ol className="registration-steps__list">
        {steps.map((title, index) => {
          const step = index + 1;
          const state = step < currentStep ? 'complete' : step === currentStep ? 'current' : 'upcoming';
          return (
            <li key={title} className="registration-steps__item" data-state={state}
              aria-current={state === 'current' ? 'step' : undefined}>
              <span className="registration-steps__number" aria-hidden="true">
                {state === 'complete' ? <CheckMark /> : step}
              </span>
              <span className="registration-steps__label">{title}</span>
              <span className="sr-only">, step {step} of {steps.length}{state === 'complete' ? ' (complete)' : state === 'current' ? ' (current step)' : ''}</span>
            </li>
          );
        })}
      </ol>
      <p className="registration-steps__caption" aria-hidden="true">
        <span>Step {currentStep} of {steps.length}</span>{steps[currentStep - 1]}
      </p>
    </nav>
  );
}
