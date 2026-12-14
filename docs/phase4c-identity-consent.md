# Phase 4C: guardian face consent for minors and duplicate signup guard

[한국어](phase4c-identity-consent.ko.md)

## Scope and ownership

Phase 4C was rebuilt on the Phase 4B signup and guardian model (PR #39) as a split task.

| Part | Implementer | Reviewer | Branch |
| --- | --- | --- | --- |
| Backend and V14 migration | Codex | Claude (code and security review) | `codex-feat/identity-consent` |
| Frontend | Claude | Codex | `claude-feat/identity-consent` |
| Integration, UI check, these guides | Claude | Codex | `dojun-feat/identity-consent` |

The earlier Phase 4C build predates upstream PR #38 and assumed a single guardian and no CARES
provider. Its rules were ported, not merged.

The rule for minors:

> No face processing for a student under 18 without the student's own consent, the main guardian's
> face-data consent and `MINOR_FACE_ENABLED`.

This holds for every path that uses or stores face data for attendance matching. The legacy
face-enrollment endpoints are the one exception; see "Known limits".

Phase 4C does not add a face path at signup. A minor still signs up with manual attendance, as in
Phase 4B. The minor face path starts after approval, from the student's profile.

## Who counts as a minor

- Age comes from the stored date of birth on today's Pacific/Auckland date, with the same rule as
  Phase 4B: the 18th birthday counts as adult.
- A student without a stored date of birth follows the adult path (self-attestation, as before).
- The stored date is what the student entered. It is not identity verification.

## Three separate permissions

| Permission | Given by | What it allows |
| --- | --- | --- |
| Signup permission (Phase 4B) | Main guardian, by email link | Signup only |
| Own face-data consent | The student, in Profile | Face processing for the student's own part |
| Guardian face-data consent | Main guardian, by a separate email link | Face processing for a minor, together with the student's own consent |

None of them implies another. Approval with every guardian signup check creates no face consent. A
guardian face grant never sets signup permission, and `signupPermission` is never read as face
consent. Refusing or withdrawing face processing always leaves manual attendance with the same
class access.

## Face eligibility

Every face use applies one rule (`GuardianFacePolicy`): photo review, the roster, teacher
enrollment, student check-in, the kiosk (`faceReadyStudentIds`, `kioskProfileMatches`) and the purge
job.

- Adult or no stored date of birth: active own consent under a notice that covers the current
  provider (unchanged).
- Minor: the flag is on, the own consent is under a minor notice that covers the current provider,
  and an open guardian grant exists for the current main-guardian revision under a guardian notice
  that covers the current provider. The main guardian's email must be verified and the relationship
  confirmed.

Eligibility ends when:

- the student turns 18: a minor-notice consent stops counting, and the student must accept the
  adult notice and be enrolled again;
- the main guardian's email, recorded name or recorded relationship changes (a new Phase 4B
  revision): a new grant for the new revision is needed;
- the provider changes in a way the existing notices do not cover.

A minor's consent under an adult notice never counts. Changing providers or turning off minor
face attendance blocks use without deleting otherwise authorised templates. The purge job still
erases expired templates and templates whose age or guardian permission has ended.

## Student flow

The photo-attendance consent panel in the student's Profile:

1. Shows the notice for the student's age group and provider. A minor sees the minor notice and no
   "I am 18 or older" tick.
2. Records the student's own consent. For a minor the panel then shows that the guardian's consent
   is still needed.
3. Lets a minor ask for the guardian's consent. The button is available once the main guardian's
   email is verified and the relationship confirmed; before that the panel names the missing step.
4. Shows when face attendance is active. A teacher still runs supervised enrollment before a
   template exists.

Expiry:

- The student's own consent, and the ClassLens templates and reference, expire 30 days after
  consent.
- The guardian's consent has no end date. It lasts until it is withdrawn or the main guardian's
  details change.
- With CARES, enrolment photos stored on the laboratory server are not removed on the expiry date.

The panel always offers "Use manual attendance and withdraw face-data consent", even when no
consent is active, so a student can clear earlier consent before saving a date of birth.

With the flag off, a minor's panel says that face attendance is not available for students under
18 and that the teacher records attendance manually.

## Guardian consent link

- The student's request sends a `GUARDIAN_FACE_CONSENT` link to the main guardian (position 1).
- The link is single use and expires after 30 minutes. It is bound to the student, the
  main-guardian revision, the guardian notice for the current provider and the student's current
  face and withdrawal state. A link issued before a withdrawal, a guardian change or a provider
  change cannot be redeemed after it.
- Opening the link changes nothing. The guardian page shows the student's name, the provider and
  the notice. Consent needs an explicit tick and the inspected notice version.
