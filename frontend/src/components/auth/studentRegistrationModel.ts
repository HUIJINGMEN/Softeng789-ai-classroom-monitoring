import {
  CONTACT_POLICY_VERSION, isMinor, minorFaceAvailable, policyVersions, profilePayload, signupAttendance,
  signupAttendanceModes, signupFaceFields, type ProfileDraft, type RegistrationOptions, type SignupAttendance,
} from '../../features/student-signup';
import type { RegisterStudentPayload } from '../../types';

export { CONTACT_POLICY_VERSION };

export interface StudentRegistrationInput {
  readonly email: string;
  readonly fullName: string;
  readonly password: string;
  readonly profile: ProfileDraft;
  /** The student's own face consent under the adult notice (FACE) or the minor notice (FACE_LATER). */
  readonly faceConsent: boolean;
  readonly options: RegistrationOptions;
  /** The student's choice; a mode the current age or options no longer allow falls back to the default. */
  readonly attendance?: SignupAttendance | null;
  readonly contactPolicyAccepted: boolean;
  readonly emailProof?: string;
  /** Auckland date of the signup, which decides the age rule. */
  readonly today?: string;
}

/** The modes this signup may choose from, by age and the server's minor face availability (sync decisions S1-S4). */
export function studentAttendanceModes(input: Pick<StudentRegistrationInput, 'profile' | 'options' | 'today'>) {
  return signupAttendanceModes(isMinor(input.profile.dateOfBirth, input.today), minorFaceAvailable(input.options));
}

/**
 * Builds the registration request. The browser never sends a Student ID, Level or classes: the school sets them on
 * approval. Terms and privacy versions are the server's current ones; manual attendance sends no face consent. The
 * date of birth is what confirms an adult: a student under 18 never sends the adult face consent.
 */
export function studentRegistrationPayload(input: StudentRegistrationInput): RegisterStudentPayload {
  const mode = signupAttendance(input.attendance ?? null, studentAttendanceModes(input));
  const versions = policyVersions(input.options) ?? { termsVersion: '', privacyVersion: '' };
  return {
    universityEmail: input.email.trim(),
    fullName: input.fullName.trim(),
    password: input.password,
    ...signupFaceFields(mode, input.faceConsent, input.options),
    ...versions,
    emailProof: input.emailProof,
    contactPolicyAccepted: input.contactPolicyAccepted,
    contactPolicyVersion: CONTACT_POLICY_VERSION,
    profile: profilePayload(input.profile),
  };
}

const GUARDIAN_STEPS = 'Before approval, your main guardian verifies their email and gives permission, and the school '
  + 'confirms the relationship.';

/** What happens next on the chosen path; an adult choosing face photos needs no note. */
export function attendanceNote(mode: SignupAttendance, minor: boolean, modes: readonly SignupAttendance[]): string {
  if (mode === 'FACE') return '';
  if (mode === 'FACE_LATER') return 'Your main guardian gets an email to verify their address, give permission for this '
    + 'signup and decide separately on face attendance. You take your face photos after they agree, while your account '
    + 'waits for approval. If they do not agree, you use manual attendance.';
  if (minor && modes.length === 1) return `Students under 18 use manual attendance, so no face photos are needed. ${GUARDIAN_STEPS}`;
  return 'You’ll use manual attendance: staff record it for you, so no face photos are needed. '
    + (minor ? GUARDIAN_STEPS : 'You can arrange face photos with your school after approval.');
}
