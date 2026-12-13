import {
  CONTACT_POLICY_VERSION, isMinor, policyVersions, profilePayload, signupAttendance, signupAttendanceModes,
  signupFaceFields, type ProfileDraft, type RegistrationOptions, type SignupAttendance,
} from '../../features/student-signup';
import { SCHOOL_ACCOUNT_ALTERNATIVE } from '../../features/legal-notices';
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
  /** The student's choice when a claim allows manual attendance; ignored when only one mode is allowed. */
  readonly attendance?: SignupAttendance | null;
  /** A link that claims an account the school created. */
  readonly claim?: boolean;
  readonly contactPolicyAccepted: boolean;
  readonly emailProof?: string;
  /** Auckland date of the signup, which decides the age rule. */
  readonly today?: string;
}

/** The modes this signup may choose from, by age, link and the minor face flag (decisions E2 and E3). */
export function studentAttendanceModes(input: Pick<StudentRegistrationInput, 'profile' | 'options' | 'claim' | 'today'>) {
  return signupAttendanceModes(isMinor(input.profile.dateOfBirth, input.today), !!input.claim,
    input.options.minorFaceEnabled === true);
}

/**
 * Builds the registration request. The browser never sends a Student ID, Level or classes: the school sets them on
 * approval. Terms and privacy versions are the server's current ones; manual attendance sends no face consent.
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

const GUARDIAN_STEPS = 'Before approval, your main guardian verifies their email and gives permission for this signup.';

/**
 * What happens next on the chosen path. A new self-signup has no manual choice (decision E2), so it names the
 * school-created account as the alternative; students under 18 without the minor face flag use manual attendance (E3).
 */
export function attendanceNote(mode: SignupAttendance, minor: boolean, modes: readonly SignupAttendance[]): string {
  const choice = modes.length > 1;
  if (mode === 'FACE') return choice ? '' : SCHOOL_ACCOUNT_ALTERNATIVE;
  if (mode === 'FACE_LATER') return 'Your main guardian gets an email to verify their address, give permission for this '
    + 'signup and decide separately on face attendance. You take your face photos after they agree, while your account '
    + 'waits for approval. If they do not agree, you use manual attendance.' + (choice ? '' : ` ${SCHOOL_ACCOUNT_ALTERNATIVE}`);
  if (minor && !choice) return 'Face attendance is not yet available for students under 18, so you will use manual '
    + `attendance. ${GUARDIAN_STEPS} After approval you can choose face attendance once it is available.`;
  return 'No face photos are needed. You can ask the school about face attendance later.' + (minor ? ` ${GUARDIAN_STEPS}` : '');
}
