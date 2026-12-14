import { CONTACT_POLICY_VERSION, isMinor, profilePayload, type ProfileDraft } from '../../features/student-signup';
import type { RegisterStudentPayload } from '../../types';

export { CONTACT_POLICY_VERSION };

export interface StudentRegistrationInput {
  readonly email: string;
  readonly fullName: string;
  readonly password: string;
  readonly profile: ProfileDraft;
  readonly faceConsent: boolean;
  /** An adult chose to register without face photos. */
  readonly manualAttendance?: boolean;
  readonly noticeVersion: string;
  readonly contactPolicyAccepted: boolean;
  readonly emailProof?: string;
  /** Auckland date of the signup, which decides the age rule. */
  readonly today?: string;
}

/**
 * Builds the registration request. The browser never sends a Student ID: the server issues one on approval.
 * Students under 18 always use manual attendance and send no face consent; adults may choose either.
 * The date of birth is what confirms an adult: face consent is never sent for anyone under 18.
 */
export function studentRegistrationPayload(input: StudentRegistrationInput): RegisterStudentPayload {
  const face = !input.manualAttendance && !isMinor(input.profile.dateOfBirth, input.today);
  const consent = face && input.faceConsent;
  return {
    universityEmail: input.email.trim(),
    fullName: input.fullName.trim(),
    password: input.password,
    attendanceMode: face ? 'FACE' : 'MANUAL',
    consentGiven: consent,
    adultConfirmed: consent,
    ...(face ? { noticeVersion: input.noticeVersion } : {}),
    emailProof: input.emailProof,
    contactPolicyAccepted: input.contactPolicyAccepted,
    contactPolicyVersion: CONTACT_POLICY_VERSION,
    profile: profilePayload(input.profile),
  };
}
