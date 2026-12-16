# Phase 4B: student signup, guardians and Student IDs

[한국어](phase4b-student-signup.ko.md)

## Scope and ownership

Phase 4B was rebuilt on upstream main `836b1d7` (PR #38) as a split task.

| Part | Implementer | Reviewer | Branch |
| --- | --- | --- | --- |
| Backend, V13 migration, overlay script | Codex | Claude | `codex-feat/student-signup-guardians` |
| Frontend | Claude | Codex | `claude-feat/student-signup-guardians` |
| Integration, UI check, these guides | Claude | Codex | `dojun-feat/student-signup-guardians` |

The old Phase 4B branches were ported, not merged. They used a caller-supplied Student ID,
Student ID login and a single guardian. This version follows what was agreed with the PR #38
author.

Guardian permission is permission for signup only. It never grants biometric consent, local camera
analysis, observation sharing or live-video sharing.

## Signup policy

- Signup has four steps: Account, About you (date of birth first), Parent or guardian, and Face
  photos. Face photos are for adults only. An adult may choose manual attendance instead, which
  ends signup at the guardian step and sends no photos or face consent.
- Every signup needs a date of birth in the past and one to three guardians. Position 1 is the
  main guardian. Adults also enter a main guardian. This keeps the agreement with the PR #38
  author, and it may become optional for adults later.
- Each guardian needs a name, relationship, valid email and phone number (7 to 15 digits). A
  guardian email must differ from the student's login email and contact email, ignoring case and
  surrounding spaces. Different addresses do not prove guardianship.
- Signup requires accepting the contact information policy `registration-guardian-contact-v1`.
- Age uses the Pacific/Auckland calendar date. The 18th birthday counts as adult. A 29 February
  birthday follows Java `LocalDate.plusYears`. This is the project's workflow threshold, not a
  legal statement about consent age.
- A student under 18 signs up with manual attendance and no photos. Signup refuses face photos or
  face consent with a minor date of birth. This rule covers signup face registration only; photo
  attendance consent is a separate path (see "Known limits").
- Login stays email only. There is no Student ID login and no guardian login.

## Registration, verification and approval

1. A self-signup starts as `PENDING` with no Student ID. The pending screen shows "Issued on
   approval".
2. The pending screen uses the same profile editor as the portal. A minor can send the main
   guardian a verification email from there.
3. The guardian opens the link. Viewing it changes nothing. Confirming needs a CSRF-protected
   POST with signup permission ticked and notice `guardian-signup-v1`.
4. The admin opens the registration's guardian details and checks the relationship
   independently (`ENROLMENT_RECORD` or `IN_PERSON`), then confirms it. Confirmation needs the
   main guardian's current revision, a verified email and signup permission.
5. Approval needs a date of birth. For a minor it also needs the main guardian's email
   verification, signup permission and relationship confirmation. An adult has no guardian
   condition. Approval issues the Student ID.

Verification links are single use and expire after 30 minutes. Each link is bound to the student
and to the main guardian's revision, so a new revision makes an unused link fail. Siblings may
share a guardian email; each student's link and checks stay separate.

Guardian verification has two limits:

- per recipient address: 3 requests an hour (the existing account-mail limit);
- per student: 3 requests, then a one-hour wait.

A request the recipient limit refuses still uses one of the student's 3. Siblings who share a
guardian address therefore reach the wait sooner. Exceeding either limit returns 429
problem+json, and the profile shows the server's message.

## Editing guardians

Pending and approved students use the same rules. They may:

- add guardians, up to three;
- edit every field of every guardian;
- remove guardians 2 and 3.

The main guardian cannot be removed, and at least one guardian must remain.

Saving clears the main guardian's recorded checks as follows:

| Change to the main guardian | Clears |
| --- | --- |
| New email | Email verification, signup permission and relationship confirmation |
| Changed name or relationship that was already recorded | Relationship confirmation only |
| Phone change, or filling a blank name or relationship | Nothing |

A new email, or a change to a recorded name or relationship, also gives the main guardian a new
revision. Before the student saves, the profile editor names the checks the save would clear. If
the student is a minor and the main guardian is not yet verified, the editor also says that a
verification email already sent will stop working.

A main guardian copied by V13 has no revision. The student's next profile save gives it one and
clears no check (`fcd5626`). Guardian verification email and the admin's relationship confirmation
both need this revision, and also need the name and relationship filled in.

The student must accept the contact policy again when either of these is true:

- the main guardian is new or has a new email;
- another guardian has an email that is not among the saved emails.

Removing or reordering guardians 2-3 does not need it. When acceptance is needed, the PUT carries
`contactPolicyAccepted: true` and `contactPolicyVersion: "registration-guardian-contact-v1"`, and
the server records the time.

Date of birth rules:

- A pending student must keep a date in the past.
- An approved student without a date may leave it empty or set it once.
- The student cannot change a stored date.
- A first date under 18 is refused while the account has signup face consent or face registration
  data. Since Phase 4C, an active photo attendance consent or stored face templates also refuse it
  (see "Known limits").

## Admin-created students and claims

Admin create:

- Only admins can create students (`POST /api/staff/students`). Teachers no longer see Add student.
- It requires one to three guardians under the signup rules. They are stored without verification,
  permission or confirmation, and `signupChecksRequired` stays false.
- The account is `APPROVED` at once and receives its Student ID immediately.

A student claims an admin-created record by signing up with the same email and a mailbox-bound
proof. The claim:

- moves the account to `PENDING` and keeps its Student ID, level and classes;
- replaces the admin-entered guardians with the signup's guardians. An unchanged main guardian
  keeps its checks;
- sets `signupChecksRequired` to true (user decision 2026-12-09), so approval needs the same
  checks as a new signup.

Records claimed before this change keep `signupChecksRequired=false`; there is no backfill.

## Student IDs

- Format: the Auckland date as `yyMMdd`, plus a three-digit number `001`-`999`.
- An ID is issued when an admin approves a self-signup or creates a student. Existing numbers are
  kept.
- One `student_number_issuer` row is locked until the student transaction commits, so approvals
  and admin creates never issue the same number.
- The smallest free number of the day is used. A number freed the same day (by a deleted student
  or an admin ID edit) can be issued again. A frozen report snapshot may still show the old
  number. Uniqueness covers current student rows only; numbers can be reused over time.
- When all 999 numbers of a day are taken, issuing returns 503.
- The reservation API, its hourly purge and the reservations table are removed.

## API

| Endpoint | Access and behaviour |
| --- | --- |
| `GET /api/auth/signup/profile` | Student self, including PENDING; no-store |
| `PUT /api/auth/signup/profile` | Student self; `version`, `profile`, optional `contactPolicyAccepted` and `contactPolicyVersion`; 409 on a stale version |
| `POST /api/auth/signup/verification` | Student self; `STUDENT_EMAIL` or `GUARDIAN_VERIFICATION`; 202 |
| `POST /api/auth/account-links/inspect` | Public, CSRF-protected link inspection |
| `POST /api/auth/account-links/confirm-contact` | Public, CSRF-protected; `token`, `signupPermission`, `noticeVersion`; 204 |
| `GET /api/students/{id}/signup-profile` | Admin only; no-store |
| `POST /api/students/{id}/guardian-confirmation` | Admin only; `revision`, `method`, `relationshipConfirmed: true` |
| `POST /api/admin/students/{id}/approve` | Admin only; applies the approval checks above |
| `POST /api/staff/students` | Admin only; the multipart `registration` JSON now includes `guardians` |
| `POST /api/students` | Admin only; the Student ID is issued automatically, the request has no `studentNumber` |

`StudentResponse` no longer exposes `parentContacts`. The reservation endpoint has no handler.

## Database and rollout

`V13__student_signup_guardians.sql` is the only new migration. It:

- makes `students.student_number` nullable;
- adds the profile columns, `signup_checks_required`, `email_verified_at` and `profile_revision`;
- creates `student_guardians` (positions 1-3) and copies the first three `student_parent_contacts`
  rows per student, ordered by `contact_order`:
  - emails are lowercased;
  - name, relationship and revision are left empty;
  - the old table is kept, including any fourth or later contact;
- adds subject binding to `account_links`, plus the `STUDENT_EMAIL` and `GUARDIAN_VERIFICATION`
  purposes;
- seeds the `student_number_issuer` row and drops `student_number_reservations`.

Flyway may not show the aggregate that V13 selects. Run this by hand after migrating and record the
count:

```sql
SELECT count(*) AS students_with_more_than_three_legacy_contacts
FROM (
    SELECT student_id
    FROM student_parent_contacts
    GROUP BY student_id
    HAVING count(*) > 3
) excess;
```

Some databases have the historical local V7. For them,
`scripts/prepare-local-legacy-webcam-migrations.py` maps canonical V12 to local V13 and canonical
V13 to local V14. The PR #38 author's database matches canonical V12 at rank 13 (checksum
`-521208729`, confirmed 2026-12-08). Never reset that database.

