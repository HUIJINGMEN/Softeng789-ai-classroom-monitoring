import { useState, type FormEvent } from 'react';
import RegistrationCamera from './RegistrationCamera';
import { hasRequiredEnrollmentCaptures, REQUIRED_FACE_ENROLLMENT_STEPS } from '../../lib/faceEnrollment';
import type { FaceEnrollmentCapture } from '../../types';
import RegistrationShell from './RegistrationShell';
import RegistrationPolicy from './RegistrationPolicy';
import './studentRegistration.css';
import './authControls.css';
import { Button } from './untitled-ui/Button';
import { useAuthFormInteraction } from './authFormInteraction';

interface Props {
  readonly fullName: string;
  readonly consentGiven: boolean;
  readonly noticeVersion: string;
  readonly visionProvider?: 'cares' | 'local';
  readonly localBackup?: boolean;
  readonly onConsentChange: (value: boolean) => void;
  readonly captures: FaceEnrollmentCapture[];
  readonly onCapturesChange: (captures: FaceEnrollmentCapture[]) => void;
  readonly errorMessage: string;
  readonly busy: boolean;
  readonly onSubmit: (event: FormEvent) => void | Promise<void>;
  readonly onBackToDetails: () => void;
}

function getCaptureStatus(
  complete: boolean,
  captured: number,
  remaining: number
): { title: string; detail: string } {
  if (complete) {
    return {
      title: `${REQUIRED_FACE_ENROLLMENT_STEPS.length} captures complete`,
      detail: 'Ready for admin review'
    };
  }

  const captureLabel = remaining === 1 ? 'capture' : 'captures';
  return {
    title: `${captured} of ${REQUIRED_FACE_ENROLLMENT_STEPS.length} captured`,
    detail: `${remaining} required ${captureLabel} remaining`
  };
}

export default function StudentFaceRegistrationStep({
  fullName,
  consentGiven,
  noticeVersion,
  visionProvider,
  localBackup,
  onConsentChange,
  captures,
  onCapturesChange,
  errorMessage,
  busy,
  onSubmit,
  onBackToDetails
}: Props) {
  const [retakeIndex, setRetakeIndex] = useState<number | null>(null);
  const form = useAuthFormInteraction(busy, async event => {
    if (retakeIndex !== null) return;
    await onSubmit(event);
  });
  const requiredComplete = hasRequiredEnrollmentCaptures(captures);
  const requiredCaptured = REQUIRED_FACE_ENROLLMENT_STEPS.filter((step) =>
    captures.some((capture) => capture.pose === step.pose)
  ).length;
  const remaining = REQUIRED_FACE_ENROLLMENT_STEPS.length - requiredCaptured;
  const captureStatus = getCaptureStatus(requiredComplete, requiredCaptured, remaining);
  const submitLabel = form.busy ? 'Submitting securely…' : 'Submit for review';

  return (
    <form
      className="auth-card auth-card--face-step auth-controls"
      onSubmit={form.submit}
      aria-busy={form.busy}
      noValidate
    >
      <RegistrationShell currentStep={4} onPrevious={onBackToDetails} busy={form.busy}>
      <header className="auth-card__header face-step__header">
        <h2 className="auth-card__title face-step__title">Take your face photos</h2>
        <p className="auth-card__sub">
          Seven quick photos for <strong className="face-step__name">{fullName || 'your account'}</strong>. Your camera stays off until you agree below.
        </p>
      </header>

      <div className="face-step__workspace">
        <RegistrationPolicy kind="face-adult" checked={consentGiven} visionProvider={visionProvider} localBackup={localBackup}
          version={noticeVersion}
          onChange={value => { setRetakeIndex(null); onConsentChange(value); }} disabled={form.busy} />

        {consentGiven ? (
          <RegistrationCamera captures={captures} onChange={onCapturesChange} busy={form.busy}
            retakeIndex={retakeIndex} onRetakeChange={setRetakeIndex} noticeVersion={noticeVersion} visionProvider={visionProvider} />
        ) : (
          <div className="face-consent-gate">
            <strong>Camera access starts after consent</strong>
            <span>Your camera remains off until you accept the face enrolment statement above.</span>
          </div>
        )}

        {errorMessage && <div className="form-error" role="alert">{errorMessage}</div>}

        <div className="face-registration__submit-row">
          <div className="face-registration__status" aria-live="polite">
            <span
              className={`face-registration__status-mark${requiredComplete ? ' is-ready' : ''}`}
              aria-hidden="true"
            />
            <span className="face-registration__status-copy">
              <strong>{retakeIndex === null ? captureStatus.title : `Retaking capture ${retakeIndex + 1}`}</strong>
              <span>{retakeIndex === null ? captureStatus.detail : 'Capture a replacement or cancel before submitting.'}</span>
            </span>
          </div>
          <Button color="primary"
            type="submit"
            className="auth-form__submit"
            isLoading={form.busy}
            isDisabled={!requiredComplete || !consentGiven || retakeIndex !== null}
          >
            {submitLabel}
          </Button>
        </div>
      </div>
      </RegistrationShell>
    </form>
  );
}
