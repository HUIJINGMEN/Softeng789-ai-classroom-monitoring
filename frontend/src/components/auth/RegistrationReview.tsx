import './registrationFace.css';
import './registrationApproval.css';
import { useEffect, useState } from 'react';
import Modal from '../Modal';
import {
  GUARDIAN_CONFIRMATION_OPTIONS, approvalIssue, approvalReadiness, approvalRequest, faceSetupClosed, faceSetupLabel,
  guardianCheckStatus, pendingFaceSetup, photosReviewable, requestedClassesText, reviewedFaceSetup, studentIdLabel,
  type ApprovalDraft, type GuardianConfirmation, type RegistrationOptions,
} from '../../features/student-signup';
import { apiMessage } from '../../lib/apiClient';
import { listActiveClasses, type ClassSummaryApiResponse } from '../../lib/classAdminApi';
import { STUDENT_LEVEL_OPTIONS } from '../../lib/studentLevels';
import {
  getRegistrationFaceReview, getStudent, type PendingStudentApiResponse, type RegistrationFaceReview,
  type StudentApprovalRequest,
} from '../../lib/studentApi';

interface Props {
  readonly student: PendingStudentApiResponse;
  readonly busy: boolean;
  readonly error: string;
  readonly onClose: () => void;
  readonly onApprove: (approval: StudentApprovalRequest) => void;
  /** Clears an approval error, for example a 409 after the student sent new photos, once the admin reloads. */
  readonly onClearError?: () => void;
  /** The queue's face settings: a face step they cannot finish is approved with manual attendance. Null while unknown. */
  readonly faceOptions?: RegistrationOptions | null;
}

/** Latest photos for this registration; reloading drops the decision that belonged to the previous set. */
function useFaceReview(studentId: string) {
  const [review, setReview] = useState<RegistrationFaceReview | null>(null);
  const [error, setError] = useState('');
  const [load, setLoad] = useState(0);
  useEffect(() => {
    let cancelled = false;
    getRegistrationFaceReview(studentId)
      .then(value => { if (!cancelled) setReview(value); })
      .catch(failure => { if (!cancelled) setError(apiMessage(failure)); });
    return () => { cancelled = true; };
  }, [studentId, load]);
  const reload = () => { setReview(null); setError(''); setLoad(count => count + 1); };
  return { review, error, loading: !review && !error, reload };
}

/**
 * Active classes and the account's current Level and classes. Approval keeps only the chosen classes, so a failed
 * lookup must block approval: treating it as "no classes" could withdraw classes the school had already assigned.
 */
function useApprovalChoices(studentId: string) {
  const [classes, setClasses] = useState<ClassSummaryApiResponse[] | null>(null);
  const [classesError, setClassesError] = useState('');
  const [prefill, setPrefill] = useState<{ level: string; classIds: string[] } | null>(null);
  const [prefillError, setPrefillError] = useState('');
  const [load, setLoad] = useState(0);
  useEffect(() => {
    let cancelled = false;
    listActiveClasses()
      .then(value => { if (!cancelled) setClasses(value); })
      .catch(failure => { if (!cancelled) setClassesError(apiMessage(failure)); });
    getStudent(studentId)
      .then(value => { if (!cancelled) setPrefill({ level: value.level ?? 'UNSET', classIds: value.courseOfferingIds ?? [] }); })
      .catch(failure => { if (!cancelled) setPrefillError(apiMessage(failure)); });
    return () => { cancelled = true; };
  }, [studentId, load]);
  const reload = () => {
    setClasses(null); setClassesError(''); setPrefill(null); setPrefillError(''); setLoad(count => count + 1);
  };
  return { classes, classesError, prefill, prefillError, reload };
}

