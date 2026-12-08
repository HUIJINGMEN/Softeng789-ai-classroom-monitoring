import type { ReactNode } from 'react';
import { IconChevronLeft } from '../icons';
import StudentRegistrationProgress, { type RegistrationStep } from './StudentRegistrationProgress';
import { Button } from './untitled-ui/Button';

interface Props {
  readonly currentStep: RegistrationStep;
  readonly includeFace?: boolean;
  /** Leaves registration entirely (back to the landing page). Omitted where leaving would discard captures. */
  readonly onExit?: () => void;
  readonly onPrevious?: () => void;
  readonly busy?: boolean;
  readonly children: ReactNode;
}

/**
 * The original open layout, with the form set directly over the landing scene.
 */
export default function RegistrationShell({ currentStep, includeFace = true, onExit, onPrevious, busy = false, children }: Props) {
  return (
    <div className="registration-shell">
      {(onExit || onPrevious) && <Button className={`registration-back auth-card__back${onPrevious ? ' face-step__back' : ''}`}
          onPress={onExit ?? onPrevious} isDisabled={busy} aria-label={onPrevious ? 'Back to account details' : undefined}>
          <IconChevronLeft /><span>{onPrevious ? 'Back' : 'Back to home'}</span>
      </Button>}
      <StudentRegistrationProgress currentStep={currentStep} includeFace={includeFace} />
      <div className="registration-shell__main">{children}</div>
    </div>
  );
}
