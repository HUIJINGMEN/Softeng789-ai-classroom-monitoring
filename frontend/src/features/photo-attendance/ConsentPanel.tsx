import { useEffect, useRef, useState } from 'react';
import { apiMessage } from '../../lib/apiClient';
import { getProfile, requestGuardianFaceConsent, setConsent } from './api';
import {
  WITHDRAW_HINT, WITHDRAW_LABEL, canGiveOwnConsent, consentRequest, consentStage, expiryMessage, guardianStepMessage,
  hasActiveConsent, noticeKind, withdrawalConsequence, withdrawnMessage, type NoticeKind,
} from './consentModel';
import type { FaceProfile } from './types';
import './photoAttendance.css';

const BACKUP_SENTENCE = ' We also keep an encrypted face template on the ClassLens server, used only when the laboratory'
  + ' service is unavailable. Withdrawing consent deletes it.';

function AdultNotice({ kind }: Readonly<{ kind: NoticeKind }>) {
  if (kind !== 'local') return <p>Seven supervised captures are sent to the CARES laboratory AI service, which stores enrollment
    photos under a random ClassLens reference, not your name or email. A teacher reviews attendance suggestions. ClassLens
    removes its encrypted reference after withdrawal or 30 days. The supplied laboratory API has no deletion operation;
    laboratory staff must handle remote photo deletion. Manual attendance remains available.{kind === 'cares-backup' && BACKUP_SENTENCE}</p>;
  return <p>For this adult volunteer pilot, seven supervised face captures create an encrypted face template used to suggest your identity in class photos.
    A teacher reviews each attendance mark. No emotion, fatigue or attention is inferred. Face images are processed in memory and are not saved by this feature.
    Encrypted templates expire after 30 days; candidate data expires after 30 minutes. Review audit metadata is kept for 90 days.
    You can withdraw here at any time. Contact your teacher for access, correction or privacy questions.</p>;
}

function MinorNotice({ kind }: Readonly<{ kind: NoticeKind }>) {
  return <>
    <p>You are under 18, so face attendance needs two separate consents: yours, and face-data consent from your main parent
      or guardian. The signup permission your guardian gave does not cover this.</p>
    {kind === 'local' ? <p>Seven supervised face captures create an encrypted face template used to suggest your identity in
      class photos. A teacher reviews each attendance mark. No emotion, fatigue or attention is inferred. Face images are
      processed in memory and are not saved by this feature. Encrypted templates and your consent expire after 30 days;
      candidate data expires after 30 minutes. Review audit metadata is kept for 90 days.</p>
      : <p>Seven supervised captures are sent to the CARES laboratory server, which stores the enrolment photos under a random
      ClassLens reference, not your name or email. The current connection to the laboratory has no way to delete those
      photos remotely: withdrawing stops ClassLens from using them, but the laboratory keeps its stored copy. A teacher
      reviews each attendance suggestion. No emotion, fatigue or attention is inferred. ClassLens removes its encrypted
      reference after withdrawal or 30 days.{kind === 'cares-backup' && BACKUP_SENTENCE}</p>}
    <p>You or your guardian can withdraw at any time. Contact your teacher for access, correction or privacy questions.</p>
  </>;
}

