import { useEffect, useState } from 'react';
import './pending-registration.css';
import { apiMessage } from '../../lib/apiClient';
import { chooseManualAttendance, getRegistrationAttendance, type RegistrationAttendanceSummary } from '../../lib/studentApi';
import PendingFaceCapture from './PendingFaceCapture';
import { getSelfProfile } from './profileApi';
import { isMinor } from './profileFormModel';
import { pendingFaceSetup, type FaceSetup } from './signupConsentModel';

const STATUS: Record<FaceSetup | 'UNKNOWN', string> = {
  NONE: 'Manual attendance selected. Your registration does not need face photos.',
  AWAITING_GUARDIAN: 'Waiting for your main guardian. They get an email to give permission for this signup and to decide '
    + 'on face attendance. You can take your face photos here after they agree.',
  READY_TO_CAPTURE: 'Your guardian agreed to face attendance. Take your seven face photos so the school can check them '
    + 'with your registration.',
  PHOTOS_PENDING: 'Your face photos are waiting for the school to check them. They are not used for attendance yet.',
  PHOTOS_EXPIRED: 'Your face photos expired before the school checked them. Take them again, or use manual attendance.',
  UNKNOWN: 'Your face attendance status could not be read. Refresh this page to try again.',
};

const CAPTURE_LABEL: Partial<Record<FaceSetup, string>> = {
  READY_TO_CAPTURE: 'Take face photos', PHOTOS_PENDING: 'Replace face photos', PHOTOS_EXPIRED: 'Take face photos again',
};

/** The pending student's attendance path (contracts 4–6): status, their own capture, and switching to manual. */
export default function PendingRegistration({ studentId }: { readonly studentId: string }) {
  const [summary, setSummary] = useState<RegistrationAttendanceSummary | null>(null);
  const [minor, setMinor] = useState<boolean | null>(null);
  const [load, setLoad] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let cancelled = false;
    Promise.all([getRegistrationAttendance(studentId), getSelfProfile()])
      .then(([value, profile]) => { if (!cancelled) { setSummary(value); setMinor(isMinor(profile.dateOfBirth)); } })
      .catch(failure => { if (!cancelled) setError(apiMessage(failure)); });
    return () => { cancelled = true; };
  }, [studentId, load]);
  const setup = summary ? pendingFaceSetup(summary) : null;
  const captureLabel = setup && setup !== 'UNKNOWN' && summary?.captureAllowed ? CAPTURE_LABEL[setup] : undefined;
  const faceSelected = setup !== null && setup !== 'NONE' && setup !== 'UNKNOWN';

  async function useManual() {
    setBusy(true); setError(''); setMessage('');
    try { await chooseManualAttendance(studentId); setCapturing(false); setMessage('Manual attendance selected.'); setLoad(count => count + 1); }
    catch (failure) { setError(apiMessage(failure)); }
    finally { setBusy(false); }
  }

  if (capturing && minor !== null) return <PendingFaceCapture studentId={studentId} minor={minor}
    onCancel={() => setCapturing(false)}
    onSubmitted={() => { setCapturing(false); setMessage('Photos sent. The school checks them with your registration.'); setLoad(count => count + 1); }} />;

  return <div className="pending-registration">
    {!summary && !error && <p role="status">Checking your registration…</p>}
    {setup && <p>{STATUS[setup]}</p>}
    {captureLabel && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => { setMessage(''); setCapturing(true); }}>{captureLabel}</button>}
    {faceSelected && <>
      <p>Using manual attendance removes your pending ClassLens photos and ends your face consent for this signup. If the
        CARES laboratory service was used, its stored photos must be deleted by laboratory staff. You can ask about face
        attendance after approval.</p>
      <button type="button" className="btn" disabled={busy} onClick={() => void useManual()}>
        {busy ? 'Updating…' : setup === 'PHOTOS_PENDING' ? 'Remove photos and use manual attendance' : 'Use manual attendance'}</button>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="btn" onClick={() => window.location.reload()}>Refresh approval status</button>
  </div>;
}