- Request, dispatch and redemption each check again that the main guardian's email is verified and
  the relationship confirmed.

Limits on requests:

- per student: 3 an hour, shared with Phase 4B guardian verification;
- per recipient address: 3 an hour, shared with account mail.

Exceeding a limit returns 429 problem+json with the server's message.

## Withdrawal

There are three ways to withdraw, and all of them run the same transaction under the student row
lock:

| Who | Where |
| --- | --- |
| The student | Profile: "Use manual attendance and withdraw face-data consent" |
| Any listed guardian (positions 1-3) | Sign-in page: "Parent or guardian? Withdraw face-data consent", then the email link |
| An administrator | Admin registrations: "Guardian face-data withdrawal", after a guardian asked in person, by phone or by email |

Withdrawal:

- erases the ClassLens templates, the CARES reference and backup templates, and pending matches;
- invalidates pending photo reviews;
- closes the student's own consent and every open guardian grant (the grant details are kept);
- discards guardian consent links that are queued or sent;
- clears the legacy `consentGiven` flag;
- switches a pending registration to manual attendance.

It leaves confirmed attendance and class enrolment unchanged. A withdrawal event is recorded only
when something was removed, so repeated withdrawals add no rows. Returning to face attendance needs
fresh own consent, a fresh guardian grant for a minor and supervised enrollment again.

With CARES, photos already stored on the laboratory server are not deleted. The current integration
has no remote delete API. No screen, mail or API response says they were deleted.

The guardian withdrawal request:

- returns the same response whether or not the address is listed;
- has its own limit of 3 an hour per address, separate from account mail. On 429 the page points
  the guardian to the school, where an administrator can record the withdrawal at once;
- sends a link that lists only the names of the students who currently list that address. A
  change in which students list it makes the link invalid.

An unverified guardian 2 or 3 may withdraw, because withdrawal only reduces processing.

The admin lookup takes a Student ID or a login email. Pending self-signups have no Student ID yet,
so the email lookup is needed for them. Teachers get 403.

## Date of birth guard

This closes the Phase 4B known limit. A date of birth under 18 is refused when the save is a pending
student's date or an approved student's first date, and the account has any of:

- the legacy `consentGiven` flag;
- an active own face consent, or stored templates or reference;
- a pending or expired face registration.

A completed and approved face registration is history and does not block the save after withdrawal.

The 400 message names the way out:

- approved student: "In Profile, choose 'Use manual attendance and withdraw face-data consent'
  before saving this date of birth."
- pending student: switch to manual attendance on the pending registration.

After withdrawal the same save succeeds.

## Duplicate self-signup guard

This is limited duplicate prevention, not identity verification. A new self-signup is refused when
an existing student matches all three:

1. the same full name after normalisation (Unicode NFKC, collapsed spaces, case-insensitive);
2. the same date of birth;
3. a shared guardian contact: any submitted guardian and any of that student's guardians (positions
   1-3) share an email (trimmed, case-insensitive) or the digits of a phone number. Blank values
   never match.

Every student that is not `REJECTED` is compared, admin-created records included. The response is
the same generic 409 for every match: "Unable to create this signup. Contact the school for help."
It never says that a matching student exists.

The final check and insert are serialised by a lock row, so two matching signups at the same time
cannot both pass. Face inference runs before the lock.

Claims and admin create are not blocked. When the guard refuses a real new student, the admin checks
the records and then either:

- creates the account, which the student claims with the mailbox proof; or
- rejects a stale pending duplicate, so it no longer matches.

## Providers and notices

Minors are supported on the `local` and `cares` providers. This is implementation support only. The
CARES laboratory's retention and deletion of stored photos, and the legal review, are not settled.

| Provider | Student (minor) notice | Guardian notice |
| --- | --- | --- |
| `local` | `minor-face-local-v1` | `guardian-face-local-v1` |
| `cares` | `minor-face-cares-v1` | `guardian-face-cares-v1` |
| `cares` with local backup | `minor-face-cares-backup-v1` | `guardian-face-cares-backup-v1` |

- The guardian withdrawal link uses `guardian-face-withdrawal-v1`.
- Adult and registration notices keep their upstream behaviour.
- The CARES notices say that images are sent to the laboratory server, that enrolment photos are
  stored there, and that withdrawal stops ClassLens processing and reference use but does not
  delete the laboratory's stored photos.
- The backup notices also disclose the encrypted local backup template.
- A CARES-only notice still covers an existing CARES reference when the backup is on. Storing or
  using backup templates needs a backup notice.
- The frontend owns the visible notice text; the server owns the version strings.

## Flag

`app.vision.minor-face-enabled`, from the environment variable `MINOR_FACE_ENABLED`:

