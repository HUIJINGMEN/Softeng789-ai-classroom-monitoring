/**
 * Draft policy texts for signup (Phase 4D). The server owns the version strings; this file owns the visible text.
 * Every text is a draft pending privacy and legal review, and the placeholders must be filled in before release.
 */
export type PolicyKind = 'terms' | 'privacy' | 'face-adult' | 'face-minor' | 'guardian-face';
/**
 * Where face data is processed: the local service, the ClassLens OpenVINO service (adults only), the CARES laboratory,
 * or CARES with a local backup template.
 */
export type FaceProvider = 'local' | 'openvino' | 'cares' | 'cares-backup';

export interface PolicySection { readonly heading: string; readonly body: readonly string[] }
export interface PolicyDocument { readonly title: string; readonly sections: readonly PolicySection[] }

export const POLICY_PLACEHOLDERS = ['[School legal name]', '[School address]', '[Privacy officer email]', '[Data storage location]'] as const;

/** Face attendance is optional at every signup (sync decision S1, 2026-12-16, following upstream #41). */
export const MANUAL_ATTENDANCE_CHOICE = 'Face attendance is optional: you can choose manual attendance when you sign up.';

export function faceProvider(provider?: 'cares' | 'local' | 'openvino' | null, localBackup?: boolean | null): FaceProvider {
  if (provider === 'openvino') return 'openvino';
  if (provider !== 'cares') return 'local';
  return localBackup ? 'cares-backup' : 'cares';
}

/** Face data stays on the ClassLens server; only CARES sends photos to the laboratory. */
function onClassLens(provider: FaceProvider) {
  return provider === 'local' || provider === 'openvino';
}

/** The 4C notice versions name their provider, so a page that only has the version can still show the right text. */
export function faceProviderFromNotice(noticeVersion?: string | null): FaceProvider {
  if (!noticeVersion) return 'local';
  if (noticeVersion.includes('cares-backup')) return 'cares-backup';
  return noticeVersion.includes('cares') ? 'cares' : 'local';
}

function processing(provider: FaceProvider, owner: 'your' | 'the student’s'): PolicySection {
  const subject = owner === 'your' ? 'that you are' : 'that the student is';
  const where = onClassLens(provider)
    ? [
      `Seven face photos create an encrypted face template on the ClassLens server. ClassLens uses it to suggest ${subject} present in class photos and at the entrance kiosk.`,
      ...(provider === 'openvino' ? ['The ClassLens visual service also checks the head position in each photo. It does not send photos to the CARES laboratory service.'] : []),
    ]
    : [
      `Seven face photos are sent to the CARES laboratory server, which stores them under a random ClassLens reference, not ${owner} name or student ID. The laboratory service is used to suggest who is present in class photos and at the entrance kiosk.`,
      'The current connection to the laboratory has no way to delete those photos remotely. Withdrawal stops ClassLens from using them, but the laboratory keeps its stored copy; laboratory staff must handle requests to remove it.',
      ...(provider === 'cares-backup' ? ['ClassLens also keeps an encrypted backup template, used only when the laboratory service is unavailable. Withdrawal deletes it.'] : []),
    ];
  return {
    heading: 'What face attendance does',
    body: [...where, 'Each photo is checked for quality as soon as it is taken; ClassLens does not save photos during that check.',
      'Teachers review attendance suggestions. No emotion, attention, sleep or fatigue is inferred, and a missing face is never treated as an absence.'],
  };
}

const RETENTION: PolicySection = {
  heading: 'How long face data is kept',
  body: [
    'Photos waiting for school review are encrypted on the ClassLens server for up to 7 days, then deleted after approval, rejection or expiry.',
    'The student’s own face consent and face templates expire 30 days after the consent and must be renewed. Matching candidates expire after 30 minutes; review audit records are kept for 90 days.',
  ],
};

function alternative(provider: FaceProvider): PolicySection {
  return {
    heading: 'Manual attendance and withdrawal',
    body: [
      'Manual attendance by the teacher gives the same access to classes. ' + MANUAL_ATTENDANCE_CHOICE,
      'Consent can be withdrawn at any time from the student profile, through “Parent or guardian? Withdraw face-data consent” on the sign-in page, or by contacting the school. Withdrawal deletes ClassLens face templates and pending matches straight away; attendance that was already confirmed remains.'
        + (onClassLens(provider) ? '' : ' Photos already stored on the CARES laboratory server are not deleted by withdrawal.'),
    ],
  };
}

function faceAdult(provider: FaceProvider): PolicyDocument {
  return {
    title: 'Face-data notice',
    sections: [
      processing(provider, 'your'),
      { heading: 'Your consent', body: [
        'You confirm you are 18 or older. The school checks your photos before face attendance starts. Face matches can be incorrect and do not prove live presence.',
      ] },
      RETENTION,
      alternative(provider),
    ],
  };
}