Copied guardians need completing: the student adds the name and relationship in the profile. The
same save gives the copied main guardian its revision (see "Editing guardians"). There is no bulk
backfill.

## Known limits

- Before Phase 4C, some approved students could not save a date of birth under 18: the account
  had face consent and no stored date, and the error pointed to a manual-attendance switch that
  approved accounts do not have. Phase 4C closes this. The profile always offers "Use manual
  attendance and withdraw face-data consent", and after it the same save succeeds (see
  [Phase 4C](phase4c-identity-consent.md#date-of-birth-guard)).
- The per-student and per-recipient guardian mail limits interact as described above.
- Same-day Student ID reuse is possible, as described above.
- Guardians after the third stay only in `student_parent_contacts`.
- Guardian checks matter for minors only. An adult's guardian details are recorded but never
  verified.
- Phase 4B alone lets photo attendance consent (`PUT /api/vision/students/{id}/consent`) trust the
  student's own "I am 18 or older" tick without reading the stored date of birth; the Phase 4B UI
  check showed an approved minor recording consent there. Phase 4C closes this gap in both
  directions. A stored minor date of birth needs the minor notice, the main guardian's separate
  face-data consent and `MINOR_FACE_ENABLED`. An active photo attendance consent or stored templates
  block a first minor date of birth until withdrawal. See
  [Phase 4C](phase4c-identity-consent.md).

## Validation

Automated checks on the integrated branch:

| Check | Result |
| --- | --- |
| `cd backend && mvn -q test` at `93ecc2c` | Passed: 818 run, 0 failed, 7 skipped (6 need `schemaCheck.url`, 1 needs `CV_TEST_SERVICE_URL`). Later commits change only these guides and one stylesheet |
| `cd frontend && npm test` at `4fd1d9d` | Passed: 541 run, 0 failed, including the module boundary check |
| `cd frontend && npm run build` at `4fd1d9d` | Passed |
| Script tests | 13 passed; 7 known Windows errors (`os.O_DIRECTORY`, symlink privilege) |
| `scripts/test-local-legacy-webcam-migrations.py` | Passed: 4 |
| AI service tests | Not run: Phase 4B does not change the AI service |
| PostgreSQL schema harness | Not run here: needs Docker (Ubuntu CI) |

The runtime check is recorded in the next section.

## Integration check

Claude ran it on 2026-12-09 with real mail.

| Item | Value |
| --- | --- |
| Stack | Main checkout `D:\UOA2\2026\Softeng789-ai-classroom-monitoring`, branch `dojun-feat/student-signup-guardians` |
| Commits | `7de304f`; the later checks ran on `2ec5de5`, which adds only the stylesheet fix below (served by the Vite dev server, no restart) |
| Uncommitted changes | None in tracked files |
| Database | A new local database. Flyway applied V1-V13 on first start; the bootstrap admin row was added by hand |
| Mail | Real SMTP to the tester's own mailbox. The tester opened every link; no link or token passed through the agent |
| Browser | The desktop app's built-in browser with size emulation; guardian links opened in Chrome |
| Sizes | Flows at 1440×1000 and 390×844. Overflow on each changed screen at 1180×820, 820×1180, 440×956, 402×874 and 360×780 as well |

Passed:

1. Minor self-signup: three steps with no face step, and the contact policy is required. The
   pending screen shows "Issued on approval". The admin cannot tick the identity check or approve
   while guardian checks are pending.
2. Changing a pending minor's main guardian email: the editor warns that a link already sent stops
   working and asks for the contact policy again. Saving without it is refused. After saving, the
   student sends the guardian verification.
3. The guardian opens the link. The admin then sees email verification and signup permission
   confirmed, confirms the relationship (`IN_PERSON`) and approves. The Student ID is `261209003`,
   the smallest free number of the day.
4. Admin create, for a minor and an adult: a main guardian is required and there is no date of
   birth field. Both accounts are approved at once with Student IDs `261209001` and `261209002`.
5. Claim of the admin-created minor through a `STUDENT_REGISTRATION` link: the email is filled in
   and read-only, and a minor date of birth drops the face step. The account becomes `PENDING`
   with its Student ID and class kept, and the login email shows Verified. Approval stays blocked
   until the guardian checks pass. After the guardian link and the admin's `ENROLMENT_RECORD`
   confirmation at 390×844, approval keeps the ID and the class.
6. The approved minor changes the main guardian's relationship: the editor says the relationship
   confirmation will be cleared and does not ask for the policy again. After saving, only the
   relationship confirmation returns to awaiting; email verification and permission stay.
7. Admin Add student with three guardians: no overflow at any size.
8. Every changed screen above has no element outside the viewport at all seven sizes, apart from
   the pre-existing pager listed below.

Found and fixed during the check: the signup guardian step scrolled sideways at every width. The
visually hidden "Parents or guardians" legend took `width: 100%` from `.registration-parents > *`
and, being absolutely positioned, spanned the viewport. `4fd1d9d` (merged as `2ec5de5`) gives it
`width: 1px`. After the fix the step has no overflow at all seven sizes.

Not run:

- The adult claim to the end. The face step needs seven camera captures and the built-in browser
  has no camera. The first three steps passed at 390×844: an adult keeps four steps, and the main
  guardian, the face notice and the contact policy are required.
- The guardian confirmation page layout. The tester opened it in Chrome, and the agent did not see
  it.
- An approved student without a date of birth, and a main guardian copied by V13. A fresh database
  has no such rows. Backend tests cover both.
- The teacher view without Add student. No teacher account was set up.
- The V13 aggregate query. A fresh database has no legacy contacts.
- Real phones, real tablets and Safari.

Seen during the check, already present in upstream `836b1d7` and not changed by Phase 4B:

- With account email on, no screen lets an admin-created student request a `STUDENT_REGISTRATION`
  link (`AuthPage.tsx`). Choosing Student opens self-signup, which returns 403 for an existing
  email. The check called the app's own `requestAccountLink` from the page instead.
- `.pager { min-width: 760px }` extends past the viewport at 440px and below. With one page its
  text stays visible.
- Add student stays disabled while no class exists.
- A student without classes shows a blank "1 class" in the directory (`StudentService.java`).
- For a claimed record, the registration queue shows the record's creation time as Submitted and
  "No classes requested", although the admin-assigned classes are kept.
- Photo attendance consent accepts a minor's "18 or older" tick (see "Known limits"; Phase 4C
  closes this).