| File | Default |
| --- | --- |
| `application.yml` | `false`; explicitly enable for an authorised minor-flow test |
| `application-production.yml` | `false` until the minor-face legal review is done |

With the flag off, minor consent and guardian requests return 400, and no minor is eligible. Tests
pin the value they assume.

## API

| Endpoint | Access and behaviour |
| --- | --- |
| `GET /api/vision/students/{id}` | Existing access; adds `minor`, `ownConsentActive`, `guardianConsentActive`, `guardianLinkReady`. `enabled`, `noticeVersion`, `consentActive` and `enrolled` follow the minor rule |
| `PUT /api/vision/students/{id}/consent` | Minor: the minor notice with `adultConfirmed: false`; flag off → 400. `granted: false` runs the withdrawal |
| `POST /api/auth/signup/guardian-face` | Signed-in approved, active minor; flag on; 202. 409 names the missing guardian step; 429 problem+json |
| `POST /api/auth/account-links` | Public, CSRF-protected; `GUARDIAN_FACE_WITHDRAWAL` with `email`; 202 for a match and a non-match |
| `POST /api/auth/account-links/inspect` | Consent link: `noticeVersion`, `studentName`, `provider`, `localBackup`. Withdrawal link: `noticeVersion`, `studentNames`. Changes nothing |
| `POST /api/auth/account-links/confirm-contact` | Consent: `token`, `noticeVersion`, `faceConsent: true`. Withdrawal: `token`, `noticeVersion`, `withdrawalConfirmed: true`. 204 |
| `POST /api/admin/guardian-face/inspect` | Admin only; `query` is a Student ID or a login email; 404 generic |
| `POST /api/admin/guardian-face/withdraw` | Admin only; `studentId`, `method` (`IN_PERSON`, `PHONE` or `EMAIL`), `guardianRequested: true`; 204 |
| `PUT /api/auth/signup/profile` | Adds the date of birth guard above |
| `POST /api/auth/register/student` | Adds the duplicate guard for new self-signups |

Links that are unknown, expired, used or stale return the existing uniform invalid-link error.

## Database and rollout

`V14__identity_and_guardian_face_consent.sql` is the only new migration. It:

- creates `guardian_face_consents` (one row per grant, plus withdrawal-only rows for the audit). It
  is application-managed history, not an immutable ledger: direct SQL can change it, and deleting a
  student deletes their history;
- adds `GUARDIAN_FACE_CONSENT` and `GUARDIAN_FACE_WITHDRAWAL` to the `account_links` purposes;
- seeds the `student_signup_gate` lock row and adds an index for the date-of-birth lookup.

Nothing is backfilled from signup permission or any other consent. For databases with the
historical local V7, `scripts/prepare-local-legacy-webcam-migrations.py` maps canonical V14 to
local V15.

Before a production rollout, keep `MINOR_FACE_ENABLED=false` (the production profile does) until the
legal review is done.

## Known limits

- Legacy face-enrollment endpoints are outside the Phase 4C rules:
  - The admin-only `POST /api/students` and `PUT /api/students/{id}` still set the legacy
    `consentGiven` flag without age, guardian-consent or `MINOR_FACE_ENABLED` checks.
  - `POST /api/students/{id}/face-enrollment` and `/face-enrollment/captures` accept photos whenever
    that flag is set.
  - Withdrawal does not delete photos stored through these endpoints, and the date of birth guard
    does not see them once the flag is cleared.
  - This is pre-existing behaviour that Phase 4C does not change. No screen calls these endpoints,
    the current UI creates students with the flag off, and these photos are never used for
    attendance matching. Gating or removing them is a follow-up.
- With CARES, withdrawal does not delete photos stored on the laboratory server.
- The duplicate guard is not identity verification:
  - changed or false details evade it;
  - records without a date of birth or guardians cannot match;
  - guardians after the third, kept only in `student_parent_contacts`, are not compared;
  - it does not merge or delete records;
  - its 409 lets someone who already knows a student's name, date of birth and a guardian contact
    learn that a signup with those details is refused.
- The guardian withdrawal page shows the names of every student who lists that address, also to an
  unverified guardian 2 or 3.
- Age comes from the date of birth the student entered.
- Guardian face history is application-managed, not immutable.
- The guardian request limit per student is shared with Phase 4B guardian verification.

## Validation

Automated checks on the integration branch `dojun-feat/identity-consent` (`940cf32`):

| Check | Result |
| --- | --- |
| `cd backend && mvn -q test` | Passed: 865 run, 0 failed, 8 skipped (7 need `schemaCheck.url`, 1 needs `CV_TEST_SERVICE_URL`) |
| `cd frontend && npm test` | Passed: 562 run, 0 failed, including the module boundary check |
| `cd frontend && npm run build` | Passed |
| Script tests | 13 passed; 7 known Windows errors (`os.O_DIRECTORY`, symlink privilege) |
| `scripts/test-local-legacy-webcam-migrations.py` | Passed: 4 |
| AI service tests | Not run: Phase 4C does not change the AI service |
| PostgreSQL schema harness, including `GuardianFacePostgresTest` | Not run here: needs Docker (Ubuntu CI) |

