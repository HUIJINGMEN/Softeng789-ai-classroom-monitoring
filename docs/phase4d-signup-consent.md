# Phase 4D: signup consent, pending capture and one-step approval

[한국어](phase4d-signup-consent.ko.md)

## Scope and ownership

Phase 4D was rebuilt on Phase 4C (upstream PR #40, `f09b2a0`) as a split task. The earlier 4D build
predates upstream PR #38 and was ported, not merged.

| Part | Implementer | Reviewer | Branch |
| --- | --- | --- | --- |
| Backend and V15 migration | Codex | Claude (code and security review) | `codex-feat/signup-consent` |
| Frontend | Claude | Codex | `claude-feat/signup-consent` |
| Integration, UI check, these guides | Claude | Codex | `dojun-feat/signup-consent` |

Phase 4D adds:

- acceptance of the terms and privacy notice at signup, by the student and by the main guardian;
- face enrollment as the signup default, with a separate path for students under 18;
- capture while the registration is pending, after the guardian's consent;
- one admin approval that sets the Level, the classes, the guardian check and the photo decision;
- one guided capture component for every enrollment camera.

The Phase 4C rule still holds: no face processing for a student under 18 without the student's own
consent, the main guardian's face-data consent and `MINOR_FACE_ENABLED`. Refusing or withdrawing face
processing always leaves manual attendance with the same class access.

## Decisions

| | Decision |
| --- | --- |
| E1 | Built on the PR #40 head, `f09b2a0`. Review fixes to #40 are merged forward. |
| E2 | Face enrollment is the signup default. An adult who signs up alone must consent and submit seven photos; the form says that a student who does not want face recognition asks the school, which creates the account with manual attendance. Claiming a school-created account may choose manual attendance. |
| E3 | With `MINOR_FACE_ENABLED` off (production until the legal review), a minor signs up with manual attendance. After approval, once the flag is on, the student can opt in through the Phase 4C consent panel. |
| E4 | Guided automatic capture runs with the `local` provider only. With CARES, capture stays manual with pose prompts until the teammate explains why the guide was turned off there. |
| M2 | Email attestation (`EMAIL_ATTESTATION`) is enough as the guardian check, also for a minor's face photos. Kept for the prototype; to be confirmed again before release. |
| Contract 10 | A pending minor may correct the main guardian's details without losing face consent until that guardian acts. See "Correcting the main guardian". |

## Signup

`GET /api/auth/registration-options` adds `termsVersion` (`terms-v1`), `privacyVersion`
(`privacy-v1`), `minorFaceEnabled` and `minorNoticeVersion` (the Phase 4C minor notice for the
current provider).

Every self-signup and claim must accept the current terms and privacy notice. The request must not
contain `level` or `classOfferingIds`; the Level stays unset until approval, and a claim keeps the
school's Level and classes. A request without `attendanceMode` is refused.

| Student | `attendanceMode` | Consent and photos |
| --- | --- | --- |
| Adult, new self-signup | `FACE` | Own consent, `adultConfirmed=true`, current adult notice, seven photos. `MANUAL` is refused with the E2 message |
| Minor, new self-signup, flag on | `FACE_LATER` | Own consent under the current minor notice, `adultConfirmed=false`, no photos |
| Minor, new self-signup, flag off | `MANUAL` | No consent, no photos. The face step says face attendance is not yet available for students under 18 |
| Claim of a school-created account | `FACE` or `MANUAL` (adult); `MANUAL` or, with the flag on, `FACE_LATER` (minor) | As above |

`POST /api/auth/account-links/inspect` returns `existingAccount` for a valid `STUDENT_REGISTRATION`
link: `true` when the link belongs to a school-created account, `false` for a new email. The form
offers manual attendance only when it is `true`. The server checks the account link again at
registration.

## Guardian visit

The main guardian (position 1) receives one `GUARDIAN_VERIFICATION` email, sent only when the
student asks for it. One visit records:

- that the visitor is the parent or legal guardian (`guardianAttested`);
- signup permission under `guardian-signup-v1`;
- acceptance of the current terms and privacy notice;
- when face consent is offered (`faceConsentOffered`: a minor on `FACE_LATER`, flag on, own consent
  not withdrawn), a required yes or no under the Phase 4C guardian notice for the current provider
  (`guardianFaceNoticeVersion`).

A yes appends a Phase 4C `GuardianFaceConsent` grant (`GUARDIAN_VERIFICATION_LINK`) for the current
main-guardian revision. A no keeps the signup permission and switches the registration to manual
attendance; the registration continues. Signup permission never implies face consent. Every invalid
link returns the same 400, and a failed validation does not use up the link.

A claimed account that kept a verified main guardian can ask that guardian for face consent from the
pending page ("Email my main guardian about face attendance").

## Pending capture

`GET /api/auth/students/{id}/registration-attendance` adds `captureAllowed` and `faceSetup`:

| `faceSetup` | Meaning |
| --- | --- |
| `NONE` | Manual attendance |
| `AWAITING_GUARDIAN` | A minor waits for the main guardian's permission and face consent |
| `READY_TO_CAPTURE` | Capture is allowed and no photos are waiting |
| `PHOTOS_PENDING` | Seven photos wait for the school's check |
| `PHOTOS_EXPIRED` | The photos (an adult's or a minor's) expired before the check |

For a minor, `captureAllowed` needs: pending, flag on, own consent not withdrawn, the main guardian's
verified email, signup permission and attestation for the current revision, and an open Phase 4C grant
for that revision under the current provider's guardian notice. The relationship is confirmed later,
at approval. With those conditions a minor may also replace photos that are still waiting, or capture
again after they expire. An adult may capture again only after the photos expire.

The student captures on the pending page:

- `POST .../registration-capture-check`: one `image`, the same per-photo check as signup.
- `POST .../registration-captures`: `metadata`, seven `images` (7 MiB in total), `consentGiven=true`,
  the current notice, and `adultConfirmed=true` for an adult. Poses run `front, slight_left, left,
  slight_right, right, chin_up, chin_down`.
- A new submission replaces the waiting photos. Replacing photos that are still waiting keeps the first
  submission's seven-day deadline; a submission after the photos expired starts a new seven-day deadline.
  The latest submission time is the consent time used at approval.
- Limits: checks 60 a minute per student, 60 per IP and 120 in total; submissions 10 an hour per
  student, 30 per IP and 120 in total. Counted in memory per server instance. Over a limit the server
  returns 429 problem+json, `Too many photo requests. Wait and try again.`, without `Retry-After`.

"Use manual attendance" (`PUT .../registration-attendance/manual`) ends the signup-time consent and
deletes the waiting photos.

## Correcting the main guardian

A pending minor on the face path may change the main guardian's email, name or relationship. A phone
change keeps the guardian's revision and changes nothing below.

| The main guardian has… | Saving the change |
| --- | --- |
| not acted yet: no verified email, signup permission, attestation, terms acceptance or Phase 4C grant (even a closed one), and no photos waiting | Creates a new revision. The old verification link stops working (uniform 400). The student's own consent and `FACE_LATER` stay, with no withdrawal row. The status is `AWAITING_GUARDIAN` and the new guardian must give permission and face consent before capture |
| already acted | Ends the student's signup face consent for good, closes open grants, deletes waiting photos and switches to manual attendance. Correcting the details again does not restore it. After approval, the Phase 4C consent panel is the way back |

Changing a secondary guardian affects neither. Opening a link or requesting an email does not count as
acting. When a guardian confirmation and a profile save race, the first commit wins: an old link
returns 400 after the save, and a stale profile save returns 409 after the confirmation.

The pending profile editor reads the registration status and says before saving which row applies.
When the change would end face attendance, or the status cannot be read (whatever the guardian fields
show), saving needs the tick "I
understand that saving ends face attendance for this signup and deletes any face photos waiting for the
school". When a save gives the main guardian a new revision, a minor's open camera closes at once and
its photos are discarded, before the registration is read again; a save that keeps the revision (a
phone number, or a secondary guardian) leaves the camera open. After every save the pending page reads
the registration again and closes an open camera when capture is no longer allowed; a refusal in the
status closes it as soon as the status arrives, even if the profile read is slow or fails. Capture can start only from the latest read: while it
loads the page says "Checking your registration…", and when it fails the page shows the error and "Try
again", and face photos stay off until a read succeeds. Asking for the
guardian email reports "Email requested", because the server only accepts the request (202).

## Withdrawal

Every Phase 4C withdrawal path (student, guardian link, administrator record, manual switch, guardian
change after the guardian acted) also ends the signup-time consent and deletes pending photos in the
same transaction. A withdrawal that changes nothing adds no row. A withdrawn signup consent never comes
back.

## One-step approval

The admin queue (`GET /api/admin/students/pending`) adds `faceSetup` and `guardianCheck {required,
currentStep: DETAILS_REQUIRED | EMAIL_PENDING | SIGNUP_PERMISSION_PENDING | READY}` and drops
`requestedClasses`. `GET /api/admin/students/{id}/registration-face` adds `photoRevision`.

`POST /api/admin/students/{id}/approve`:

```json
{ "identityConfirmed": true, "level": "LEVEL_1", "classOfferingIds": ["<open class>"],
  "guardianConfirmation": "EMAIL_ATTESTATION", "facePhotosApproved": true, "photoRevision": "7" }
```

- `classOfferingIds` is the final list; at least one open class. Active classes left out are kept as
  `WITHDRAWN`. The student's course label is the selected class with the lowest course code.
- `guardianConfirmation` is required when the guardian check is required: `EMAIL_ATTESTATION`,
  `PHONE`, `IN_PERSON` or `ENROLMENT_RECORD`. `EMAIL_ATTESTATION` needs the attestation for the
  current revision; otherwise choose the method the school actually used.
- `facePhotosApproved=true` needs seven pending photos and the reviewed `photoRevision` (400 missing,
  409 changed: reload and review again). `false` deletes the pending photos and approves manual
  attendance.
- Everything runs in one transaction under the student lock and rolls back together. A minor with an
  open grant is face-ready as soon as it commits, and not before.

The approval form loads the student's current Level and classes (a claim keeps the school's) and blocks
approval until they and the open classes have loaded. The admin's confirmation tick is tied to the
chosen Level, classes, guardian method, photo decision and photo revision; changing any of them clears
it. The queue ignores a refresh that started before an approval or rejection. A pending photo set
without all seven photos, or a face row state the form does not know, reads as "Face setup needs
checking": approval stays blocked and "Reload photos" is offered, so photos nobody checked are never
deleted by a manual approval.

