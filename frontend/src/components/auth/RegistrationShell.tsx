import type { ReactNode } from 'react';
import { IconChevronLeft } from '../icons';
import LeaveRegistrationDialog from './LeaveRegistrationDialog';
import type { LeavePrompt } from '../../hooks/useLeaveGuard';
import StudentRegistrationProgress, { REGISTRATION_STEPS, type RegistrationStep } from './StudentRegistrationProgress';
import { Button } from './untitled-ui/Button';

interface Props {
  readonly currentStep: RegistrationStep;
  readonly includeFace?: boolean;
  /** The single back button: the first step leaves registration, later steps go to the previous one. */
  readonly onExit?: () => void;
  readonly onPrevious?: () => void;
  readonly leavePrompt?: LeavePrompt | null;
  readonly busy?: boolean;
  readonly children: ReactNode;
}

/**
 * The original open layout, with the form set directly over the landing scene.
 */
export default function RegistrationShell({ currentStep, includeFace = true, onExit, onPrevious, leavePrompt, busy = false, children }: Props) {
  return (
    <div className="registration-shell">
      {(onExit || onPrevious) && <Button className={`registration-back auth-card__back${onPrevious ? ' face-step__back' : ''}`}
          onPress={onExit ?? onPrevious} isDisabled={busy} aria-label={onPrevious ? `Back to ${REGISTRATION_STEPS[currentStep - 2]}` : undefined}>
          <IconChevronLeft /><span>{onPrevious ? 'Back' : 'Back to home'}</span>
      </Button>}
      <StudentRegistrationProgress currentStep={currentStep} includeFace={includeFace} />
      <div className="registration-shell__main">{children}</div>
      {leavePrompt && <LeaveRegistrationDialog {...leavePrompt} />}
    </div>
  );
}
