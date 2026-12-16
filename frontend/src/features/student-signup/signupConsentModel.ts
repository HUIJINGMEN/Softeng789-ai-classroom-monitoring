/** Phase 4D signup contract: policy acceptance, the face path at signup, pending capture and one-step approval. */

/** GET /api/auth/registration-options. The 4D fields are optional so an older server fails closed. */
export interface RegistrationOptions {
  readonly faceEnabled: boolean;
  readonly noticeVersion: string;
  readonly provider?: 'cares' | 'local' | 'openvino';
  readonly localBackup?: boolean;
  readonly termsVersion?: string;
  readonly privacyVersion?: string;
  readonly minorFaceEnabled?: boolean;
  /** The 4C minor notice for the current provider. */
  readonly minorNoticeVersion?: string;
}

export const NO_REGISTRATION_OPTIONS: RegistrationOptions = { faceEnabled: false, noticeVersion: '' };

/** Both versions must come from the server before a signup or a guardian visit can record acceptance. */
export function policyVersions(options?: Partial<RegistrationOptions> | null) {
  const termsVersion = options?.termsVersion ?? '';
  const privacyVersion = options?.privacyVersion ?? '';
  return termsVersion && privacyVersion ? { termsVersion, privacyVersion } : null;
}

export type SignupAttendance = 'FACE' | 'FACE_LATER' | 'MANUAL';

/**
 * Whether a student under 18 may choose face attendance at signup. The server's `minorFaceEnabled` already reflects
 * the minor flag and the provider; face registration must also be available, and OpenVINO is adults-only (S4).
 */
export function minorFaceAvailable(options: RegistrationOptions) {
  return options.minorFaceEnabled === true && options.faceEnabled && options.provider !== 'openvino';
}

/**
 * The attendance modes a signup may send, first one the default (sync decisions S1-S4, 2026-12-16). New signups and
 * school-account claims are alike: an adult chooses face photos or manual attendance; a student under 18 uses manual
 * attendance and, only where the minor face path is available, may choose face attendance with photos later.
 */
export function signupAttendanceModes(minor: boolean, minorFaceAllowed: boolean): readonly SignupAttendance[] {
  if (!minor) return ['FACE', 'MANUAL'];
  return minorFaceAllowed ? ['MANUAL', 'FACE_LATER'] : ['MANUAL'];
}

/** A chosen mode that the current age or link no longer allows falls back to the first allowed one. */
export function signupAttendance(chosen: SignupAttendance | null, modes: readonly SignupAttendance[]): SignupAttendance {
  return chosen && modes.includes(chosen) ? chosen : modes[0];
}

/** The notice the student's own consent is given under, or '' when the server has not supplied it. */
export function signupNotice(mode: SignupAttendance, options: RegistrationOptions): string {
  if (mode === 'FACE') return options.noticeVersion;
  if (mode === 'FACE_LATER') return options.minorNoticeVersion ?? '';
  return '';
}

/** Face fields of POST /api/auth/register/student. Manual attendance sends no consent and no notice. */
export function signupFaceFields(mode: SignupAttendance, faceConsent: boolean, options: RegistrationOptions) {
  if (mode === 'MANUAL') return { attendanceMode: mode, consentGiven: false, adultConfirmed: false };
  return {
    attendanceMode: mode, consentGiven: faceConsent, adultConfirmed: mode === 'FACE' && faceConsent,
    noticeVersion: signupNotice(mode, options),
  };
}

/** The first reason the face part of a signup cannot be sent yet, or '' when it can. */
export function signupFaceIssue(mode: SignupAttendance, faceConsent: boolean, options: RegistrationOptions): string {
  if (mode === 'MANUAL') return '';
  if (mode === 'FACE' && !options.faceEnabled)
    return 'AI face registration is currently unavailable. Try again later, or use manual attendance.';
  if (mode === 'FACE_LATER' && !minorFaceAvailable(options))
    return 'Face attendance is not available for students under 18 right now. Use manual attendance.';
  if (!signupNotice(mode, options)) return 'Face registration details are still loading. Try again in a moment.';
  if (!faceConsent) return mode === 'FACE'
    ? 'Read and accept the face recognition policy before continuing.'
    : 'Read and accept the face-data notice for students under 18 before continuing.';
  return '';
}

