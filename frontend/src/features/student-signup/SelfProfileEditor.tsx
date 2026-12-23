import { useEffect, useRef, useState, type FormEvent } from 'react';
import ContactPolicyContent from '../../components/auth/ContactPolicyContent';
import { apiMessage } from '../../lib/apiClient';
import { getRegistrationAttendance } from '../../lib/studentApi';
import { useWorkflowCapabilities } from '../../lib/workflowCapabilities';
import GuardianListFields from './GuardianListFields';
import ProfileFields from './ProfileFields';
import {
  getSelfProfile, mainGuardian, profileDraft, requestContactVerification, saveSelfProfile, sortedGuardians,
  type GuardianView, type SelfProfile, type VerificationPurpose,
} from './profileApi';
import {
  contactPolicyNeeded, isMinor, mainGuardianReset, profileIssue, studentIdLabel, type GuardianDraft, type ProfileDraft,
} from './profileFormModel';
import { pendingFaceSetup, type FaceSetup } from './signupConsentModel';
import { guardianCheckLabels } from './signupReviewModel';

/** Guardians loaded from the server keep their editor key, so edits can be compared with what was saved. */
function savedGuardianById(saved: SelfProfile): Map<string, GuardianView> {
  return new Map(sortedGuardians(saved).map(guardian => [`saved-${guardian.position}`, guardian]));
}

/** Names the main guardian's recorded checks that saving this draft would clear; empty when nothing is lost. */
export function mainGuardianNotice(main: GuardianView | null, draft: ProfileDraft, minor: boolean): string {
  if (!main) return '';
  const reset = mainGuardianReset(main, draft.guardians[0]);
  const resend = minor ? ' Send the main guardian verification again after saving.' : '';
  if (reset === 'all' && (main.emailVerifiedAt || main.signupConsentedAt || main.relationshipConfirmedAt))
    return 'Saving a new email for the main guardian clears their email check, signup permission and the school’s relationship confirmation.'
      + resend;
  if (reset === 'relationship' && main.relationshipConfirmedAt)
    return 'Saving a new name or relationship for the main guardian clears the school’s relationship confirmation.';
  // Any change that clears something also replaces the guardian's revision, so an unused verification link stops working.
  if (reset !== 'none' && minor && !main.emailVerifiedAt)
    return 'A verification email already sent to the main guardian stops working after this change.' + resend;
  return '';
}

/** Face setups that exist only after the main guardian agreed, so they count as the guardian having acted. */
const GUARDIAN_ACTED_SETUPS: readonly string[] = ['READY_TO_CAPTURE', 'PHOTOS_PENDING', 'PHOTOS_EXPIRED'];

export type MainGuardianFaceImpact = 'NONE' | 'KEEPS' | 'ENDS' | 'MAY_END';

/**
 * Contract 10: a pending minor on the face path who replaces the main guardian's email, name or relationship keeps
 * their own face consent only while that guardian has not acted. Once the guardian verified, agreed or photos are
 * waiting, the save ends face consent for this signup for good. `setup` is null outside a pending registration and
 * UNKNOWN while its status is loading or could not be read; then the student is always warned and must acknowledge,
 * because the saved guardian fields alone cannot show whether the guardian acted (terms, a grant or photos).
 */
export function mainGuardianFaceImpact(main: GuardianView | null, draft: ProfileDraft, minor: boolean,
  setup: FaceSetup | 'UNKNOWN' | null): MainGuardianFaceImpact {
  if (!main || !minor || setup === null || setup === 'NONE') return 'NONE';
  if (mainGuardianReset(main, draft.guardians[0]) === 'none') return 'NONE';
  if (setup === 'UNKNOWN') return 'MAY_END';
  const acted = !!main.emailVerifiedAt || !!main.signupConsentedAt || GUARDIAN_ACTED_SETUPS.includes(setup);
  return acted ? 'ENDS' : 'KEEPS';
}

const FACE_IMPACT_TEXT: Record<Exclude<MainGuardianFaceImpact, 'NONE'>, string> = {
  KEEPS: 'Your own face consent for this signup stays, because your main guardian has not responded yet. They need '
    + 'the new verification email to agree before you can take face photos.',
  ENDS: 'Your main guardian has already responded to this signup. Saving a new email, name or relationship for them '
    + 'permanently ends your face consent for this signup, deletes any face photos waiting for the school and switches '
    + 'your registration to manual attendance. Face attendance cannot be turned back on before approval; you can ask '
    + 'about it after approval.',
  MAY_END: 'Your face attendance status could not be read. If your signup uses face attendance and your main guardian '
    + 'has already responded, saving a new email, name or relationship for them permanently ends your face consent for '
    + 'this signup, deletes any face photos waiting for the school and switches your registration to manual attendance.',
};

