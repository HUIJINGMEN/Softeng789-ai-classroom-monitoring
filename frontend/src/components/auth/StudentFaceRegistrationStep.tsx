import { useState, type FormEvent } from 'react';
import RegistrationCamera from './RegistrationCamera';
import { hasRequiredEnrollmentCaptures } from '../../lib/faceEnrollment';
import type { LeavePrompt } from '../../hooks/useLeaveGuard';
import type { FaceEnrollmentCapture } from '../../types';
import RegistrationShell from './RegistrationShell';
import type { RegistrationVisionProvider } from './registrationVision';
import './studentRegistration.css';
import './authControls.css';
import { Button } from './untitled-ui/Button';
import { useAuthFormInteraction } from './authFormInteraction';

interface Props {
  readonly fullName: string;
  readonly noticeVersion: string;
  readonly visionProvider?: RegistrationVisionProvider;
  readonly captures: FaceEnrollmentCapture[];
  readonly onCapturesChange: (captures: FaceEnrollmentCapture[]) => void;
  readonly errorMessage: string;
  readonly busy: boolean;
  readonly onSubmit: (event: FormEvent) => void | Promise<void>;
  /** Keeps the photos: the student can return to this step without taking them again. */
  readonly onBackToDetails: () => void;
  readonly onChangeEmail: () => void;
  readonly onUseManualAttendance: () => void;
  readonly leavePrompt?: LeavePrompt | null;
}

/** The server names the first photo its final check rejects: "Capture 3 of 7 (Left): …". */
function rejectedPhoto(message: string) {
  const number = /^Capture ([1-7]) of 7\b/.exec(message)?.[1];
  return number ? { index: Number(number) - 1, message } : null;
}

/** Only reached after the face policy is accepted on the previous step; unticking it there withdraws it and clears the photos. */
export default function StudentFaceRegistrationStep({
  fullName,
  noticeVersion,
  visionProvider,
  captures,
  onCapturesChange,
  errorMessage,
  busy,
  onSubmit,
  onBackToDetails,
  onChangeEmail,
  onUseManualAttendance,
  leavePrompt
}: Props) {
  const [retakeIndex, setRetakeIndex] = useState<number | null>(null);
  const form = useAuthFormInteraction(busy, async event => {
    if (retakeIndex !== null) return;
    await onSubmit(event);
  });
  const requiredComplete = hasRequiredEnrollmentCaptures(captures);
  const rejection = rejectedPhoto(errorMessage);
  const submitLabel = form.busy ? 'Submitting securely…' : 'Submit for review';

  return (
    <form
      className="auth-card auth-card--face-step auth-controls"
      onSubmit={form.submit}
      aria-busy={form.busy}
      noValidate
    >
      <RegistrationShell currentStep={4} onPrevious={onBackToDetails} busy={form.busy} leavePrompt={leavePrompt}>
      <header className="auth-card__header face-step__header">
        <h2 className="auth-card__title face-step__title">Take your face photos</h2>
        <p className="auth-card__sub">
          Seven quick photos for <strong className="face-step__name">{fullName || 'your account'}</strong>. Allow the camera, then follow the prompts.
          {visionProvider === 'openvino' && ' Photos are taken automatically.'}
        </p>
      </header>

      <div className="face-step__workspace">
        <RegistrationCamera captures={captures} onChange={onCapturesChange} busy={form.busy}
          retakeIndex={retakeIndex} onRetakeChange={setRetakeIndex} noticeVersion={noticeVersion} visionProvider={visionProvider}
          rejection={rejection} onUseManualAttendance={onUseManualAttendance}>
          <Button color="primary" type="submit" className="auth-form__submit" isLoading={form.busy}
            isDisabled={!requiredComplete || retakeIndex !== null}>
            {submitLabel}
          </Button>
        </RegistrationCamera>

        {errorMessage && !rejection && <div className="form-error" role="alert">
          {errorMessage}
          {/email/i.test(errorMessage) && <>{' '}Your photos are kept while you change it.{' '}
            <Button color="link-gray" onPress={onChangeEmail} isDisabled={form.busy}>Change email</Button></>}
        </div>}
      </div>
      </RegistrationShell>
    </form>
  );
}
