import { useRef, useState, type FormEvent } from 'react';
import { apiMessage } from '../../lib/apiClient';
import { PolicyDialog, faceProvider, faceProviderFromNotice, type PolicyKind } from '../legal-notices';
import { policyVersions, type RegistrationOptions } from '../student-signup';
import { confirmContact, type AccountLinkDetails } from './api';
import './account-access.css';

const NOTICE = 'guardian-signup-v1';

type FaceChoice = 'CONSENT' | 'DECLINE' | null;
type Done = '' | 'CONTACT' | 'MANUAL' | 'FACE';

interface Props {
  readonly token: string;
  readonly details: AccountLinkDetails;
  /** Registration options: the guardian accepts the same terms and privacy versions as the student. */
  readonly options?: RegistrationOptions | null;
  readonly optionsLoading?: boolean;
  readonly optionsError?: string;
  readonly onRetryOptions?: () => void;
}

/**
 * The main guardian's single visit (contract 3): email verification, "I am the parent or guardian", signup permission,
 * terms and privacy, and, when the minor asked for face attendance, a separate face decision. Declining face consent
 * still confirms the signup; the student then uses manual attendance.
 */
export default function ContactVerification({ token, details, options, optionsLoading = false, optionsError = '', onRetryOptions }: Props) {
  const guardian = details.purpose === 'GUARDIAN_VERIFICATION';
  const [attested, setAttested] = useState(false);
  const [permission, setPermission] = useState(false);
  const [policiesAccepted, setPoliciesAccepted] = useState(false);
  const [faceChoice, setFaceChoice] = useState<FaceChoice>(null);
  const [policy, setPolicy] = useState<PolicyKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done>('');
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const versions = policyVersions(options);
  const faceNotice = details.faceConsentOffered === true ? details.guardianFaceNoticeVersion ?? '' : '';
  const student = details.studentName || 'this student';
  const ready = !guardian || (attested && permission && policiesAccepted && !!versions && (!faceNotice || faceChoice !== null));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current || !ready) return;
    submitting.current = true; setBusy(true); setError('');
    const face = guardian && !!faceNotice && faceChoice === 'CONSENT';
    try {
      if (!guardian || !versions) await confirmContact(token, false, null);
      else await confirmContact(token, true, NOTICE, {
        guardianAttested: true, ...versions,
        ...(faceNotice ? { faceConsent: face } : {}), ...(face ? { faceNoticeVersion: faceNotice } : {}),
      });
      setDone(!guardian ? 'CONTACT' : face ? 'FACE' : 'MANUAL');
    } catch (failure) { setError(apiMessage(failure)); }
    finally { submitting.current = false; setBusy(false); }
  };

  // Guardian links do not carry the provider yet, so the 4C notice version (e.g. guardian-face-cares-v1) names it.
  const provider = details.provider ? faceProvider(details.provider, details.localBackup) : faceProviderFromNotice(faceNotice);
  const policyVersion = policy === 'terms' ? versions?.termsVersion : policy === 'privacy' ? versions?.privacyVersion : faceNotice;

  return <form className="auth-card account-access" onSubmit={submit} aria-busy={busy}>
    <h1>{done ? 'Confirmation recorded' : guardian ? 'Guardian signup confirmation' : 'Verify your login email'}</h1>
    {done ? <p role="status">{DONE_TEXT[done](student)}</p> : <>
      {!guardian && <p>Email: {details.email}</p>}
      {guardian && <>
        <p>Student: <strong>{details.studentName}</strong></p>
        <p>This student named you as their main parent or legal guardian when signing up for ClassLens. They gave us your
          name, relationship, email and phone so that we can confirm the signup and contact you about their classes.
          The school will also check your relationship before approving the account.</p>
        <label className="activation-assistance__confirmation"><input type="checkbox" checked={attested} disabled={busy}
          onChange={event => setAttested(event.target.checked)} />{' '}
          I am {student}’s parent or legal guardian.</label>
        <label className="activation-assistance__confirmation"><input type="checkbox" checked={permission} disabled={busy}
          onChange={event => setPermission(event.target.checked)} />{' '}
          I give permission for this signup.</label>
        <p className="guardian-visit__links">
          <button type="button" className="policy-link" onClick={() => setPolicy('terms')}>Read the Terms of Use</button>
          <button type="button" className="policy-link" onClick={() => setPolicy('privacy')}>Read the Privacy Statement</button>
        </p>
        <label className="activation-assistance__confirmation"><input type="checkbox" checked={policiesAccepted}
          disabled={busy || !versions} onChange={event => setPoliciesAccepted(event.target.checked)} />{' '}
          I have read and accept the Terms of Use and the Privacy Statement.</label>
        <PolicyAvailability loading={optionsLoading} error={optionsError} missing={!versions} onRetry={onRetryOptions} busy={busy} />
        {faceNotice && <fieldset className="guardian-visit__face" disabled={busy}>
          <legend>Face attendance</legend>
          <p>{student} asked to use face attendance and gave their own consent. It needs your separate consent too.
            Photos are taken only after you agree, and the school checks them before face attendance starts.</p>
          <button type="button" className="policy-link" onClick={() => setPolicy('guardian-face')}>Read the face-data notice</button>
          <label className="activation-assistance__confirmation"><input type="radio" name="guardianFace" value="CONSENT"
            checked={faceChoice === 'CONSENT'} onChange={() => setFaceChoice('CONSENT')} />{' '}
            I consent to {student}’s face data being used for teacher-reviewed attendance under this notice.</label>
          <label className="activation-assistance__confirmation"><input type="radio" name="guardianFace" value="DECLINE"
            checked={faceChoice === 'DECLINE'} onChange={() => setFaceChoice('DECLINE')} />{' '}
            I do not consent. {student} uses manual attendance.</label>
        </fieldset>}
        <p>Signup permission does not cover face recognition, local camera analysis, observation sharing or live video.
          Contact the school if the student or request is unfamiliar, or if you need to withdraw permission.</p>
      </>}
      {error && <p role="alert">{error}</p>}
      <button className="btn btn--primary" type="submit" disabled={busy || !ready}>
        {busy ? 'Confirming…' : guardian ? 'Confirm' : 'Verify email'}
      </button>
    </>}
    {policy && <PolicyDialog kind={policy} provider={provider} version={policyVersion || undefined} onClose={() => setPolicy(null)} />}
  </form>;
}

const DONE_TEXT: Record<Exclude<Done, ''>, (student: string) => string> = {
  CONTACT: () => 'Your email was verified. School approval is still required. You may close this page.',
  MANUAL: () => 'Your confirmation was recorded. The school still approves the account. You may close this page.',
  FACE: student => `Your confirmation and face-data consent were recorded. ${student} can now sign in to the waiting page `
    + 'and take face photos. The school checks them and still approves the account. You may close this page.',
};

function PolicyAvailability({ loading, error, missing, onRetry, busy }: {
  readonly loading: boolean; readonly error: string; readonly missing: boolean; readonly onRetry?: () => void; readonly busy: boolean;
}) {
  if (loading) return <p role="status">Loading the current terms…</p>;
  if (error) return <div role="alert"><p>{error}</p>
    {onRetry && <button type="button" className="btn" onClick={onRetry} disabled={busy}>Try again</button>}</div>;
  if (missing) return <p role="alert">The current terms could not be loaded. Please try again later or contact the school.</p>;
  return null;
}
