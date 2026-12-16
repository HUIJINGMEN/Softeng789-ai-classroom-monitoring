import { useEffect, useRef, useState } from 'react';
import Modal from '../../components/Modal';
import { apiMessage } from '../../lib/apiClient';
import {
  confirmGuardianRelationship, getSignupReview, mainGuardian, sortedGuardians,
  type GuardianCheckMethod, type GuardianView, type SelfProfile,
} from './profileApi';
import { guardianLabel, isMinor, studentIdLabel } from './profileFormModel';
import { guardianCheckLabels } from './signupReviewModel';
import './self-profile.css';

function GuardianSummary({ guardian }: { readonly guardian: GuardianView }) {
  return <li className="guardian-review__item">
    <strong>{guardianLabel(guardian.position - 1)}</strong>
    <dl>
      <dt>Name</dt><dd>{guardian.name ?? 'Not recorded'}</dd>
      <dt>Relationship</dt><dd>{guardian.relationship ?? 'Not recorded'}</dd>
      <dt>Email</dt><dd>{guardian.email}</dd>
      <dt>Phone</dt><dd>{guardian.phone}</dd>
    </dl>
    {guardian.needsCompletion && <p className="signup-guardian__prompt">The student has not yet added this guardian’s name and relationship.</p>}
  </li>;
}

export default function GuardianReview({ studentId, onClose }: { readonly studentId: string; readonly onClose: () => void }) {
  const [profile, setProfile] = useState<SelfProfile | null>(null);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [method, setMethod] = useState<GuardianCheckMethod>('ENROLMENT_RECORD');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  // The confirm controls disappear once the check is recorded, so the result is announced here.
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);
  useEffect(() => {
    let cancelled = false;
    setProfile(null); setError(''); setConfirmed(false); setNotice('');
    getSignupReview(studentId).then(value => { if (!cancelled) setProfile(value); })
      .catch(failure => { if (!cancelled) setError(apiMessage(failure)); });
    return () => { cancelled = true; };
  }, [studentId, reload]);
  const main = profile ? mainGuardian(profile) : null;
  const checks = main ? guardianCheckLabels(main) : null;
  const canConfirm = !!main?.revision && !!main.emailVerifiedAt && !!main.signupConsentedAt;
  const save = async () => {
    if (!main?.revision || !confirmed || submitting.current) return;
    submitting.current = true; setBusy(true); setError(''); setNotice('');
    try {
      setProfile(await confirmGuardianRelationship(studentId, main.revision, method)); setConfirmed(false);
      setNotice('Relationship check recorded.');
    }
    catch (failure) { setError(apiMessage(failure)); }
    finally { submitting.current = false; setBusy(false); }
  };
  return <Modal size="wide" title="Guardian details" titleId="guardian-review-title" closeDisabled={busy} onClose={onClose}
    footer={<>
      <button type="button" className="btn" disabled={busy} onClick={() => setReload(value => value + 1)}>Refresh details</button>
      <button type="button" className="btn" disabled={busy} onClick={onClose}>Close</button>
    </>}>
    {!profile && !error && <p role="status">Loading guardian details…</p>}
    {error && <p role="alert">{error}</p>}
    {profile && <div className="guardian-review">
      <h3>{profile.name}</h3>
      <p>Student ID {studentIdLabel(profile.studentNumber)}</p>
      <p>{isMinor(profile.dateOfBirth)
        ? 'Under 18: the main guardian’s email, signup permission and your relationship check are required before approval.'
        : 'Adult: guardian checks are not required for approval.'}</p>
      {profile.guardians.length === 0 ? <p>No guardian is recorded for this registration.</p>
        : <ol className="guardian-review__list">{sortedGuardians(profile).map(guardian =>
          <GuardianSummary key={guardian.position} guardian={guardian} />)}</ol>}
      {main && checks && <section className="guardian-review__checks" aria-label="Main guardian checks">
        <dl>
          <dt>Main guardian email and signup permission</dt><dd>{checks.permission}</dd>
          <dt>Independent relationship check</dt><dd>{checks.relationship}</dd>
        </dl>
        <p>Email verification is not proof of guardianship. Check independent enrolment records or complete an in-person relationship check.
          Do not rely only on a call to the newly supplied number.</p>
        {!main.relationshipConfirmedAt && <>
          <label className="field">Verification method
            <select value={method} disabled={busy} onChange={event => setMethod(event.target.value as GuardianCheckMethod)}>
              <option value="ENROLMENT_RECORD">Previously verified enrolment records</option>
              <option value="IN_PERSON">In-person relationship check</option>
            </select>
          </label>
          <label className="self-profile-check"><input type="checkbox" checked={confirmed} disabled={busy || !canConfirm}
            onChange={event => setConfirmed(event.target.checked)} />I independently checked the main guardian’s relationship to this student.</label>
          {!canConfirm && <p>The main guardian must verify their email and give signup permission first.</p>}
          <button type="button" className="btn btn--primary" disabled={busy || !confirmed || !canConfirm}
            onClick={() => void save()}>{busy ? 'Saving…' : 'Confirm guardian relationship'}</button>
        </>}
        {notice && <p role="status">{notice}</p>}
        <p>This does not approve the student account or give permission for biometric processing or camera sharing.</p>
      </section>}
    </div>}
  </Modal>;
}