export const FACE_SETUPS = ['NONE', 'AWAITING_GUARDIAN', 'READY_TO_CAPTURE', 'PHOTOS_PENDING', 'PHOTOS_EXPIRED'] as const;
export type FaceSetup = typeof FACE_SETUPS[number];

/** GET /api/auth/students/{id}/registration-attendance (contract 4). */
export interface RegistrationAttendance {
  readonly attendanceMode?: string;
  readonly faceReviewState?: string;
  readonly captureAllowed?: boolean;
  readonly faceSetup?: string;
}

/** Prefer the server's faceSetup; an older response falls back to the registration mode. Unknown fails closed. */
export function pendingFaceSetup(summary?: RegistrationAttendance | null): FaceSetup | 'UNKNOWN' {
  if (!summary) return 'UNKNOWN';
  if (summary.faceSetup !== undefined)
    return (FACE_SETUPS as readonly string[]).includes(summary.faceSetup) ? summary.faceSetup as FaceSetup : 'UNKNOWN';
  if (summary.attendanceMode === 'MANUAL') return 'NONE';
  if (summary.attendanceMode === 'FACE_LATER') return 'AWAITING_GUARDIAN';
  if (summary.attendanceMode === 'FACE')
    return summary.faceReviewState === 'PENDING' ? 'PHOTOS_PENDING' : summary.faceReviewState === 'EXPIRED' ? 'PHOTOS_EXPIRED' : 'UNKNOWN';
  return 'UNKNOWN';
}

const CAPTURE_SETUPS: readonly string[] = ['READY_TO_CAPTURE', 'PHOTOS_PENDING', 'PHOTOS_EXPIRED'];

/**
 * Notice version for a pending student's own capture, or '' when the camera must stay off. The server's
 * `captureAllowed` decides; a minor also needs the minor flag and notice, an adult the adult notice.
 */
export function pendingCaptureNotice(options: RegistrationOptions | null | undefined,
  summary: RegistrationAttendance | null | undefined, minor: boolean): string {
  if (!options?.faceEnabled || summary?.captureAllowed !== true || !CAPTURE_SETUPS.includes(pendingFaceSetup(summary))) return '';
  if (!minor) return options.noticeVersion;
  return minorFaceAvailable(options) ? options.minorNoticeVersion ?? '' : '';
}

/** A registration photo set is complete only with one photo for each of the seven poses. */
export const REGISTRATION_PHOTO_COUNT = 7;

/** The response is untrusted: only an array of exactly seven image strings is a reviewable set. */
export function completePhotoSet(photos: unknown): photos is string[] {
  return Array.isArray(photos) && photos.length === REGISTRATION_PHOTO_COUNT && photos.every(photo => typeof photo === 'string');
}

/** Face row states that are decided, so they need no photo decision (the server's summary reads them as manual). */
const DECIDED_FACE_STATES: readonly string[] = ['APPROVED', 'REJECTED'];

/**
 * The approval dialog's photo state from the latest review, which wins over the queue row: photos sent, removed or
 * expired after the queue loaded change the decision. Only the guardian wait states come from the queue, because the
 * review does not carry consent. An incomplete photo set or a state this client does not know is UNKNOWN, which
 * blocks approval, so a missing decision can never delete photos the admin has not seen.
 */
export function reviewedFaceSetup(listed: FaceSetup | 'UNKNOWN',
  review?: { attendanceMode?: string; state?: string; photos?: unknown } | null): FaceSetup | 'UNKNOWN' {
  if (!review) return listed;
  if (review.attendanceMode === 'MANUAL') return 'NONE';
  if (review.attendanceMode === 'FACE') {
    if (review.state === 'PENDING') return completePhotoSet(review.photos) ? 'PHOTOS_PENDING' : 'UNKNOWN';
    if (review.state === 'EXPIRED') return 'PHOTOS_EXPIRED';
    return review.state !== undefined && DECIDED_FACE_STATES.includes(review.state) ? 'NONE' : 'UNKNOWN';
  }
  // A minor's row stays FACE_LATER and PENDING until the first submission turns it into FACE.
  if (review.attendanceMode === 'FACE_LATER' && review.state === 'PENDING')
    return listed === 'AWAITING_GUARDIAN' || listed === 'READY_TO_CAPTURE' ? listed : 'UNKNOWN';
  return 'UNKNOWN';
}