## Approval notice

After an approval of a minor commits, the server tries once to email the verified main guardian, on a
background executor and only when SMTP is configured. The email has no link: the student's display
name, approval, whether face attendance is on and how to withdraw. A failed or uncertain send is not
retried. Contacts are never logged.

## Guided capture

Signup, a claim, pending capture and teacher-supervised enrollment share one capture component
(`RegistrationCamera`):

- With the `local` provider, the in-browser guide captures after a one-second hold in the right pose.
  After a rejected photo it waits two seconds before trying again. If the guide fails, "Retry
  automatic capture" and "Capture photo" remain.
- With CARES, the guide is off: pose prompts and "Capture photo".
- "Retake N", "Cancel retake" and "Retake all" work as before. Sound is off until turned on.
- The server checks every photo either way. The guide does not verify liveness.

Teacher-supervised enrollment reads the student's face status when it opens and starts the camera only
when face attendance is enabled and the student's consent is active. If the check fails, it offers "Try
again" and "Close enrollment".

## Policy texts

The frontend owns the visible text of the terms, privacy notice and face notices for students and
guardians (`features/legal-notices`); the server owns the version strings. The texts are drafts with
"TEST ONLY" placeholders and need a legal review before release. They say that minors use the system
with guardian consent and supervision, that entering guardian details sends no email, and, for CARES,
that photos are sent to and stored on the laboratory server, which ClassLens cannot delete remotely.

