import { useEffect, useRef, useState } from 'react';
import './pending-registration.css';
import RegistrationCamera from '../../components/auth/RegistrationCamera';
import '../../components/auth/authControls.css';
import { rejectedRegistrationPhoto } from '../../components/auth/registrationPhotoRetry';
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
  /** The way on for someone whose camera or photos will not work. */
  readonly onUseManualAttendance?: () => void;
}

/** A conflict means the consent or the registration changed while the photos were being taken. */
const isConflict = (failure: unknown) => (failure as { status?: unknown } | null)?.status === 409;

/**
 * A pending student's own seven photos on the signup camera: a minor after the guardian's consent, or an adult whose
 * photos expired or who replaces them. The notice and the consent box wait for the server's notice, provider and
 * backup setting. Accepting rechecks the server first, and consent given under one notice never carries over to another.
 */
export default function PendingFaceCapture({ studentId, minor, onSubmitted, onCancel, onUseManualAttendance }: Props) {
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
  // A second click or Enter before the busy state renders must not send the photos twice.
  const submitting = useRef(false);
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
    if (!ready || !notice || submitting.current) return;
    submitting.current = true;
    setBusy(true); setError('');
    try { await submitRegistrationCaptures(studentId, captures, notice, !minor && consent); setCaptures([]); onSubmitted(); }
    catch (failure) {
      setError(apiMessage(failure));
      // Read the latest permission again: the camera closes if capture is no longer allowed, and stays with the photos if it is.
      if (isConflict(failure)) { setNotice(null); setCheck(count => count + 1); }
    }
    finally { submitting.current = false; setBusy(false); }
  }
  // A one-photo check that lost its permission closes the camera at once (an empty notice unmounts it, and its check
  // aborts). The latest permission then decides: still allowed reopens it with the photos, a refusal or a failed read
  // clears the consent and the photos.
  function accessLost(message: string) { setError(message); setNotice(null); setCheck(count => count + 1); }
  // The final check names the one photo it sent back ("Capture N of 7 …"), and only that photo is taken again.
  const rejection = rejectedRegistrationPhoto(error);
  // The camera shows a rejected photo only on its completion card; otherwise the page keeps the reason visible.
  const cameraShowsRejection = !!rejection && consent && complete && retakeIndex === null;
  return <section className="pending-face-capture" aria-label="Face photos">
    <h3>Take your face photos</h3>
    <p>Read the notice again before you start. Capture only yourself in good light. The school checks the photos before
      face attendance starts. Sending new photos replaces any you sent before.
      {provider === 'openvino' && ' Photos are taken automatically.'}</p>
    <button type="button" className="policy-link" disabled={!noticeKey} onClick={() => setShowNotice(true)}>Read the face-data notice</button>
    <label className="self-profile-check"><input type="checkbox" checked={consentedUnder !== null} disabled={busy || !noticeKey}
      onChange={event => changeConsent(event.target.checked)} />
      {minor ? 'I have read the notice and agree to use face attendance.' : 'I agree to the face recognition policy.'}</label>
    {notice === '' && <p role="alert">Face photos are not available right now. Refresh this page, or use manual attendance.</p>}
    {consent
      // The signup camera is a dark component; this panel gives its buttons the same look inside the portal.
      ? <div className="pending-face-capture__camera auth-controls"><RegistrationCamera captures={captures} onChange={next => { setCaptures(next); setError(''); }} busy={busy}
          retakeIndex={retakeIndex} onRetakeChange={setRetakeIndex} visionProvider={provider}
          validationPath={registrationCaptureCheckPath(studentId)} rejection={rejection} onUseManualAttendance={onUseManualAttendance}
          onAccessLost={accessLost}>
          <button type="button" className="uui-button uui-button--primary auth-form__submit" disabled={!ready}
            onClick={() => void submit()}>{busy ? 'Submitting securely…' : 'Submit photos for review'}</button>
        </RegistrationCamera></div>
      : <p>{consentedUnder !== null && notice === null ? 'Checking that you can take photos…'
        : notice === null ? 'Loading the face-data notice…' : 'Your camera stays off until you agree above.'}</p>}
    {error && !cameraShowsRejection && <p role="alert">{error}</p>}
    <div className="pending-face-capture__actions">
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
    {showNotice && noticeKey && <PolicyDialog kind={minor ? 'face-minor' : 'face-adult'} provider={faceProvider(provider, options?.localBackup)}
      version={notice || undefined} onClose={() => setShowNotice(false)} />}
  </section>;
}