/** Admin queue sort order: decisions needed first, unknown last. */
export function faceSetupRank(setup: FaceSetup | 'UNKNOWN') {
  const rank = (['PHOTOS_PENDING', 'PHOTOS_EXPIRED', 'READY_TO_CAPTURE', 'AWAITING_GUARDIAN', 'NONE'] as string[]).indexOf(setup);
  return rank === -1 ? 99 : rank;
}

/**
 * A face step the current settings cannot finish: a minor's deferred face consent or photos when students under 18
 * cannot use face attendance, or expired photos when face registration is off. Photos already sent can still be
 * decided, and unknown settings (null) never count as closed, so the wording stays neutral until they load.
 */
export function faceSetupClosed(setup: FaceSetup | 'UNKNOWN', options?: RegistrationOptions | null) {
  if (!options) return false;
  if (setup === 'AWAITING_GUARDIAN' || setup === 'READY_TO_CAPTURE') return !minorFaceAvailable(options);
  return setup === 'PHOTOS_EXPIRED' && !options.faceEnabled;
}

/** The course codes a student requested at signup, for display; '' when there are none or the field is missing. */
export function requestedClassesText(classes?: readonly unknown[] | null) {
  return Array.isArray(classes) ? classes.filter((code): code is string => typeof code === 'string' && code !== '').join(', ') : '';
}

/** Admin wording. An unknown state never reads as manual or as not required; a closed one never asks to wait. */
export function faceSetupLabel(setup: FaceSetup | 'UNKNOWN', closed = false) {
  if (closed) return 'Face attendance unavailable';
  switch (setup) {
    case 'NONE': return 'Manual attendance';
    case 'AWAITING_GUARDIAN': return 'No guardian face consent yet';
    case 'READY_TO_CAPTURE': return 'Guardian agreed — photos not taken yet';
    case 'PHOTOS_PENDING': return '7 photos to review';
    case 'PHOTOS_EXPIRED': return 'Photos expired';
    default: return 'Face setup needs checking';
  }
}

export type GuardianCheckStep = 'DETAILS_REQUIRED' | 'EMAIL_PENDING' | 'SIGNUP_PERMISSION_PENDING' | 'READY';
/** Pending-list summary of the main guardian's steps (contract 7). Relationship confirmation happens at approval. */
export interface GuardianCheck { readonly required: boolean; readonly currentStep: string }

export interface GuardianCheckStatus { readonly ready: boolean; readonly label: string }

const GUARDIAN_STEP_LABELS: Record<GuardianCheckStep, string> = {
  DETAILS_REQUIRED: 'Main guardian details required',
  EMAIL_PENDING: 'Main guardian email verification pending',
  SIGNUP_PERMISSION_PENDING: 'Main guardian signup permission pending',
  READY: 'Main guardian confirmed by email',
};

const GUARDIAN_UNAVAILABLE: GuardianCheckStatus = { ready: false, label: 'Guardian status unavailable — refresh the queue to retry' };

/** Trusts only the server's summary; a missing or unknown step fails closed. */
export function guardianCheckStatus(check?: GuardianCheck | null): GuardianCheckStatus {
  // The response is untrusted: only a boolean `required` and a known step count, whatever `required` says.
  if (!check || typeof check.required !== 'boolean' || typeof check.currentStep !== 'string'
    || !Object.prototype.hasOwnProperty.call(GUARDIAN_STEP_LABELS, check.currentStep)) return GUARDIAN_UNAVAILABLE;
  const step = check.currentStep as GuardianCheckStep;
  // The server reports READY whenever checks are not required (adults), so any other step there is inconsistent.
  if (!check.required) return step === 'READY' ? { ready: true, label: 'Guardian checks not required' } : GUARDIAN_UNAVAILABLE;
  return { ready: step === 'READY', label: GUARDIAN_STEP_LABELS[step] };
}

const READY_LABELS: Record<FaceSetup, string> = {
  NONE: 'Ready for review',
  AWAITING_GUARDIAN: 'Ready — no guardian face consent; approve with manual attendance or wait',
  READY_TO_CAPTURE: 'Ready — face photos not taken yet; approve with manual attendance or wait',
  PHOTOS_PENDING: 'Ready for review — check 7 face photos',
  PHOTOS_EXPIRED: 'Ready — face photos expired; approve with manual attendance or wait',
};