function faceMinor(provider: FaceProvider): PolicyDocument {
  return {
    title: 'Face-data notice for students under 18',
    sections: [
      processing(provider, 'your'),
      { heading: 'Two separate consents', body: [
        'Your own consent and your main parent or legal guardian’s separate consent are both needed. No photos are taken until both are recorded.',
        'After your guardian agrees by email, you take the photos while your account waits for approval. The school checks them before face attendance starts.',
        'If your guardian does not agree, you use manual attendance. Signup permission from your guardian never counts as face consent.',
      ] },
      RETENTION,
      alternative(provider),
    ],
  };
}

function guardianFace(provider: FaceProvider): PolicyDocument {
  return {
    title: 'Face-data notice for parents and guardians',
    sections: [
      processing(provider, 'the student’s'),
      { heading: 'Your separate consent', body: [
        'This consent is separate from permission to sign up, local camera analysis, observation sharing and live video. None of these implies another.',
        'The student has given their own consent. Photos are taken only after your consent, and the school checks them before face attendance starts.',
        'Your consent stays in place until you, the student or the school withdraws it, or until the school’s record of the main parent or guardian changes.',
        'If you do not consent, the student uses manual attendance with the same access to classes.',
      ] },
      RETENTION,
      alternative(provider),
    ],
  };
}

const TERMS: PolicyDocument = {
  title: 'Terms of Use',
  sections: [
    { heading: 'Who we are', body: ['ClassLens is operated by [School legal name], [School address].'] },
    { heading: 'Your account', body: [
      'Provide accurate details. Students under 18 use ClassLens with the consent and supervision of their parent or legal guardian, and must enter that person’s own contact details.',
      'Entering someone else’s details as a parent or guardian is not allowed and may lead to the account being suspended and the information being deleted.',
      'Keep your password private. The school approves every new account and assigns levels and classes.',
    ] },
    { heading: 'Attendance and reports', body: [
      'Attendance suggestions from photos or the kiosk are checked by teachers. Reports are written and published by the school.',
      MANUAL_ATTENDANCE_CHOICE,
    ] },
    { heading: 'Fees and payments', body: [
      'A payment submitted in the app is recorded only after the school checks the actual cash or bank record.',
      'Nothing in these terms limits rights under the Consumer Guarantees Act 1993 or the Fair Trading Act 1986.',
    ] },
    { heading: 'Suspension and changes', body: [
      'The school may suspend an account that breaks these terms. When these terms change, you are asked to accept the new version.',
      'These terms are governed by New Zealand law.',
    ] },
  ],
};

const PRIVACY: PolicyDocument = {
  title: 'Privacy Statement',
  sections: [
    { heading: 'Who collects your information', body: [
      '[School legal name], [School address]. Privacy officer: [Privacy officer email].',
    ] },
    { heading: 'What we collect', body: [
      'Student identity and contact details, date of birth, school, and parent or guardian contact details.',
      'Classes, attendance, payments, progress reports and messages created while using ClassLens.',
      'Face photos and templates when the student registers for face attendance; the face-data notice explains them. Webcam observations only when separately chosen; each has its own consent.',
    ] },
    { heading: 'Why we collect it', body: [
      'To run classes, record attendance, contact students and guardians, process fees and prepare reports. Required fields are needed to create an account; optional fields can be left out.',
    ] },
    { heading: 'Who can see it', body: [
      'School administrators, the teachers of the student’s classes, and the student’s verified guardian. Email and hosting providers process it for us at [Data storage location]. When the school uses the CARES laboratory service, face photos are sent to and stored on its server.',
    ] },
    { heading: 'Information you give about others', body: [
      'Entering a parent or guardian’s details does not send them an email by itself. For a student under 18, the student asks ClassLens to email the main parent or guardian, who is told what was provided and why and is asked to confirm. When the school approves the account, ClassLens emails that confirmed main parent or guardian once.',
      'ClassLens does not email the other parents or guardians listed. The student should tell them that their details were provided.',
    ] },
    { heading: 'Storage, retention and security', body: [
      'Information is stored securely and kept only as long as needed for these purposes. Face data follows the shorter limits in the face-data notice.',
      'If a privacy breach is likely to cause serious harm, we notify the people affected and the Privacy Commissioner.',
    ] },
    { heading: 'Your rights', body: [
      'You can ask to see or correct your information by contacting [Privacy officer email]. You can complain to the Office of the Privacy Commissioner (privacy.org.nz).',
      'Your Student ID identifies you within ClassLens only.',
    ] },
  ],
};

export function policyDocument(kind: PolicyKind, provider: FaceProvider = 'local'): PolicyDocument {
  switch (kind) {
    case 'terms': return TERMS;
    case 'privacy': return PRIVACY;
    case 'face-adult': return faceAdult(provider);
    case 'face-minor': return faceMinor(provider);
    case 'guardian-face': return guardianFace(provider);
  }
}
