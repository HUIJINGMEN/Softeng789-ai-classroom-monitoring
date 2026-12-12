import { useRef, useState, type FormEvent } from 'react';
import { apiMessage } from '../../lib/apiClient';
import { confirmGuardianFaceConsent, confirmGuardianFaceWithdrawal, type AccountLinkDetails } from './api';
import {
  CONSENT_DONE, WITHDRAWAL_DONE, WITHDRAWAL_NOTICE, consentNotice, guardianFaceProvider,
} from './guardianFaceModel';
import './account-access.css';

/** One-time guardian page for face-data consent or withdrawal. Signup permission is never sent from here. */
export default function GuardianFaceLink({ token, details }: Readonly<{ token: string; details: AccountLinkDetails }>) {
  const withdrawal = details.purpose === 'GUARDIAN_FACE_WITHDRAWAL';
  const noticeVersion = details.noticeVersion ?? '';
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!agreed || !noticeVersion || submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      await (withdrawal ? confirmGuardianFaceWithdrawal : confirmGuardianFaceConsent)(token, noticeVersion);
      setDone(true);
    } catch (failure) { setError(apiMessage(failure)); }
    finally { submitting.current = false; setBusy(false); }
  }
  const students = details.studentNames ?? [];
  return <form className="auth-card account-access" onSubmit={submit} aria-busy={busy}>
    <h1 className="auth-card__title">{withdrawal ? 'Withdraw face-data consent' : 'Guardian face-data consent'}</h1>
    {done ? <p role="status">{withdrawal ? WITHDRAWAL_DONE : CONSENT_DONE}</p> : <>
      {withdrawal ? <>
        <p>This withdrawal applies to every student who lists your email as a parent or guardian:</p>
        <ul className="guardian-face__students">{students.map((name, index) => <li key={`${index}-${name}`}>{name}</li>)}</ul>
        <p>{WITHDRAWAL_NOTICE}</p>
      </> : <>
        <p>Student: <strong>{details.studentName}</strong></p>
        <p>You are listed as this student’s main parent or guardian. The student is under 18, so face attendance needs your
          separate consent as well as theirs.</p>
        {consentNotice(guardianFaceProvider(details)).map(text => <p key={text}>{text}</p>)}
      </>}
      <p>Contact the school for access, correction or privacy questions, or if a student is unfamiliar.</p>
      {!noticeVersion && <p role="alert">This link is missing its notice version. Request a new link or contact the school.</p>}
      <label className="activation-assistance__confirmation"><input type="checkbox" required checked={agreed} disabled={busy}
        onChange={event => setAgreed(event.target.checked)} />{withdrawal
        ? 'I withdraw face-data consent for every student listed above and request manual attendance.'
        : 'I am this student’s parent or guardian, I have read this notice, and I consent to their face enrollment and teacher-reviewed photo attendance.'}</label>
      {error && <p role="alert">{error}</p>}
      <button className="btn btn--primary" type="submit" disabled={busy || !agreed || !noticeVersion}>
        {busy ? 'Recording…' : withdrawal ? 'Withdraw and use manual attendance' : 'Give face-data consent'}</button>
    </>}
  </form>;
}