interface Props {
  readonly pending?: boolean;
  /** Changes when the pending registration changed elsewhere on the page, so the face status is read again. */
  readonly statusKey?: number;
  /** Called after a save, so the page can read the registration status again and react to a new main guardian. */
  readonly onSaved?: (change: ProfileSaveChange) => void;
}

/** What a save changed that other parts of the pending page must act on at once. */
export interface ProfileSaveChange {
  /** The main guardian's revision changed (new email, or a changed recorded name or relationship). */
  readonly mainGuardianChanged: boolean;
}

const EMAIL_REQUESTED: Record<VerificationPurpose, string> = {
  STUDENT_EMAIL: 'Verification email requested. Check your inbox and spam folder.',
  GUARDIAN_VERIFICATION: 'Verification email requested. Ask your guardian to check their inbox and spam folder.',
};

export default function SelfProfileEditor({ pending = false, statusKey = 0, onSaved }: Props) {
  const [saved, setSaved] = useState<SelfProfile | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [faceSetup, setFaceSetup] = useState<FaceSetup | 'UNKNOWN' | null>(pending ? 'UNKNOWN' : null);
  // The acknowledgement covers the exact main guardian draft it was given for.
  const [faceLossAckFor, setFaceLossAckFor] = useState<string | null>(null);
  // The action in flight, so only the button that was pressed says what is happening.
  const [action, setAction] = useState<'save' | VerificationPurpose | null>(null);
  // The control the last result belongs to, so the result is shown beside it; load errors stay at the top.
  const [outcomeFor, setOutcomeFor] = useState<'save' | 'email' | null>(null);
  const active = useRef(true);
  const submitting = useRef(false);
  const availability = useWorkflowCapabilities();
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    getSelfProfile().then(value => {
      if (!cancelled) {
        setSaved(value); setDraft(profileDraft(value)); setPolicyAccepted(false); setFaceLossAckFor(null); setError('');
      }
    }).catch(failure => { if (!cancelled) setError(apiMessage(failure)); });
    return () => { cancelled = true; active.current = false; };
  }, [reload]);
  const studentId = saved?.id;
  const savedVersion = saved?.version;
  useEffect(() => {
    if (!pending || !studentId) return;
    let cancelled = false;
    getRegistrationAttendance(studentId)
      .then(summary => { if (!cancelled) setFaceSetup(pendingFaceSetup(summary)); })
      // The registration panel shows the failure; here an unread status keeps the conditional face warning.
      .catch(() => { if (!cancelled) setFaceSetup('UNKNOWN'); });
    return () => { cancelled = true; };
  }, [pending, studentId, savedVersion, reload, statusKey]);
  const dirty = !!saved && !!draft && JSON.stringify(profileDraft(saved)) !== JSON.stringify(draft);
  const policyNeeded = !!saved && !!draft && contactPolicyNeeded(sortedGuardians(saved), draft.guardians);
  const main = saved ? mainGuardian(saved) : null;
  const minor = isMinor(saved?.dateOfBirth);
  const faceImpact = draft && pending ? mainGuardianFaceImpact(main, draft, minor, faceSetup) : 'NONE';
  const faceLossKey = draft ? JSON.stringify(draft.guardians[0] ?? null) : '';
  const faceLossNeedsAck = faceImpact === 'ENDS' || faceImpact === 'MAY_END';
  const faceLossAcknowledged = faceLossAckFor === faceLossKey;
  const run = async (kind: 'save' | VerificationPurpose, work: () => Promise<void>) => {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setAction(kind); setOutcomeFor(kind === 'save' ? 'save' : 'email');
    setError(''); setMessage('');
    try { await work(); } catch (failure) { if (active.current) setError(apiMessage(failure)); }
    finally { submitting.current = false; if (active.current) { setBusy(false); setAction(null); } }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!saved || !draft) return;
    const blocked = (reason: string) => { setOutcomeFor('save'); setMessage(''); setError(reason); };
    const issue = profileIssue(draft, { requireBirth: pending, loginEmail: saved.loginEmail });
    if (issue) { blocked(issue); return; }
    if (policyNeeded && !policyAccepted) { blocked('Accept the contact information policy to save new guardian details.'); return; }
    if (faceLossNeedsAck && !faceLossAcknowledged) {
      blocked('Confirm that you understand this change ends face attendance for this signup.'); return;
    }
    void run('save', async () => {
      const value = await saveSelfProfile(saved.version, draft, policyNeeded);
      if (!active.current) return;
      setSaved(value); setDraft(profileDraft(value)); setPolicyAccepted(false); setFaceLossAckFor(null);
      setMessage('Profile saved.');
      // A secondary guardian change keeps the main guardian's revision, so it never closes the camera.
      onSaved?.({ mainGuardianChanged: (mainGuardian(saved)?.revision ?? null) !== (mainGuardian(value)?.revision ?? null) });
    });
  };
  const send = (purpose: VerificationPurpose) => void run(purpose, async () => {
    await requestContactVerification(purpose);
    // The server only accepts the request (202), so the notice never says the email was delivered.
    if (active.current) setMessage(EMAIL_REQUESTED[purpose]);
  });
  const outcome = (group: 'save' | 'email') => outcomeFor === group
    && (error ? <p role="alert">{error}</p> : message ? <p role="status">{message}</p> : null);
  const savedById = saved ? savedGuardianById(saved) : new Map<string, GuardianView>();
  const needsCompletion = (guardian: GuardianDraft) =>
    !!savedById.get(guardian.id)?.needsCompletion && (!guardian.name.trim() || !guardian.relationship.trim());
  const mainChecks = main ? guardianCheckLabels(main) : null;
  const notice = draft ? mainGuardianNotice(main, draft, minor) : '';
  const emailAvailable = !!availability.capabilities?.accountEmail;
  return <section className="self-profile-editor">
    <h2>{pending ? 'Complete your signup checks' : 'My profile'}</h2>
    {error && outcomeFor === null && <p role="alert">{error}</p>}
    {!saved && !error && <p role="status">Loading your profile…</p>}
    {saved && draft && <>
      <p><strong>{saved.name}</strong> · Student ID {studentIdLabel(saved.studentNumber)}</p>
      <p>Login email: {saved.loginEmail}. Contact the school to change your login identity.</p>
      {draft.guardians.some(needsCompletion) && <p className="signup-guardian__prompt" role="status">
        Some guardian details are incomplete. Add the missing names and relationships below.</p>}
      <form onSubmit={save} aria-busy={busy}>
        <fieldset className="self-profile-form" disabled={busy}>
          <ProfileFields value={draft} onChange={setDraft} birthLocked={!!saved.dateOfBirth} requireBirth={pending} />
          <GuardianListFields guardians={draft.guardians} needsCompletion={needsCompletion}
            onChange={guardians => setDraft({ ...draft, guardians })} />
          {notice && <p className="signup-guardian__prompt">{notice}</p>}
          {faceImpact !== 'NONE' && <p className="signup-guardian__prompt">
            {faceLossNeedsAck ? <strong>{FACE_IMPACT_TEXT[faceImpact]}</strong> : FACE_IMPACT_TEXT[faceImpact]}</p>}
          {faceLossNeedsAck && <label className="self-profile-check">
            <input type="checkbox" name="faceLossAcknowledged" checked={faceLossAcknowledged}
              onChange={event => setFaceLossAckFor(event.target.checked ? faceLossKey : null)} />
            <span>I understand that saving ends face attendance for this signup and deletes any face photos waiting for
              the school.</span>
          </label>}
          {policyNeeded && <div className="self-profile-policy">
            <label className="self-profile-check">
              <input type="checkbox" checked={policyAccepted} onChange={event => setPolicyAccepted(event.target.checked)} />
              <span>I confirm these guardian details are accurate and accept the contact information policy.</span>
            </label>
            <details className="self-profile-policy__text">
              <summary>Read the contact information policy</summary>
              <ContactPolicyContent />
            </details>
          </div>}
        </fieldset>
        <button className="btn btn--primary" type="submit" disabled={busy || !dirty}>
          {action === 'save' ? 'Saving…' : 'Save profile'}</button>
        {outcome('save')}
      </form>
      <section className="self-profile-status" aria-label="Verification status">
        <p>Login email: {saved.emailVerifiedAt ? 'Verified' : 'Not verified'}</p>
        {minor && mainChecks && <>
          <p>Main guardian email and signup permission: {mainChecks.permission}</p>
          <p>Main guardian relationship: {mainChecks.relationship}</p>
        </>}
        {pending && <p>Verification does not approve your account. An administrator reviews your registration.</p>}
        {availability.capabilities?.accountEmail === false && <p>Verification email is unavailable in this environment. Contact the school. No verification email has been sent.</p>}
        {availability.error && <p role="alert">{availability.error}</p>}
        <div className="self-profile-actions">
          {!saved.emailVerifiedAt && <button type="button" className="btn" disabled={busy || dirty || !emailAvailable}
            onClick={() => send('STUDENT_EMAIL')}>{action === 'STUDENT_EMAIL' ? 'Requesting email…' : 'Verify login email'}</button>}
          {minor && main && !main.emailVerifiedAt && <button type="button" className="btn" disabled={busy || dirty || !emailAvailable}
            onClick={() => send('GUARDIAN_VERIFICATION')}>
            {action === 'GUARDIAN_VERIFICATION' ? 'Requesting email…' : 'Send main guardian verification'}</button>}
        </div>
        {outcome('email')}
        {dirty && <p>Save your changes before requesting verification.</p>}
      </section>
    </>}
    <button type="button" className="btn" disabled={busy}
      onClick={() => { setMessage(''); setOutcomeFor(null); setReload(value => value + 1); }}>
      {dirty ? 'Discard edits and reload saved profile' : 'Refresh saved profile and status'}
    </button>
  </section>;
}
