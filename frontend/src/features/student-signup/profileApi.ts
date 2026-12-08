import { request } from '../../lib/apiClient';
import { CONTACT_POLICY_VERSION, profilePayload, type ProfileDraft } from './profileFormModel';

/** Verification fields and revision are set for the main guardian (position 1) only. */
export interface GuardianView {
  readonly position: number;
  readonly name: string | null;
  readonly relationship: string | null;
  readonly email: string;
  readonly phone: string;
  /** Name or relationship is missing, for example on a contact migrated from the old parent list. */
  readonly needsCompletion: boolean;
  readonly emailVerifiedAt: string | null;
  readonly signupConsentedAt: string | null;
  readonly relationshipConfirmedAt: string | null;
  readonly revision: string | null;
}

export interface SelfProfile {
  readonly id: string;
  /** Null until an administrator approves the registration. */
  readonly studentNumber: string | null;
  readonly name: string;
  readonly loginEmail: string;
  readonly dateOfBirth: string | null;
  readonly schoolName: string | null;
  readonly address: string | null;
  readonly phone: string | null;
  readonly contactEmail: string | null;
  readonly version: number;
  readonly signupChecksRequired: boolean;
  readonly emailVerifiedAt: string | null;
  readonly guardians: readonly GuardianView[];
}

export type VerificationPurpose = 'STUDENT_EMAIL' | 'GUARDIAN_VERIFICATION';
export type GuardianCheckMethod = 'ENROLMENT_RECORD' | 'IN_PERSON';

export function sortedGuardians(profile: Pick<SelfProfile, 'guardians'>): GuardianView[] {
  return [...profile.guardians].sort((a, b) => a.position - b.position);
}

export function mainGuardian(profile: Pick<SelfProfile, 'guardians'>): GuardianView | null {
  return profile.guardians.find(guardian => guardian.position === 1) ?? null;
}

/** Copies only editable values, so verification state, revisions and IDs are never sent back. */
export function profileDraft(value: SelfProfile): ProfileDraft {
  return {
    dateOfBirth: value.dateOfBirth ?? '', schoolName: value.schoolName ?? '', phone: value.phone ?? '',
    contactEmail: value.contactEmail ?? '', address: value.address ?? '',
    guardians: sortedGuardians(value).map(guardian => ({
      id: `saved-${guardian.position}`, name: guardian.name ?? '', relationship: guardian.relationship ?? '',
      email: guardian.email, phone: guardian.phone,
    })),
  };
}

const json = (method: 'PUT' | 'POST', body: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

export function getSelfProfile() {
  return request<SelfProfile>('/api/auth/signup/profile');
}

/** `acceptedContactPolicy` is sent only when the edit adds a guardian or changes a guardian's email. */
export function saveSelfProfile(version: number, profile: ProfileDraft, acceptedContactPolicy = false) {
  const policy = acceptedContactPolicy ? { contactPolicyAccepted: true, contactPolicyVersion: CONTACT_POLICY_VERSION } : {};
  return request<SelfProfile>('/api/auth/signup/profile', json('PUT', { version, profile: profilePayload(profile), ...policy }));
}

export function requestContactVerification(purpose: VerificationPurpose) {
  return request<void>('/api/auth/signup/verification', json('POST', { purpose }));
}

export function getSignupReview(studentId: string) {
  return request<SelfProfile>(`/api/students/${encodeURIComponent(studentId)}/signup-profile`);
}

/** Acts on the main guardian; `revision` must be the main guardian's current revision. */
export function confirmGuardianRelationship(studentId: string, revision: string, method: GuardianCheckMethod) {
  return request<SelfProfile>(`/api/students/${encodeURIComponent(studentId)}/guardian-confirmation`,
    json('POST', { revision, method, relationshipConfirmed: true }));
}
