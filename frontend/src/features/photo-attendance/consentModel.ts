import type { FaceProfile } from './types';

/** The server's 4B date-of-birth guard names this action, so the label must stay exactly this text. */
export const WITHDRAW_LABEL = 'Use manual attendance and withdraw face-data consent';

export type ConsentStage =
  /** Every required consent is active (adult: own; minor: own and guardian). */
  | 'ACTIVE'
  /** The student is under 18 and face attendance is not enabled for under-18s. */
  | 'MINOR_UNAVAILABLE'
  /** Face attendance is off for everyone. */
  | 'UNAVAILABLE'
  /** The student can give their own consent. */
  | 'OWN_CONSENT'
  /** A minor's own consent is recorded; the guardian's separate face-data consent is missing. */
  | 'GUARDIAN_PENDING';

export type NoticeKind = 'local' | 'cares' | 'cares-backup';

/** Fields the server added in Phase 4C are optional, so an older response keeps the adult path. */
export function consentStage(profile: FaceProfile): ConsentStage {
  if (profile.consentActive) return 'ACTIVE';
  if (!profile.enabled) return profile.minor ? 'MINOR_UNAVAILABLE' : 'UNAVAILABLE';
  if (profile.minor && profile.ownConsentActive) return 'GUARDIAN_PENDING';
  return 'OWN_CONSENT';
}

export function noticeKind(profile: Pick<FaceProfile, 'provider' | 'localBackup'>): NoticeKind {
  if (profile.provider !== 'cares') return 'local';
  return profile.localBackup ? 'cares-backup' : 'cares';
}

/**
 * Some consent or enrolment counts right now. False does not mean nothing is recorded: a consent that expired,
 * stopped counting at 18 or no longer covers the current provider, or a guardian grant for older guardian details,
 * can still leave records. So the panel offers withdrawal whatever this returns; it only picks the wording.
 */
export function hasActiveConsent(profile: FaceProfile): boolean {
  return profile.consentActive || profile.enrolled || profile.ownConsentActive === true
    || profile.guardianConsentActive === true;
}

/** Shown above the withdrawal button when nothing counts right now (see hasActiveConsent). */
export const WITHDRAW_HINT = 'Use this if you gave face-data consent before, or if the school asks you to switch to '
  + 'manual attendance, for example before saving your date of birth.';

/**
 * The 30-day date covers the student's own consent and what ClassLens keeps (templates, the CARES reference, the
 * backup template). It never covers photos stored on the CARES laboratory server or the guardian's grant.
 */
export function expiryMessage(profile: FaceProfile, date: string): string {
  const kind = noticeKind(profile);
  const consent = profile.minor ? 'Your own consent' : 'Your consent';
  const kept = kind === 'local' ? `${consent} and your ClassLens face templates`
    : kind === 'cares-backup' ? `${consent}, the ClassLens face reference and the encrypted backup template`
      : `${consent} and the ClassLens face reference`;
  const laboratory = kind === 'local' ? ''
    : ' Enrolment photos stored on the CARES laboratory server are not removed on that date.';
  const guardian = profile.minor
    ? ' Your guardian’s face-data consent has no end date: it lasts until it is withdrawn or your main guardian’s details change.'
    : '';
  return `${kept} expire on ${date}.${laboratory}${guardian}`;
}

/** A minor never asserts adulthood: the server refuses adultConfirmed=true with a minor date of birth. */
export function consentRequest(profile: FaceProfile, adultTicked: boolean) {
  return { adultConfirmed: !profile.minor && adultTicked, noticeVersion: profile.noticeVersion };
}

export function canGiveOwnConsent(profile: FaceProfile, adultTicked: boolean, agreed: boolean): boolean {
  return agreed && (profile.minor === true || adultTicked);
}

export function guardianStepMessage(profile: FaceProfile): string {
  return profile.guardianLinkReady
    ? 'Ask your main parent or guardian for their separate face-data consent. We email them a one-time link.'
    : 'Before we can email your main guardian a face-data consent link, their email must be verified in your profile '
      + 'and the school must confirm the relationship.';
}

/**
 * What withdrawal removes. Worded for whatever is recorded, since it is offered even when no consent counts now.
 * CARES photos stored by the laboratory are never described as deleted.
 */
export function withdrawalConsequence(profile: FaceProfile): string {
  const kind = noticeKind(profile);
  const consents = profile.minor ? 'every face-data consent recorded for you, including your guardian’s,'
    : 'every face-data consent recorded for you';
  const removed = kind === 'local' ? 'deletes any face templates and pending matches it holds for you'
    : kind === 'cares-backup' ? 'removes any face reference, deletes any encrypted backup template and pending matches it holds for you'
      : 'removes any face reference and pending matches it holds for you';
  const again = profile.minor
    ? 'fresh consent from you and your guardian and a new supervised enrollment'
    : 'fresh consent and a new supervised enrollment';
  const laboratory = kind === 'local' ? '' : ' Enrolment photos already stored on the CARES laboratory server are not deleted by this.';
  return `Face matching stops. ClassLens withdraws ${consents} and ${removed}. Confirmed attendance and class access `
    + `stay the same. Using face attendance again needs ${again}.${laboratory}`;
}

export function withdrawnMessage(profile: FaceProfile): string {
  const laboratory = noticeKind(profile) === 'local' ? ''
    : ' Photos stored on the laboratory server were not deleted; ask the school if you want to request their deletion.';
  return `Manual attendance is active. Face matching has stopped for you.${laboratory}`;
}

export type EnrollmentReadiness =
  | { readonly status: 'READY'; readonly provider: 'cares' | 'local' }
  | { readonly status: 'BLOCKED'; readonly message: string };

/**
 * Supervised enrollment opens the camera only on a fresh profile that says face attendance is on and every required
 * consent is active. The roster row can be older than a withdrawal, so it never opens the camera on its own.
 */
export function enrollmentReadiness(profile: Pick<FaceProfile, 'enabled' | 'consentActive' | 'provider'>): EnrollmentReadiness {
  if (profile.enabled !== true) return { status: 'BLOCKED',
    message: 'Face attendance is not available right now. Use manual attendance for this student.' };
  if (profile.consentActive !== true) return { status: 'BLOCKED',
    message: 'This student has no active face-data consent now, so enrollment cannot start. Refresh the consent status.' };
  // A missing or unknown provider keeps the manual camera, which runs no in-browser guide.
  return { status: 'READY', provider: profile.provider === 'local' ? 'local' : 'cares' };
}
