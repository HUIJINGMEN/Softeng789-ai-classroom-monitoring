import { mainGuardian, type GuardianView, type SelfProfile } from './profileApi';
import { isMinor, schoolDate } from './profileFormModel';

export interface SignupReviewStatus { readonly ready: boolean; readonly label: string; readonly minor: boolean }
export const checkingSignup: SignupReviewStatus = { ready: false, label: 'Checking guardian requirements…', minor: false };
export const unavailableSignup: SignupReviewStatus = {
  ready: false, label: 'Guardian status unavailable — reopen the review or refresh the queue to retry', minor: false,
};

/** The first main-guardian check still open, or null when all three are done. */
export function mainGuardianPending(guardian: GuardianView | null): string | null {
  if (!guardian) return 'Main guardian details required';
  if (!guardian.emailVerifiedAt) return 'Main guardian email verification pending';
  if (!guardian.signupConsentedAt) return 'Main guardian signup permission pending';
  if (!guardian.relationshipConfirmedAt) return 'Main guardian relationship confirmation pending';
  return null;
}

/**
 * Mirrors the server's approval rule: only a student under 18 on the approval date needs the main
 * guardian's verified email, signup permission and school relationship check. Adults have no guardian condition.
 */
export function signupReviewStatus(profile: SelfProfile, today = schoolDate()): SignupReviewStatus {
  const minor = isMinor(profile.dateOfBirth, today);
  if (!profile.signupChecksRequired) return { ready: true, minor, label: 'Guardian checks not required for this existing account' };
  if (!minor) return { ready: true, minor, label: 'Adult — guardian checks not required' };
  const pending = mainGuardianPending(mainGuardian(profile));
  return pending ? { ready: false, minor, label: pending } : { ready: true, minor, label: 'Main guardian checks complete' };
}

export interface RegistrationFaceStatus { readonly attendanceMode?: string; readonly faceReviewState?: string }
export function registrationReadiness(student: RegistrationFaceStatus, signup = checkingSignup): SignupReviewStatus {
  if (student.attendanceMode === 'FACE' && signup.minor)
    return { ...signup, ready: false, label: 'Under-18 student — switch to manual attendance before approval' };
  if (!signup.ready) return signup;
  if (student.attendanceMode === 'FACE' && student.faceReviewState !== 'PENDING')
    return { ...signup, ready: false, label: 'Photos expired — manual attendance available' };
  return { ...signup, ready: true, label: 'Ready for review' };
}

/** Plain-language state of the main guardian's checks, shared by the student and admin views. */
export function guardianCheckLabels(guardian: GuardianView) {
  return {
    permission: guardian.emailVerifiedAt && guardian.signupConsentedAt ? 'Confirmed' : 'Awaiting guardian',
    relationship: guardian.relationshipConfirmedAt ? 'Confirmed by the school' : 'Awaiting school confirmation',
  };
}
