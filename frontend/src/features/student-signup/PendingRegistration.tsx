import { useEffect, useRef, useState } from 'react';
import './pending-registration.css';
import { apiMessage, request } from '../../lib/apiClient';
import { useWorkflowCapabilities } from '../../lib/workflowCapabilities';
import { chooseManualAttendance, getRegistrationAttendance, type RegistrationAttendanceSummary } from '../../lib/studentApi';
import ManualSwitchDialog from './ManualSwitchDialog';
import PendingFaceCapture from './PendingFaceCapture';
import { getSelfProfile, mainGuardian, requestContactVerification } from './profileApi';
import { isMinor } from './profileFormModel';
import { minorFaceAvailable, pendingFaceSetup, type FaceSetup, type RegistrationOptions } from './signupConsentModel';

const STATUS: Record<FaceSetup | 'UNKNOWN', string> = {
  NONE: 'Your registration uses manual attendance and does not need face photos.',
  AWAITING_GUARDIAN: 'Waiting for your main guardian. Send them the guardian email: in it they give permission for this '
    + 'signup and decide on face attendance. You can take your face photos here after they agree. No email is sent '
    + 'until you ask for it.',
  READY_TO_CAPTURE: 'Your guardian agreed to face attendance. Take your seven face photos so the school can check them '
    + 'with your registration.',
  PHOTOS_PENDING: 'Your face photos are waiting for the school to check them. They are not used for attendance yet.',
  PHOTOS_EXPIRED: 'Your face photos expired before the school checked them. Take them again, or use manual attendance.',
  UNKNOWN: 'Your face attendance status could not be read. Refresh this page to try again.',
};

/**
 * A face path that cannot complete never asks the student to wait for a face consent or photos. For a minor it says
 * whether the main guardian's signup permission is still needed, which the guardian's own record answers.
 */
const CLOSED = {
  minor: (permitted: boolean) => 'Face attendance is not available for students under 18 right now, so no face photos '
    + 'can be taken for this signup. '
    + (permitted ? 'Your main guardian has already given permission for the signup.'
      : 'Your main guardian still needs to give permission for the signup itself.')
    + ' Use manual attendance below to continue.',
  adult: 'AI face registration is currently unavailable, so no face photos can be taken now. Use manual attendance below '
    + 'to continue, or check again later.',
};

const CAPTURE_LABEL: Partial<Record<FaceSetup, string>> = {
  READY_TO_CAPTURE: 'Take face photos', PHOTOS_PENDING: 'Replace face photos', PHOTOS_EXPIRED: 'Take face photos again',
};

interface Props {
  readonly studentId: string;
  /** Changes when the profile was saved, so a new main guardian's effect on the registration is read again. */
  readonly statusKey?: number;
  /** Called after this panel changed the registration; the page then refreshes every reader of it. */
  readonly onChanged?: () => void;
  /** Changes when a saved profile replaced the main guardian's revision. */
  readonly guardianChangeKey?: number;
}