## Integration check

Claude ran it on 2026-12-12 with real mail, without a camera.

| Item | Value |
| --- | --- |
| Stack | Main checkout `D:\UOA2\2026\Softeng789-ai-classroom-monitoring`, branch `dojun-feat/identity-consent` |
| Commit | `4538a81` (code as in `940cf32`; the later commit adds only these guides) |
| Uncommitted changes | None in tracked files |
| Database | The Phase 4B check database. Flyway applied V14 on first start (13 to 14) |
| Settings | `CV_PROVIDER=local`; explicitly set `MINOR_FACE_ENABLED=true` for the minor-flow checks, except in check 9 |
| Mail | Real SMTP to the tester's own mailbox. The tester passed the one guardian consent link to the agent; no other link or token passed through the agent |
| Browser | The desktop app's built-in browser with size emulation |
| Sizes | Flows at 1440×1000 and 390×844. Overflow on each changed screen at 1180×820, 820×1180, 440×956, 402×874 and 360×780 as well |

Passed:

1. An approved minor (date of birth 2012) opens Face attendance: the minor notice, no "18 or
   older" tick, and a statement that the student's and the main guardian's consents are both
   needed. "Give my consent" stays disabled until the box is ticked. After consent the panel says
   attendance stays manual until the guardian consents and enrollment is done.
2. "Email my guardian a consent link" sends the `GUARDIAN_FACE_CONSENT` link. The first link
   expired after 30 minutes before use; a resend worked.
3. The guardian page from the real email shows the student's name and the notice, and removes the
   token from the address bar. Consent at 390×844 records it. The same link in a new tab shows
   "Link unavailable" (`inspect` 400).
4. The student panel then reads that both consents are active, asks for supervised enrollment,
   shows the 30-day expiry and says the guardian consent has no end date.
5. In the session photo panel, "Face enrollment and consent status" shows the minor with both
   consents as "Ready to enroll" with Enroll face enabled. Students without consent show "No
   active consent" with the button disabled.
6. The sign-in page link "Parent or guardian? Withdraw face-data consent" opens the request form.
   An unlisted address gets the generic reply, which does not say whether the address is listed.
7. Admin guardian withdrawal: lookup by Student ID finds the approved minor, and lookup by login
   email finds a pending student. "Record withdrawal" stays disabled until a request method and
   the confirmation are chosen. Recording it for the pending student returns 204 and says the
   student uses manual attendance. An unknown ID shows "Student not found."
8. Duplicate self-signup: the minor's full name, date of birth and main guardian phone with a new
   login email are refused with 409 and the generic message. A sibling with another name, the same
   date of birth and the same guardian is accepted (201).
9. With `MINOR_FACE_ENABLED=false` (restart), the minor's panel says face attendance is not
   available for students under 18 and offers no consent or guardian link, but keeps the
   withdrawal button. The session panel shows the same minor as "No active consent" with Enroll
   face disabled; the stored consents and otherwise authorised templates are unchanged. To
   re-enable this in the test environment, restart with `MINOR_FACE_ENABLED=true`.
10. Every screen above has no element outside the viewport at all seven sizes.

Not run:

- Camera steps: supervised enrollment of the minor, the adult signup and claim with seven captures,
  and the three withdrawals removing a real template. The built-in browser has no camera, and
  Phase 4C does not change any capture screen. They move to the Phase 4D check, which changes the
  capture screens. Backend tests cover enrollment eligibility and withdrawal.
- The student and guardian-mailbox withdrawals in the UI (backend tests cover them).
- The date of birth guard: no approved student without a date of birth exists locally, because a
  claim requires one. Backend tests cover it.
- The CARES provider.
- Real phones, real tablets and Safari.

Seen during the check, not changed in this pull request:

- The expiry date in the consent panel follows the browser locale (a Korean browser shows
  "2027. 1. 11.."), while other screens use `en-NZ`. The base had the same call.
- The staff photo panel still says "Enroll consenting adult students"; a minor with both consents
  can now be enrolled too.
- The signup guardian step still says "Students under 18 use manual attendance, so no face photos
  are needed." That holds at signup, but a minor can opt in later.
- Staff see "No active consent" when the flag is off; only the student's panel names the reason.
- Local start-up notes: the default local settings pointed at an older database, and Windows had
  reserved ports 8000 and 8080 until WinNAT was restarted.