## Database

`V15__signup_consent_flow.sql`:

- adds `FACE_LATER` to the attendance-mode check;
- creates `signup_consents`: the student's terms and privacy versions and time; the minor signup face
  notice, time and final withdrawal; the guardian revision, attestation and the guardian's terms and
  privacy acceptance. All-or-none checks keep each group whole.

It stores current evidence, not an immutable history. Existing students get no rows. In the local
legacy-webcam overlay the same migration is V16.

## Known limits

- M2: email attestation alone can enable a minor's face photos. Confirm again before release.
- `MINOR_FACE_ENABLED` is `true` in `application.yml` and `false` in `application-production.yml`
  until the minor-face legal review.
- The policy texts are drafts.
- With CARES, photos stored on the laboratory server are not deleted by withdrawal.
- The legacy face-enrollment endpoints remain outside these rules (Phase 4C known limit).
- The guide is off under CARES (E4).
- Capture limits are per server instance.
- `VisionServiceTest.historyIsBoundedAndInvalidChangesDoNotLeaveEvents` can fail when two records share
  a time; its fix (`62db647`) is not in this branch.

## Validation

| Check | Result |
| --- | --- |
| `cd backend && mvn -q test` | Passed (Codex, `6ea422e`): 936 run, 927 passed, 0 failed, 9 skipped (8 need PostgreSQL, 1 needs `CV_TEST_SERVICE_URL`) |
| `cd frontend && npm test` | Passed (`f022480`): 602 run, 0 failed, including the module boundary check |
| `cd frontend && npm run build`, `npx tsc --noEmit` | Passed (`f022480`) |
| Script tests | Codex: 13 passed; 7 known Windows errors (`os.O_DIRECTORY`, symlink privilege) |
| `scripts/test-local-legacy-webcam-migrations.py` | Passed (Codex): 4 |
| AI service tests | Not run: Phase 4D does not change the AI service |
| PostgreSQL schema harness, including `SignupConsentPostgresTest` | Not run here: needs Docker (Ubuntu CI) |

