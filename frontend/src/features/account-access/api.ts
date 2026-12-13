import { request } from '../../lib/apiClient';

export type AccountLinkPurpose = 'STUDENT_REGISTRATION' | 'STAFF_ACTIVATION' | 'PASSWORD_RESET'
  | 'STUDENT_EMAIL' | 'GUARDIAN_VERIFICATION' | 'GUARDIAN_FACE_CONSENT' | 'GUARDIAN_FACE_WITHDRAWAL';
export interface AccountLinkDetails {
  /** Set for guardian verification and guardian face-data consent links only. */
  studentName?: string | null;
  /** Guardian face-data withdrawal links: display names of every student listing that mailbox. */
  studentNames?: readonly string[] | null;
  /** Guardian face-data links: the notice version the confirmation must echo. */
  noticeVersion?: string | null;
  /** Guardian face-data consent links: where the student's face data would be processed. */
  provider?: 'cares' | 'local';
  localBackup?: boolean;
  /**
   * Student registration links (proposed 4D contract addition): true when the link claims an account the school
   * created, which may choose manual attendance. Missing is read as a new self-signup.
   */
  existingAccount?: boolean;
  /** Guardian verification links: a minor asked for face attendance and the guardian may consent in this visit. */
  faceConsentOffered?: boolean;
  /** Guardian verification links: the 4C guardian face notice for the current provider. */
  guardianFaceNoticeVersion?: string | null;
  /** Null for guardian links, which never reveal the student's login email. */
  email: string | null;
  purpose: AccountLinkPurpose;
  role: 'STUDENT' | 'TEACHER' | 'ADMIN';
}
function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(`/api/auth/account-links${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
}
export function requestAccountLink(email: string, purpose: AccountLinkPurpose) {
  return post<{ message: string }>('', { email, purpose });
}
export function inspectAccountLink(token: string) { return post<AccountLinkDetails>('/inspect', { token }); }
export function resetAccountPassword(token: string, password: string) {
  return post<void>('/reset-password', { token, password });
}

export interface AssistedActivation {
  readonly link: string;
  readonly expiresAt: string;
}

export function activationEligibility(kind: 'STUDENT' | 'STAFF', accountId: string) {
  return request<{ eligible: boolean }>(`/api/admin/account-activations/${kind}/${accountId}`);
}

export function createAssistedActivation(kind: 'STUDENT' | 'STAFF', accountId: string) {
  return request<AssistedActivation>('/api/admin/account-activations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, accountId, identityConfirmed: true }),
  });
}

/** The main guardian's signup visit (contract 3): attestation, policy acceptance and an optional face decision. */
export interface GuardianVisit {
  readonly guardianAttested: true;
  readonly termsVersion: string;
  readonly privacyVersion: string;
  /** Sent only when the link offered face consent. */
  readonly faceConsent?: boolean;
  /** Sent only with faceConsent=true: the guardian notice the link was inspected with. */
  readonly faceNoticeVersion?: string;
}

/** Records a verified email; for the main guardian it also records explicit signup permission and the visit. */
export function confirmContact(token: string, signupPermission: boolean, noticeVersion: string | null, guardian?: GuardianVisit) {
  return post<void>('/confirm-contact', { token, signupPermission, noticeVersion, ...guardian });
}

/** Guardian face-data consent is its own field: signup permission is never sent or read as face consent. */
export function confirmGuardianFaceConsent(token: string, noticeVersion: string) {
  return post<void>('/confirm-contact', { token, noticeVersion, faceConsent: true });
}

/** Withdraws face-data consent for every student the withdrawal link lists. */
export function confirmGuardianFaceWithdrawal(token: string, noticeVersion: string) {
  return post<void>('/confirm-contact', { token, noticeVersion, withdrawalConfirmed: true });
}
