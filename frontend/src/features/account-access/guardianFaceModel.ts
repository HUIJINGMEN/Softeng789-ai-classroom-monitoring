import type { AccountLinkDetails } from './api';

export type GuardianFaceProvider = 'local' | 'cares' | 'cares-backup';

export function guardianFaceProvider(details: Pick<AccountLinkDetails, 'provider' | 'localBackup'>): GuardianFaceProvider {
  if (details.provider !== 'cares') return 'local';
  return details.localBackup ? 'cares-backup' : 'cares';
}

/** What the guardian is asked to consent to. CARES text states transfer, storage and the missing remote delete. */
export function consentNotice(provider: GuardianFaceProvider): string[] {
  const processing = provider === 'local'
    ? 'Seven supervised face captures create an encrypted face template on the ClassLens server, used to suggest the '
      + 'student’s identity in class photos. Face images are processed in memory and are not saved by this feature.'
    : 'Seven supervised face captures are sent to the CARES laboratory server, which stores the enrolment photos under '
      + 'a random ClassLens reference, not the student’s name or email. The current connection to the laboratory has '
      + 'no way to delete those photos remotely: withdrawing stops ClassLens from using them, but the laboratory keeps '
      + 'its stored copy.'
      + (provider === 'cares-backup' ? ' ClassLens also keeps an encrypted backup template, used only when the laboratory '
        + 'service is unavailable; withdrawal deletes it.' : '');
  return [
    processing,
    // Backend 4C: the student's own consent and templates expire after 30 days; the guardian grant has no expiry
    // and ends on withdrawal by anyone or when the main guardian's details change.
    'A teacher reviews every attendance suggestion. No attention, emotion or fatigue is inferred. The student’s own '
      + 'consent and face templates expire after 30 days; candidate data expires after 30 minutes and review audit '
      + 'metadata after 90 days. Your consent stays in place until you, the student or the school withdraws it, or until '
      + 'the school’s record of the main parent or guardian changes.',
    'The student must also give their own consent. Manual attendance is always available with the same access to '
      + 'classes. If you do not consent, close this page: nothing changes and the student keeps manual attendance.',
    'This choice is separate from the signup permission you may have given, and from local camera analysis, '
      + 'observation sharing and live video. Withdraw at any time with “Parent or guardian? Withdraw face-data consent” '
      + 'on the sign-in page, or by contacting the school.',
  ];
}

export const CONSENT_DONE = 'Face-data consent recorded. Face attendance starts only when the student’s own consent is '
  + 'also active and a teacher completes supervised enrollment. You may close this page.';

/** The withdrawal page cannot know each student's provider, so it never says that laboratory photos were deleted. */
export const WITHDRAWAL_NOTICE = 'Withdrawal stops face matching for every student listed. ClassLens deletes its face '
  + 'templates or references and pending matches. Confirmed attendance and class access stay the same, and the '
  + 'students use manual attendance. Enrolment photos already stored on the CARES laboratory server, if any, are not '
  + 'deleted by this withdrawal; contact the school if you want to ask about them.';

export const WITHDRAWAL_DONE = 'Withdrawal recorded. Face matching has stopped and the students listed use manual '
  + 'attendance. Photos stored on the laboratory server, if any, were not deleted. You may close this page.';