## Integration check

Run on 2026-12-14 in the main checkout on `dojun-feat/signup-consent`. The stack ran the code of `7d0fe47`
(Codex `6ea422e` + Claude `0620a75`); `cddb6fe` adds only the test fix `82fddf8`. Database
`classroom_4b` (V15 applied on start), `CV_PROVIDER=local`, `MINOR_FACE_ENABLED` on (default), account mail
through Brevo. Students used a Chrome incognito window and real webcam captures, guardians opened their links in a
normal Chrome window, and admin steps ran in the built-in browser.

On the integrated tree: frontend tests (602), `tsc` and build passed at `7d0fe47`; `SignupConsentFlowTest`
(64) passed at `cddb6fe`.

| Flow | Result |
| --- | --- |
| Adult signup: 7 automatic captures, then approval | Passed. Approve stays off until Level, class, photo decision and confirm are set; changing the Level clears the confirm. Student ID issued, face profile active, no mail. |
| Minor signup → guardian email → guardian consents on the visit → pending capture → approval (email attestation, face on) | Passed. The guardian got "Face attendance is on." |
| Guardian declines face on the visit | Passed. Manual attendance; the approval mail says face attendance is off. |
| Contract 10: main guardian email corrected before the guardian responds | Passed. The student's own consent stays; the new guardian is still offered the face choice. |
| Contract 10: the old guardian link after that correction | Passed. Error page. |
| Contract 10: main guardian changed after the guardian responded | Passed. Warning and confirm before saving; after saving the capture button disappears, attendance becomes manual and both consents end. |
| Photos replaced after the admin loaded them (390×844) | Passed. Approval refused with the 409 message; Reload photos clears the photo decision and confirm; the replacement keeps the first expiry. |
| Claim of a school-created account (Add student → Help activate account) | Passed. Asks name, password, date of birth and guardians again, returns the account to pending and keeps Level and classes. An under-18 date of birth leads to the guardian path; an adult took 7 photos and was approved. |
| Withdrawal by an admin, by the student and by a guardian's email link | Passed. Each removed the template and ended the consents; classes stayed. |
| Phase 4C route on an approved minor: own consent → guardian face-consent email → teacher supervised enrollment with the guided camera | Passed. Enrolled with own and guardian consent active. The teacher activated through the mail flow (Create account → Activate your account → Staff). |
| Sizes 1440×1000, 1180×820, 820×1180, 440×956, 402×874, 390×844, 360×780 | Passed for the admin queue and review dialog, the photo grid (two per row on phones), signup steps 1–4 for minors and adults and the minor face notice: no horizontal overflow, nothing clipped, actions reachable. |

Not run:

- Signup with `MINOR_FACE_ENABLED=false`: skipped; frontend and backend tests cover it.
- The listed sizes for the pending screen, the guardian visit page and the teacher enrollment camera: they need a
  signed-in student or a live link.
- Real phones, tablets, Safari and CARES.

Found during the check:

- The date-of-birth hint still said every student under 18 uses manual attendance. Fixed with this record.
- The shared table pager is 760 px wide on phones. The card clips it and the "Showing" text stays visible; page
  buttons with several pages were not checked. Not from Phase 4D.
- A guardian who declines face on the visit cannot change it before approval. After approval the Phase 4C route
  applies.
- After a student withdraws in the profile, the consent form appears right below the withdrawal message (Phase 4C
  panel). A tester consented again by mistake; the template stayed deleted.