/**
 * Photos never block approval: the admin can approve with manual attendance. Unknown states fail closed. With the
 * current face settings, a face step they cannot finish is approved with manual attendance instead of waited for.
 */
export function approvalReadiness(student: { readonly guardianCheck?: GuardianCheck | null } & RegistrationAttendance,
  options?: RegistrationOptions | null): GuardianCheckStatus {
  const setup = pendingFaceSetup(student);
  if (setup === 'UNKNOWN') return { ready: false, label: 'Face setup needs checking — refresh the queue' };
  const guardian = guardianCheckStatus(student.guardianCheck);
  if (!guardian.ready) return guardian;
  if (faceSetupClosed(setup, options)) return { ready: true, label: 'Ready — face attendance is unavailable now; approve with manual attendance' };
  return { ready: true, label: READY_LABELS[setup] };
}

export type GuardianConfirmation = 'EMAIL_ATTESTATION' | 'PHONE' | 'IN_PERSON' | 'ENROLMENT_RECORD';
export const GUARDIAN_CONFIRMATION_OPTIONS: readonly { value: GuardianConfirmation; label: string }[] = [
  { value: 'EMAIL_ATTESTATION', label: 'Guardian confirmed by email (default)' },
  { value: 'PHONE', label: 'Phone call with the guardian' },
  { value: 'IN_PERSON', label: 'Met the guardian in person' },
  { value: 'ENROLMENT_RECORD', label: 'Matches an existing enrolment record' },
];

export interface ApprovalDraft {
  readonly identityConfirmed: boolean;
  readonly level: string;
  readonly classOfferingIds: readonly string[];
  readonly guardianRequired: boolean;
  readonly guardianConfirmation: GuardianConfirmation | '';
  readonly faceSetup: FaceSetup | 'UNKNOWN';
  readonly photoCount: number;
  readonly photoDecision: 'APPROVE' | 'MANUAL' | null;
  /** Opaque revision of the photos on screen; the server refuses approval of any other set. */
  readonly photoRevision?: string | null;
}

/** Photos can be approved only when all seven pending captures are present. */
export function photosReviewable(draft: Pick<ApprovalDraft, 'faceSetup' | 'photoCount'>) {
  return draft.faceSetup === 'PHOTOS_PENDING' && draft.photoCount === REGISTRATION_PHOTO_COUNT;
}

/** The first issue blocking a one-step approval, or '' when the request can be sent. */
export function approvalIssue(draft: ApprovalDraft) {
  if (draft.faceSetup === 'UNKNOWN') return 'Face setup needs checking. Reload the photos or refresh the queue before approving.';
  // Pending photos must be decided on as a whole set; approving without a decision would delete them.
  if (draft.faceSetup === 'PHOTOS_PENDING' && draft.photoCount !== REGISTRATION_PHOTO_COUNT)
    return 'The face photo set is incomplete. Reload the photos before approving.';
  if (!draft.level || draft.level === 'UNSET') return 'Choose a level.';
  if (draft.classOfferingIds.length === 0) return 'Choose at least one class.';
  if (draft.guardianRequired && !draft.guardianConfirmation) return 'Choose how the guardian was confirmed.';
  if (photosReviewable(draft) && draft.photoDecision === null) return 'Approve the face photos or approve with manual attendance.';
  // Without the reviewed revision the server could not tell which photo set was checked.
  if (photosReviewable(draft) && draft.photoDecision === 'APPROVE' && !draft.photoRevision)
    return 'Reload the face photos before approving them.';
  if (!draft.identityConfirmed) return 'Confirm that you checked the student’s identity.';
  return '';
}

/**
 * Body of POST /api/admin/students/{id}/approve (contract 8). Photos are approved only by an explicit decision
 * and name the revision the admin reviewed; every other case approves manual attendance and erases pending photos.
 */
export function approvalRequest(draft: ApprovalDraft) {
  const facePhotosApproved = photosReviewable(draft) && draft.photoDecision === 'APPROVE';
  return {
    identityConfirmed: true as const,
    level: draft.level,
    classOfferingIds: [...new Set(draft.classOfferingIds)],
    ...(draft.guardianRequired && draft.guardianConfirmation ? { guardianConfirmation: draft.guardianConfirmation } : {}),
    facePhotosApproved,
    ...(facePhotosApproved && draft.photoRevision ? { photoRevision: draft.photoRevision } : {}),
  };
}
