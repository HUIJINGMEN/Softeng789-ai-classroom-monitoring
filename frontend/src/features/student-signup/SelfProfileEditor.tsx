import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiMessage } from '../../lib/apiClient';
import { useWorkflowCapabilities } from '../../lib/workflowCapabilities';
import GuardianListFields from './GuardianListFields';
import ProfileFields from './ProfileFields';
import {
  getSelfProfile, mainGuardian, profileDraft, requestContactVerification, saveSelfProfile, sortedGuardians,
  type GuardianView, type SelfProfile, type VerificationPurpose,
} from './profileApi';
import { isMinor, profileIssue, studentIdLabel, type GuardianDraft, type GuardianField, type ProfileDraft } from './profileFormModel';
import { guardianCheckLabels } from './signupReviewModel';

/** Guardians loaded from the server keep their editor key, so edits can be compared with what was saved. */
function savedGuardianById(saved: SelfProfile): Map<string, GuardianView> {
  return new Map(sortedGuardians(saved).map(guardian => [`saved-${guardian.position}`, guardian]));
}

export default function SelfProfileEditor({ pending = false }: { readonly pending?: boolean }) {
  const [saved, setSaved] = useState<SelfProfile | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useRef(true);
  const submitting = useRef(false);
  const availability = useWorkflowCapabilities();
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    getSelfProfile().then(value => { if (!cancelled) { setSaved(value); setDraft(profileDraft(value)); setError(''); } })
      .catch(failure => { if (!cancelled) setError(apiMessage(failure)); });
    return () => { cancelled = true; active.current = false; };
  }, [reload]);
  const dirty = !!saved && !!draft && JSON.stringify(profileDraft(saved)) !== JSON.stringify(draft);
  const run = async (action: () => Promise<void>) => {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (failure) { if (active.current) setError(apiMessage(failure)); }
    finally { submitting.current = false; if (active.current) setBusy(false); }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!saved || !draft) return;
    const issue = profileIssue(draft, { requireBirth: pending, loginEmail: saved.loginEmail });
    if (issue) { setError(issue); return; }
    void run(async () => {
      const value = await saveSelfProfile(saved.version, draft);
      if (active.current) { setSaved(value); setDraft(profileDraft(value)); setMessage('Profile saved.'); }
    });
  };
  const send = (purpose: VerificationPurpose) => void run(async () => {
    await requestContactVerification(purpose);
    if (active.current) setMessage('Verification requested. Check the recipient’s inbox and spam folder.');
  });
  const savedById = saved ? savedGuardianById(saved) : new Map<string, GuardianView>();
  const canEdit = (guardian: GuardianDraft, field: GuardianField) =>
    pending || ((field === 'name' || field === 'relationship') && !savedById.get(guardian.id)?.[field]);
  const needsCompletion = (guardian: GuardianDraft) =>
    !!savedById.get(guardian.id)?.needsCompletion && (!guardian.name.trim() || !guardian.relationship.trim());
  const main = saved ? mainGuardian(saved) : null;
  const mainChecks = main ? guardianCheckLabels(main) : null;
  const minor = isMinor(saved?.dateOfBirth);
  const emailAvailable = !!availability.capabilities?.accountEmail;
  return <section className="self-profile-editor">
    <h2>{pending ? 'Complete your signup checks' : 'My profile'}</h2>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!saved && !error && <p role="status">Loading your profile…</p>}
    {saved && draft && <>
      <p><strong>{saved.name}</strong> · Student ID {studentIdLabel(saved.studentNumber)}</p>
      <p>Login email: {saved.loginEmail}. Contact the school to change your login identity.</p>
      {draft.guardians.some(needsCompletion) && <p className="signup-guardian__prompt" role="status">
        Some guardian details are incomplete. Add the missing names and relationships below.</p>}
      <form onSubmit={save} aria-busy={busy}>
        <fieldset className="self-profile-form" disabled={busy}>
          <ProfileFields value={draft} onChange={setDraft} birthLocked={!!saved.dateOfBirth} requireBirth={pending} />
          <GuardianListFields guardians={draft.guardians} canAddOrRemove={pending} canEdit={canEdit}
            needsCompletion={needsCompletion} onChange={guardians => setDraft({ ...draft, guardians })} />
          {!pending && <p className="self-profile-note">Contact an administrator to change other guardian details.</p>}
        </fieldset>
        <button className="btn btn--primary" type="submit" disabled={busy || !dirty}>Save profile</button>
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
            onClick={() => send('STUDENT_EMAIL')}>Verify login email</button>}
          {minor && main && !main.emailVerifiedAt && <button type="button" className="btn" disabled={busy || dirty || !emailAvailable}
            onClick={() => send('GUARDIAN_VERIFICATION')}>Send main guardian verification</button>}
        </div>
        {dirty && <p>Save your changes before requesting verification.</p>}
      </section>
    </>}
    <button type="button" className="btn" disabled={busy} onClick={() => { setMessage(''); setReload(value => value + 1); }}>
      {dirty ? 'Discard edits and reload saved profile' : 'Refresh saved profile and status'}
    </button>
  </section>;
}
