import { useEffect, useState } from 'react';
import RegistrationCamera from '../../components/auth/RegistrationCamera';
import type { FaceEnrollmentCapture } from '../../types';
import { apiMessage } from '../../lib/apiClient';
import { enroll, getProfile } from './api';
import { enrollmentReadiness, type EnrollmentReadiness } from './consentModel';

type ProfileCheck = { readonly status: 'LOADING' } | { readonly status: 'FAILED'; readonly message: string } | EnrollmentReadiness;

/** A fresh profile decides whether the camera may open; a failed check offers retry or close, never a camera. */
function useEnrollmentCheck(studentId: string) {
  const [check, setCheck] = useState<ProfileCheck>({ status: 'LOADING' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    getProfile(studentId)
      .then(profile => { if (!cancelled) setCheck(enrollmentReadiness(profile)); })
      .catch(failure => { if (!cancelled) setCheck({ status: 'FAILED', message: apiMessage(failure) }); });
    return () => { cancelled = true; };
  }, [studentId, attempt]);
  const retry = () => { setCheck({ status: 'LOADING' }); setAttempt(count => count + 1); };
  return { check, retry };
}

/**
 * Teacher-supervised enrollment on the shared seven-pose camera (decision E4): automatic capture with the local
 * provider, manual capture with pose prompts on CARES. The teacher still confirms identity before saving.
 */
export default function EnrollmentCapture({ studentId, name, onDone, onCancel }: {
  studentId: string; name: string; onDone: () => void; onCancel: () => void;
}) {
  const { check, retry } = useEnrollmentCheck(studentId);
  const [captures, setCaptures] = useState<FaceEnrollmentCapture[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retakeIndex, setRetakeIndex] = useState<number | null>(null);
  async function save() {
    if (busy || retakeIndex !== null || captures.length !== 7 || !confirmed) return;
    setBusy(true); setError('');
    try { await enroll(studentId, captures.map(capture => capture.photo)); onDone(); }
    catch (e) { setError(apiMessage(e)); } finally { setBusy(false); }
  }
  return <section className="vision-enrollment" aria-label={`Enroll ${name}`}>
    <h3>Supervised enrollment · {name}</h3>
    <p>Check the student's identity in person. Capture one real person in good light, without a screen or printed photo.
      Direction guidance does not verify liveness or identity. All seven photos are checked again at submission.</p>
    {check.status === 'LOADING' && <p role="status">Checking the student's face-data consent…</p>}
    {check.status === 'FAILED' && <>
      <p role="alert">Could not check the student's face-data consent, so the camera stays closed. {check.message}</p>
      <button type="button" className="btn" onClick={retry}>Try again</button>
    </>}
    {check.status === 'BLOCKED' && <p role="alert">{check.message}</p>}
    {check.status === 'READY' && <>
      <RegistrationCamera captures={captures} busy={busy} retakeIndex={retakeIndex} visionProvider={check.provider}
        validationPath={`/api/vision/students/${encodeURIComponent(studentId)}/capture-check`}
        onChange={next => { setCaptures(next); setConfirmed(false); setError(''); }}
        onRetakeChange={index => { setRetakeIndex(index); setConfirmed(false); }} />
      {error && <p role="alert">{error}</p>}
      {captures.length === 7 && <>
        <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy || retakeIndex !== null} />
          I checked this student's identity and all seven live poses in person.</label>
        <button type="button" className="btn btn--primary" disabled={!confirmed || busy || retakeIndex !== null} onClick={() => void save()}>{busy ? 'Checking captures…' : 'Check and save face enrollment'}</button>
      </>}
    </>}
    <button type="button" className="btn" disabled={busy} onClick={onCancel}>Close enrollment</button>
  </section>;
}