/** The pending student's attendance path (contracts 4–6): status, their own capture, and switching to manual. */
export default function PendingRegistration({ studentId, statusKey = 0, onChanged, guardianChangeKey = 0 }: Props) {
  const [summary, setSummary] = useState<RegistrationAttendanceSummary | null>(null);
  const [minor, setMinor] = useState<boolean | null>(null);
  // A claimed account can keep a verified main guardian who still has to agree to face attendance for this signup.
  const [guardianVerified, setGuardianVerified] = useState(false);
  const [guardianPermitted, setGuardianPermitted] = useState(false);
  const availability = useWorkflowCapabilities();
  const [load, setLoad] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  // The read the summary answers, and why the latest read failed. Capture can start only from the latest read, so an
  // older permission never outlives a save, and a failed read keeps capture off until a retry succeeds.
  const readKey = `${load}|${statusKey}|${guardianChangeKey}`;
  const [readFor, setReadFor] = useState<string | null>(null);
  const [readError, setReadError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setReadError('');
    const statusRead = getRegistrationAttendance(studentId);
    // A refusal closes the camera as soon as it arrives, without waiting for the profile read (which may fail).
    statusRead.then(value => { if (!cancelled && value.captureAllowed !== true) setCapturing(false); }, () => undefined);
    Promise.allSettled([statusRead, getSelfProfile()]).then(([status, profile]) => {
      if (cancelled) return;
      // Capture is offered again only after both reads succeed.
      if (status.status === 'rejected' || profile.status === 'rejected') {
        setReadError(apiMessage(status.status === 'rejected' ? status.reason : (profile as PromiseRejectedResult).reason));
        return;
      }
      setSummary(status.value); setMinor(isMinor(profile.value.dateOfBirth));
      const guardian = mainGuardian(profile.value);
      setGuardianVerified(!!guardian?.emailVerifiedAt); setGuardianPermitted(!!guardian?.signupConsentedAt); setReadFor(readKey);
    })
      // If applying the reads fails, they stay unconfirmed, so capture stays off and the error offers a retry.
      .catch(error => { if (!cancelled) setReadError(apiMessage(error)); });
    return () => { cancelled = true; };
  }, [studentId, load, statusKey, guardianChangeKey]);
  // A minor's capture needs the guardian's consent for the current revision, so a new main guardian closes the camera at
  // once and discards its photos, before the status read above answers. An adult's capture does not depend on it; an
  // unread age closes it too.
  useEffect(() => { if (guardianChangeKey > 0 && minor !== false) setCapturing(false); }, [guardianChangeKey]);
  // The face flag, provider and service decide whether a face path can still complete. Until they load, or if they
  // cannot be read, the server's own captureAllowed still guards the camera, which reads them again before it opens.
  const [options, setOptions] = useState<RegistrationOptions | null>(null);
  useEffect(() => {
    let cancelled = false;
    request<RegistrationOptions>('/api/auth/registration-options')
      .then(value => { if (!cancelled) setOptions(value); }, () => { if (!cancelled) setOptions(null); });
    return () => { cancelled = true; };
  }, [load, statusKey]);
  const current = readFor === readKey;
  const refresh = () => { if (onChanged) onChanged(); else setLoad(count => count + 1); };
  const setup = current && summary ? pendingFaceSetup(summary) : null;
  const faceSelected = setup !== null && setup !== 'NONE' && setup !== 'UNKNOWN';
  const closed = faceSelected && options !== null && minor !== null
    && (minor ? !minorFaceAvailable(options) : !options.faceEnabled);
  const captureLabel = !closed && setup && setup !== 'UNKNOWN' && summary?.captureAllowed ? CAPTURE_LABEL[setup] : undefined;

  // The guardian email and the manual switch do not conflict, so each locks only itself. A switch or a new main
  // guardian starts a new round, and an email answer from an earlier round no longer changes what is shown.
  const [emailing, setEmailing] = useState(false);
  const emailRequest = useRef(false);
  const emailRound = useRef(0);
  useEffect(() => { emailRound.current += 1; }, [guardianChangeKey]);
  async function emailGuardian() {
    if (emailRequest.current) return;
    emailRequest.current = true;
    const round = emailRound.current;
    setEmailing(true); setError(''); setMessage('');
    try {
      await requestContactVerification('GUARDIAN_VERIFICATION');
      // The server only accepts the request (202), so the notice never says the email was delivered.
      if (round === emailRound.current) setMessage('Verification email requested. Ask your guardian to check their inbox and spam folder.'
        + (closed ? '' : ' After they agree, refresh this page to take your photos.'));
    } catch (failure) { if (round === emailRound.current) setError(apiMessage(failure)); }
    finally { emailRequest.current = false; setEmailing(false); }
  }

  // The switch is confirmed in a dialog first; only its confirm button sends the request, and only once at a time.
  const [confirming, setConfirming] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const switching = useRef(false);
  const askToSwitch = () => { setSwitchError(''); setConfirming(true); };
  async function useManual() {
    if (switching.current) return;
    switching.current = true;
    setBusy(true); setSwitchError(''); setError(''); setMessage('');
    try {
      await chooseManualAttendance(studentId);
      emailRound.current += 1;
      setConfirming(false); setCapturing(false); setMessage('Manual attendance selected.'); refresh();
    } catch (failure) { setSwitchError(apiMessage(failure)); }
    finally { switching.current = false; setBusy(false); }
  }
  const dialog = confirming && <ManualSwitchDialog photosPending={setup === 'PHOTOS_PENDING'}
    externalCopies={options?.provider !== 'local' && options?.provider !== 'openvino'} busy={busy} error={switchError}
    onConfirm={() => void useManual()} onCancel={() => { if (!switching.current) setConfirming(false); }} />;

  if (capturing && minor !== null) {
    const camera = <PendingFaceCapture studentId={studentId} minor={minor} onUseManualAttendance={askToSwitch}
      onCancel={() => setCapturing(false)}
      onSubmitted={() => { setCapturing(false); setMessage('Photos sent. The school checks them with your registration.'); refresh(); }} />;
    // One shape whether or not the dialog is open, so opening or cancelling it never remounts the camera.
    return <>{camera}{dialog}</>;
  }

  return <div className="pending-registration">
    {!current && !readError && <p role="status">Checking your registration…</p>}
    {!current && readError && <>
      <p role="alert">Your registration status could not be read, so face photos stay off until it loads. {readError}</p>
      <button type="button" className="btn" onClick={() => setLoad(count => count + 1)}>Try again</button>
    </>}
    {setup && <p>{!closed ? STATUS[setup] : minor ? CLOSED.minor(guardianPermitted) : CLOSED.adult}</p>}
    {/* A closed face path leaves a verified guardian nothing to do by email, and the server refuses a new one. */}
    {setup === 'AWAITING_GUARDIAN' && !(closed && guardianVerified) && (guardianVerified
      ? <button type="button" className="btn btn--primary" disabled={emailing || !availability.capabilities?.accountEmail}
          onClick={() => void emailGuardian()}>
          {emailing ? 'Requesting email…' : closed ? 'Email my main guardian' : 'Email my main guardian about face attendance'}</button>
      : <p>Use "Send main guardian verification" in your profile above.</p>)}
    {setup === 'AWAITING_GUARDIAN' && guardianVerified && !closed && availability.capabilities?.accountEmail === false
      && <p>Guardian email is unavailable in this environment. Contact the school. No email has been sent.</p>}
    {captureLabel && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => { setMessage(''); setCapturing(true); }}>{captureLabel}</button>}
    {faceSelected && <>
      {!closed && <p>Prefer not to use face photos? You can switch to manual attendance before approval.</p>}
      <button type="button" className="btn" disabled={busy} onClick={askToSwitch}>
        {setup === 'PHOTOS_PENDING' ? 'Remove photos and use manual attendance' : 'Use manual attendance'}</button>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="btn" onClick={() => window.location.reload()}>Refresh approval status</button>
    {dialog}
  </div>;
}
