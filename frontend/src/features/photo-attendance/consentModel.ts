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

/** Withdrawal is offered whenever any consent or enrolment is recorded, including a guardian grant alone. */
export function hasFaceData(profile: FaceProfile): boolean {
  return profile.consentActive || profile.enrolled || profile.ownConsentActive === true
    || profile.guardianConsentActive === true;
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

/** What withdrawal removes. CARES photos stored by the laboratory are never described as deleted. */
export function withdrawalConsequence(profile: FaceProfile): string {
  const kind = noticeKind(profile);
  const removed = kind === 'local' ? 'ClassLens deletes your face templates and pending matches'
    : kind === 'cares-backup' ? 'ClassLens removes its face reference, deletes its encrypted backup template and pending matches'
      : 'ClassLens removes its face reference and pending matches';
  const again = profile.minor
    ? 'fresh consent from you and your guardian and a new supervised enrollment'
    : 'fresh consent and a new supervised enrollment';
  const laboratory = kind === 'local' ? '' : ' Enrolment photos already stored on the CARES laboratory server are not deleted by this.';
  return `Face matching stops now and ${removed}. Confirmed attendance and class access stay the same. `
    + `Using face attendance again needs ${again}.${laboratory}`;
}

export function withdrawnMessage(profile: FaceProfile): string {
  const laboratory = noticeKind(profile) === 'local' ? ''
    : ' Photos stored on the laboratory server were not deleted; ask the school if you want to request their deletion.';
  return `Manual attendance is active. Face matching has stopped for you.${laboratory}`;
}
