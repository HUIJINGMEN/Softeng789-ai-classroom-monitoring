import type { GuardianView } from './profileApi';

/**
 * Plain-language state of the main guardian's checks, shared by the student and admin views. Since Phase 4D the
 * school records the relationship check as part of approval, so "awaiting school confirmation" is expected until then.
 */
export function guardianCheckLabels(guardian: GuardianView) {
  return {
    permission: guardian.emailVerifiedAt && guardian.signupConsentedAt ? 'Confirmed' : 'Awaiting guardian',
    relationship: guardian.relationshipConfirmedAt ? 'Confirmed by the school' : 'Awaiting school confirmation',
  };
}
