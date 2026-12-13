import { useEffect, useState } from 'react';
import './pending-registration.css';
import RegistrationCamera from '../../components/auth/RegistrationCamera';
import { hasRequiredEnrollmentCaptures } from '../../lib/faceEnrollment';
import { apiMessage, request } from '../../lib/apiClient';
import { getRegistrationAttendance, registrationCaptureCheckPath, submitRegistrationCaptures } from '../../lib/studentApi';
import type { FaceEnrollmentCapture } from '../../types';
import { PolicyDialog, faceProvider } from '../legal-notices';
import { pendingCaptureNotice, type RegistrationOptions } from './signupConsentModel';

interface Props {
  readonly studentId: string;
  /** Under 18 by the saved date of birth: the minor notice applies. */
  readonly minor: boolean;
  readonly onSubmitted: () => void;
  readonly onCancel: () => void;
}

/**
 * A pending student's own seven photos: a minor after the guardian's consent, or an adult whose photos expired or who
 * replaces them. The notice and the consent box wait for the server's notice, provider and backup setting. Accepting
 * rechecks the server first, and consent given under one notice never carries over to another.
 */
export default function PendingFaceCapture({ studentId, minor, onSubmitted, onCancel }: Props) {
  const [options, setOptions] = useState<RegistrationOptions | null>(null);
  // null while checking; '' when capture is not allowed now.
  const [notice, setNotice] = useState<string | null>(null);
  const [check, setCheck] = useState(0);
  // The notice key the student agreed under, or null.
  const [consentedUnder, setConsentedUnder] = useState<string | null>(null);
  const [captures, setCaptures] = useState<FaceEnrollmentCapture[]>([]);
  const [retakeIndex, setRetakeIndex] = useState<number | null>(null);
  const [showNotice, setShowNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const closeCamera = () => { setConsentedUnder(null); setCaptures([]); setRetakeIndex(null); };
    Promise.all([request<RegistrationOptions>('/api/auth/registration-options'), getRegistrationAttendance(studentId)])
      .then(([latest, summary]) => {
        if (!active) return;
        const value = pendingCaptureNotice(latest, summary, minor);
        setOptions(latest); setNotice(value);
        if (!value) closeCamera();
      }).catch(failure => {
        if (!active) return;
        setNotice(''); closeCamera(); setError(apiMessage(failure));
      });
    return () => { active = false; };
  }, [studentId, minor, check]);
  const provider = options?.provider;
  // The text shown depends on the notice version, the provider and the local backup, so consent is tied to all three.
  const noticeKey = notice && options ? [notice, provider ?? '', String(!!options.localBackup)].join('|') : '';
  if (consentedUnder !== null && noticeKey !== '' && consentedUnder !== noticeKey) {
    setConsentedUnder(null); setCaptures([]); setRetakeIndex(null);
    setError('The face-data notice changed. Read it again and agree before taking photos.');
  }
  const consent = consentedUnder !== null && consentedUnder === noticeKey;
  const complete = hasRequiredEnrollmentCaptures(captures);
  const ready = consent && complete && retakeIndex === null && !busy;

  function changeConsent(value: boolean) {
    if (value && !noticeKey) return;
    setConsentedUnder(value ? noticeKey : null);
    // Clearing the notice here, not in the effect, keeps the camera from mounting for one render on the old answer.
    if (value) { setNotice(null); setError(''); setCheck(count => count + 1); }
    else { setCaptures([]); setRetakeIndex(null); }
  }
  async function submit() {
    if (!ready || !notice) return;
    setBusy(true); setError('');
    try { await submitRegistrationCaptures(studentId, captures, notice, !minor && consent); setCaptures([]); onSubmitted(); }
    catch (failure) { setError(apiMessage(failure)); }
    finally { setBusy(false); }
  }
  return <section className="pending-face-capture" aria-label="Face photos">
    <h3>Take your face photos</h3>
    <p>Read the notice again before you start. Capture only yourself in good light. The school checks the photos before
      face attendance starts. Sending new photos replaces any you sent before.</p>
    <button type="button" className="policy-link" disabled={!noticeKey} onClick={() => setShowNotice(true)}>Read the face-data notice</button>
    <label className="self-profile-check"><input type="checkbox" checked={consentedUnder !== null} disabled={busy || !noticeKey}
      onChange={event => changeConsent(event.target.checked)} />
      {minor ? 'I have read the notice and agree to use face attendance.'
        : 'I am 18 or older and agree to the face recognition policy.'}</label>
    {notice === '' && <p role="alert">Face photos are not available right now. Refresh this page, or use manual attendance.</p>}
    {consent
      ? <RegistrationCamera captures={captures} onChange={setCaptures} busy={busy} retakeIndex={retakeIndex}
          onRetakeChange={setRetakeIndex} visionProvider={provider} validationPath={registrationCaptureCheckPath(studentId)} />
      : <p>{consentedUnder !== null && notice === null ? 'Checking that you can take photos…'
        : notice === null ? 'Loading the face-data notice…' : 'Your camera stays off until you agree above.'}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="pending-face-capture__actions">
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="button" className="btn btn--primary" disabled={!ready} onClick={() => void submit()}>
        {busy ? 'Submitting securely…' : 'Submit photos for review'}</button>
    </div>
    {showNotice && noticeKey && <PolicyDialog kind={minor ? 'face-minor' : 'face-adult'} provider={faceProvider(provider, options?.localBackup)}
      version={notice || undefined} onClose={() => setShowNotice(false)} />}
  </section>;
}