export default function ConsentPanel({ studentId }: Readonly<{ studentId: string }>) {
  const [profile, setProfile] = useState<FaceProfile | null>(null);
  const [adult, setAdult] = useState(false); const [agreed, setAgreed] = useState(false);
  const [confirmingWithdrawal, setConfirmingWithdrawal] = useState(false);
  // Hides the button only right after a withdrawal in this view; a reload offers it again (it is idempotent).
  const [withdrawn, setWithdrawn] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const running = useRef(false);
  useEffect(() => {
    let active = true;
    getProfile(studentId).then(p => { if (active) setProfile(p); }).catch(e => { if (active) setError(apiMessage(e)); });
    return () => { active = false; };
  }, [studentId]);
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (e) { setError(apiMessage(e)); } finally { running.current = false; setBusy(false); }
  }
  const giveConsent = (current: FaceProfile) => run(async () => {
    const choice = consentRequest(current, adult);
    setProfile(await setConsent(studentId, true, choice.adultConfirmed, choice.noticeVersion));
    setAdult(false); setAgreed(false); setWithdrawn(false);
  });
  const withdraw = (current: FaceProfile) => run(async () => {
    setProfile(await setConsent(studentId, false, false, current.noticeVersion));
    setConfirmingWithdrawal(false); setAdult(false); setAgreed(false); setWithdrawn(true);
    setMessage(withdrawnMessage(current));
  });
  const askGuardian = () => run(async () => {
    await requestGuardianFaceConsent();
    setMessage('We emailed your main guardian a one-time face-data consent link.');
  });
  const refresh = () => run(async () => { setProfile(await getProfile(studentId)); });

  if (!profile && !error) return null;
  const stage = profile ? consentStage(profile) : null;
  const kind = profile ? noticeKind(profile) : 'local';
  return <section className="vision-panel" aria-label="Face attendance">
    <h2>Face attendance</h2>
    <p>Face attendance is voluntary. Manual attendance is always available with the same access to classes.</p>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {profile && stage === 'ACTIVE' && <p>{profile.enrolled ? 'Face enrollment is complete.'
      : profile.minor ? 'Your consent and your guardian’s face-data consent are active. Ask your teacher to complete supervised face enrollment.'
        : 'Consent recorded. Ask your teacher to complete supervised face enrollment.'}
      {profile.expiresAt && <>{' '}{expiryMessage(profile, new Date(profile.expiresAt).toLocaleDateString())}</>}</p>}
    {stage === 'UNAVAILABLE' && <p>Photo attendance is currently disabled. Your teacher can record attendance manually.</p>}
    {stage === 'MINOR_UNAVAILABLE' && <p>Face attendance is not available for students under 18 at the moment.
      Your teacher records your attendance manually.</p>}
    {profile && stage === 'OWN_CONSENT' && <>
      {profile.minor ? <MinorNotice kind={kind} /> : <AdultNotice kind={kind} />}
      {!profile.minor && <label><input type="checkbox" checked={adult} disabled={busy}
        onChange={e => setAdult(e.target.checked)} /> I am 18 or older and participating voluntarily.</label>}
      <label><input type="checkbox" checked={agreed} disabled={busy} onChange={e => setAgreed(e.target.checked)} />
        {' '}I consent to face enrollment and teacher-reviewed photo attendance under this notice.</label>
      <button className="btn btn--primary" type="button" disabled={busy || !canGiveOwnConsent(profile, adult, agreed)}
        onClick={() => void giveConsent(profile)}>{busy ? 'Saving…' : 'Give my consent'}</button>
    </>}
    {profile && stage === 'GUARDIAN_PENDING' && <>
      <p>Your consent is recorded. Face attendance starts only after your main parent or guardian gives separate face-data
        consent and a teacher completes supervised enrollment. Your teacher records your attendance manually until then.</p>
      <p>{guardianStepMessage(profile)}</p>
      <button className="btn btn--primary" type="button" disabled={busy || !profile.guardianLinkReady}
        onClick={() => void askGuardian()}>Email my guardian a consent link</button>
      <button className="btn" type="button" disabled={busy} onClick={() => void refresh()}>Check consent status</button>
    </>}
    {/* Always offered: inactive flags do not prove that no earlier consent or face data remains. */}
    {profile && !withdrawn && <div className="vision-withdrawal">
      {confirmingWithdrawal ? <>
        <p>{withdrawalConsequence(profile)}</p>
        <button className="btn" type="button" disabled={busy} onClick={() => void withdraw(profile)}>
          {busy ? 'Updating…' : 'Withdraw and use manual attendance'}</button>
        <button className="btn" type="button" disabled={busy} onClick={() => setConfirmingWithdrawal(false)}>
          {hasActiveConsent(profile) ? 'Keep face attendance' : 'Cancel'}</button>
      </> : <>
        {!hasActiveConsent(profile) && <p>{WITHDRAW_HINT}</p>}
        <button className="btn" type="button" disabled={busy} onClick={() => setConfirmingWithdrawal(true)}>{WITHDRAW_LABEL}</button>
      </>}
    </div>}
  </section>;
}
