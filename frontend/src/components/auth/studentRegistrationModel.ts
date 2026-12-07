import { isMinor, profilePayload, type ProfileDraft } from '../../features/student-signup';
import type { RegisterStudentPayload } from '../../types';

/** The contact notice covers the guardians' names, relationships and the main guardian's verification. */
export const CONTACT_POLICY_VERSION = 'registration-guardian-contact-v1';

export interface StudentRegistrationInput {
  readonly email: string;
  readonly fullName: string;
  readonly password: string;
  readonly profile: ProfileDraft;
  readonly faceConsent: boolean;
  readonly noticeVersion: string;
  readonly contactPolicyAccepted: boolean;
  readonly emailProof?: string;
  /** Auckland date of the signup, which decides the age rule. */
  readonly today?: string;
}

/**
 * Builds the registration request. The browser never sends a Student ID: the server issues one on approval.
 * Students under 18 always use manual attendance and send no face consent; adults keep the face flow.
 */
export function studentRegistrationPayload(input: StudentRegistrationInput): RegisterStudentPayload {
  const face = !isMinor(input.profile.dateOfBirth, input.today);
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