/** One-step approval (contract 8): Level, classes, the guardian check and the face-photo decision go together. */
export default function RegistrationReview({ student, busy, error, onClose, onApprove, onClearError, faceOptions = null }: Props) {
  const photos = useFaceReview(student.id);
  const choices = useApprovalChoices(student.id);
  const { classes, classesError, prefill, prefillError } = choices;
  const [level, setLevel] = useState<string | null>(null);
  const [classIds, setClassIds] = useState<string[] | null>(null);
  const [guardianConfirmation, setGuardianConfirmation] = useState<GuardianConfirmation | ''>('EMAIL_ATTESTATION');
  const [photoDecision, setPhotoDecision] = useState<'APPROVE' | 'MANUAL' | null>(null);
  // The confirmation covers one set of values; any change, including starting values that load late, needs a new tick.
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null);

  const chosenLevel = level ?? prefill?.level ?? 'UNSET';
  const activeIds = new Set(classes?.map(klass => klass.id));
  // Only active classes can be chosen; a prefilled class that has ended is left out.
  const chosenClasses = (classIds ?? prefill?.classIds ?? []).filter(id => activeIds.has(id));
  // The queue row may predate photos sent since; the review loaded here is the latest state.
  const faceSetup = reviewedFaceSetup(pendingFaceSetup(student), photos.review);
  const readiness = approvalReadiness(student, faceOptions);
  const faceClosed = faceSetupClosed(faceSetup, faceOptions);
  const guardianRequired = student.guardianCheck?.required === true;
  const photoRevision = photos.review?.photoRevision ?? null;
  const currentKey = JSON.stringify([chosenLevel, [...chosenClasses].sort((left, right) => left.localeCompare(right)), guardianRequired ? guardianConfirmation : null,
    faceSetup, photoDecision, photoRevision]);
  const confirmed = confirmedFor === currentKey;
  const draft: ApprovalDraft = {
    identityConfirmed: confirmed, level: chosenLevel, classOfferingIds: chosenClasses, guardianRequired,
    guardianConfirmation, faceSetup, photoDecision,
    // A malformed photo list counts as none; the photo state above already reads it as unknown.
    photoCount: photos.review?.state === 'PENDING' && Array.isArray(photos.review.photos) ? photos.review.photos.length : 0,
    photoRevision,
  };
  const reviewable = photosReviewable(draft);
  // Never let an approval race the photo load: a missing decision would erase photos the admin has not seen.
  const issue = !readiness.ready ? readiness.label
    : photos.loading ? 'Loading the face photos…'
    : photos.error ? 'Could not load the face photos. Reload them before approving.'
    : prefillError ? 'Could not load the student’s current level and classes. Reload them before approving.'
    : classesError ? 'Could not load the classes. Reload them before approving.'
    : !classes || !prefill ? 'Loading classes…'
    : approvalIssue(draft);
  // Every change to a choice needs a new tick, even one back to the values that were ticked.
  const changed = () => setConfirmedFor(null);
  const toggleClass = (id: string, on: boolean) => {
    changed();
    setClassIds(on ? [...chosenClasses.filter(value => value !== id), id] : chosenClasses.filter(value => value !== id));
  };
  // A decision belongs to one photo set, and the confirmation covers that decision, so a reload clears both.
  const reloadPhotos = () => { onClearError?.(); setPhotoDecision(null); setConfirmedFor(null); photos.reload(); };

  return <Modal size="wide" closeDisabled={busy} title={`Review ${student.fullName}`} titleId="registration-review-title"
    onClose={() => { if (!busy) onClose(); }}
    footer={<>
      {issue && <span className="registration-approval__issue" role="status">{issue}</span>}
      <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
      <button className="btn btn--primary" disabled={busy || !!issue} onClick={() => onApprove(approvalRequest(draft))}>
        {busy ? 'Approving…' : 'Approve registration'}</button>
    </>}>
    <div className="registration-review-body">
      <p>Student ID: {studentIdLabel(student.studentNumber)} · {student.universityEmail}</p>
      <p role="status">{guardianCheckStatus(student.guardianCheck).label}</p>
      <p>Face attendance: {faceSetupLabel(faceSetup, faceClosed)}</p>
      <p>{`Requested classes: ${requestedClassesText(student.requestedClasses) || 'none'}`}</p>

      <label className="field">Level{' '}
        <select value={chosenLevel} disabled={busy || !prefill} onChange={event => { changed(); setLevel(event.target.value); }}>
          {STUDENT_LEVEL_OPTIONS.map(option => <option key={option.value} value={option.value}
            disabled={option.value === 'UNSET'}>{option.value === 'UNSET' ? 'Choose a level' : option.label}</option>)}
        </select>
      </label>

      <ClassChoices classes={classes} error={classesError} chosen={chosenClasses} busy={busy || !prefill} onToggle={toggleClass} />
      {prefillError && <p role="alert">Could not load the student’s current level and classes: {prefillError}</p>}
      {(prefillError || classesError) && <p className="registration-approval__reload">
        <button type="button" className="btn btn--sm" disabled={busy} onClick={choices.reload}>Reload level and classes</button></p>}

      {guardianRequired && <label className="field">Guardian check{' '}
        <select value={guardianConfirmation} disabled={busy}
          onChange={event => { changed(); setGuardianConfirmation(event.target.value as GuardianConfirmation); }}>
          {GUARDIAN_CONFIRMATION_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <small>Call the guardian if anything looks unusual, for example a guardian email that looks like the student’s own.</small>
      </label>}

      <FacePhotos review={photos.review} loading={photos.loading} faceSetup={faceSetup} reviewable={reviewable} closed={faceClosed}
        decision={photoDecision} onDecision={value => { changed(); setPhotoDecision(value); }} busy={busy} />
      {!photos.loading && (faceSetup === 'PHOTOS_PENDING' || faceSetup === 'UNKNOWN' || !!photos.error) && <p className="registration-approval__reload">
        <button type="button" className="btn btn--sm" disabled={busy} onClick={reloadPhotos}>Reload photos</button></p>}

      <label className="registration-approval__confirm"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={event => setConfirmedFor(event.target.checked ? currentKey : null)} />{' '}
        I checked this student’s identity, level and classes{reviewable ? ', and decided on the face photos' : ''}.</label>
      {(photos.error || error) && <p role="alert">{photos.error || error}</p>}
    </div>
  </Modal>;
}

