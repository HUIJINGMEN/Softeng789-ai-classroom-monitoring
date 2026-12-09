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
  photos. Face photos are for adults only.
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
- A student under 18 signs up with manual attendance and no photos. The adult face pilot rejects
  a minor date of birth.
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
- A first date under 18 is refused while the account has face consent or face registration data.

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

- Some approved students cannot save a date of birth under 18:
  - It happens when the account has face consent and no stored date.
  - The error says to switch to manual attendance, but approved accounts have no such switch. It
    exists only for pending registrations.
  - The student can still save other details with the date left empty.
- The per-student and per-recipient guardian mail limits interact as described above.
- Same-day Student ID reuse is possible, as described above.
- Guardians after the third stay only in `student_parent_contacts`.
- Guardian checks matter for minors only. An adult's guardian details are recorded but never
  verified.

## Validation

Automated checks on the integrated branch:

| Check | Result |
| --- | --- |
| `cd backend && mvn -q test` at `93ecc2c` | Passed: 818 run, 0 failed, 7 skipped (6 need `schemaCheck.url`, 1 needs `CV_TEST_SERVICE_URL`) |
| `cd frontend && npm test` | Passed: 541, including the module boundary check |
| `cd frontend && npm run build` | Passed |
| Script tests | 13 passed; 7 known Windows errors (`os.O_DIRECTORY`, symlink privilege) |
| `scripts/test-local-legacy-webcam-migrations.py` | Passed: 4 |
| AI service tests | Not run: Phase 4B does not change the AI service |
| PostgreSQL schema harness | Not run here: needs Docker (Ubuntu CI) |

The runtime check (real mail, desktop and 390px) is recorded below after it runs.

## Integration check

Not run yet. It runs on a fresh local database where Flyway applies V1-V13.