function ClassChoices({ classes, error, chosen, busy, onToggle }: {
  readonly classes: ClassSummaryApiResponse[] | null; readonly error: string; readonly chosen: readonly string[];
  readonly busy: boolean; readonly onToggle: (id: string, on: boolean) => void;
}) {
  return <fieldset className="registration-approval__classes" disabled={busy}>
    <legend>Classes (choose at least one)</legend>
    {classes === null && !error && <p role="status">Loading classes…</p>}
    {error && <p role="alert">{error}</p>}
    {classes?.length === 0 && <p>No active classes. Create a class before approving.</p>}
    {classes?.map(klass => <label key={klass.id}>
      <input type="checkbox" checked={chosen.includes(klass.id)} onChange={event => onToggle(klass.id, event.target.checked)} />
      {klass.courseCode} · {klass.offeringCode} · {klass.academicTerm}</label>)}
  </fieldset>;
}

function FacePhotos({ review, loading, faceSetup, reviewable, closed, decision, onDecision, busy }: {
  readonly review: RegistrationFaceReview | null; readonly loading: boolean; readonly faceSetup: string;
  readonly reviewable: boolean; readonly closed: boolean; readonly decision: 'APPROVE' | 'MANUAL' | null;
  readonly onDecision: (value: 'APPROVE' | 'MANUAL') => void; readonly busy: boolean;
}) {
  if (loading) return <p role="status">Loading the face photos…</p>;
  if (!review) return null;
  if (faceSetup === 'UNKNOWN') return <p role="alert">The face photos could not be checked: the set is incomplete or its
    state is unknown. Reload the photos before approving.</p>;
  if (!reviewable) {
    if (closed) return <p>Face attendance is not available with the current settings, so no photos can be taken for
      this registration now. Approving uses manual attendance; the student can ask about face attendance later.</p>;
    if (faceSetup === 'PHOTOS_PENDING' || faceSetup === 'PHOTOS_EXPIRED') return <p role="alert">The face photos are no
      longer available. Approving uses manual attendance; the student can choose face attendance later.</p>;
    if (faceSetup === 'AWAITING_GUARDIAN' || faceSetup === 'READY_TO_CAPTURE') return <p>No face photos yet. Approving
      now uses manual attendance, or wait for the student to send their photos.</p>;
    return null;
  }
  return <fieldset className="registration-approval__photos" disabled={busy}>
    <legend>Face photos</legend>
    <p>Check all seven photos against the student. Image consistency is not proof of identity or live presence.
      Photos available until {review.expiresAt && new Date(review.expiresAt).toLocaleString()}.</p>
    <p>Approval applies only to these photos. If the student sends new ones, reload and check them again.</p>
    <div className="registration-face-captures">{review.photos.map((photo, index) =>
      <figure key={index}><img src={photo} alt={`Registration capture ${index + 1}`} /></figure>)}</div>
    <label><input type="radio" name="face-photo-decision" checked={decision === 'APPROVE'}
      onChange={() => onDecision('APPROVE')} /> The photos match this student — turn on face attendance</label>
    <label><input type="radio" name="face-photo-decision" checked={decision === 'MANUAL'}
      onChange={() => onDecision('MANUAL')} /> Do not use these photos — approve with manual attendance and delete them</label>
  </fieldset>;
}
