# Phase 4D: signup consent, pending capture and one-step approval

[한국어](phase4d-signup-consent.ko.md)

## Scope and ownership

Phase 4D was rebuilt on Phase 4C (upstream PR #40, `f09b2a0`) as a split task. The earlier 4D build
predates upstream PR #38 and was ported, not merged. Version 2 (v2) merges upstream PR #41 (`ae473db`:
the self-hosted vision API and its signup camera) into both parts and follows the sync decisions S1–S4.

| Part | Implementer | Reviewer | Branch (v1 → v2) |
| --- | --- | --- | --- |
| Backend and V15 migration | Codex | Claude (code and security review) | `codex-feat/signup-consent` → `codex-feat/signup-consent-v2` |
| Frontend | Claude | Codex | `claude-feat/signup-consent` → `claude-feat/signup-consent-v2` |
| Integration, UI check, these guides | Claude | Codex | `dojun-feat/signup-consent` → `dojun-feat/signup-consent-v2` |

Phase 4D adds:

- acceptance of the terms and privacy notice at signup, by the student and by the main guardian;
- a choice of face or manual attendance at signup, with a separate face path for students under 18;
- capture while the registration is pending, after the guardian's consent;
- one admin approval that sets the Level, the classes, the guardian check and the photo decision;
- one camera, from PR #41, for signup and pending capture; teacher-supervised enrollment keeps its own
  camera and opens it only after a readiness check;
- in v2, three small action-feedback changes (U1–U3).

The Phase 4C rule still holds: no face processing for a student under 18 without the student's own
consent, the main guardian's face-data consent and `MINOR_FACE_ENABLED`. Refusing or withdrawing face
processing always leaves manual attendance with the same class access.

## Decisions

| | Decision |
| --- | --- |
| E1 | Built on the PR #40 head, `f09b2a0`. Review fixes to #40 are merged forward. v2 merges PR #41 (`ae473db`) as a merge commit. |
| S1 | Every self-signup and claim, adult or minor, may choose manual attendance without photos. This replaces E2, under which a new adult had to choose face. |
| S2 | `MINOR_FACE_ENABLED` defaults to `false`, as PR #41 set it, and stays off in production until the legal review. With it off a minor signs up with manual attendance and can opt in after approval through the Phase 4C consent panel once the flag is on. This replaces E3's local default of `true`. |
| S3 | The PR #41 camera is the base for signup and pending capture. This replaces E4, under which only the `local` provider had a guide. See "Guided capture". |
| S4 | OpenVINO is for adults only. Under OpenVINO a minor gets no face consent request, capture, photo submission or face approval, even with the flag on. The signup and the guardian's signup permission continue. |
| M2 | Email attestation (`EMAIL_ATTESTATION`) is enough as the guardian check, also for a minor's face photos. Kept for the prototype; to be confirmed again before release. |
| Contract 10 | A pending minor may correct the main guardian's details without losing face consent until that guardian acts. See "Correcting the main guardian". |

## Signup

`GET /api/auth/registration-options` adds `termsVersion` (`terms-v1`), `privacyVersion`
(`privacy-v1`), `minorFaceEnabled` and `minorNoticeVersion` (the Phase 4C minor notice for the
current provider). Since PR #41, `provider` can also be `openvino`. "Minor face available" below means
the flag is on, the provider is `local` or CARES and face registration is configured.

Every self-signup and claim must accept the current terms and privacy notice. The request must not
contain `level` or `classOfferingIds`; the Level stays unset until approval, and a claim keeps the
school's Level and classes. A request without `attendanceMode` is refused.

| Student | `attendanceMode` | Consent and photos |
| --- | --- | --- |
| Adult, new self-signup or claim | `FACE` or `MANUAL` | `FACE` (offered while face registration is available): own consent, `adultConfirmed=true`, current adult notice, seven photos. `MANUAL`: no face consent, no photos |
| Minor, new self-signup or claim, minor face available | `FACE_LATER` or `MANUAL` | `FACE_LATER`: own consent under the current minor notice, `adultConfirmed=false`, no photos |
| Minor, minor face not available (flag off, OpenVINO, or face not configured) | `MANUAL` | No consent, no photos. The form says face attendance is not available for students under 18 right now |

The face step links to manual attendance ("Prefer not to use face photos?" and the camera's "Use manual
attendance"), so a student can switch without leaving the form.

`POST /api/auth/account-links/inspect` returns `existingAccount` for a valid `STUDENT_REGISTRATION`
link: `true` when the link belongs to a school-created account, `false` for a new email. Since S1 the
form offers manual attendance either way. The server checks the account link again at registration.

## Guardian visit

The main guardian (position 1) receives one `GUARDIAN_VERIFICATION` email, sent only when the
student asks for it. One visit records:

- that the visitor is the parent or legal guardian (`guardianAttested`);
- signup permission under `guardian-signup-v1`;
- acceptance of the current terms and privacy notice;
- when face consent is offered (`faceConsentOffered`: a minor on `FACE_LATER`, minor face available,
  own consent not withdrawn), a required yes or no under the Phase 4C guardian notice for the current provider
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

For a minor, `captureAllowed` needs: pending, minor face available, own consent not withdrawn, the main guardian's
verified email, signup permission and attestation for the current revision, and an open Phase 4C grant
for that revision under the current provider's guardian notice. The relationship is confirmed later,
at approval. With those conditions a minor may also replace photos that are still waiting, or capture
again after they expire. An adult may capture again only after the photos expire.

When the face path can no longer finish (a minor while minor face is not available, or an adult while
face registration is off), the pending page says so, hides the capture button and points to manual
attendance. It never asks the student to wait for it. For a minor it says whether the main guardian's signup
permission is still needed: a guardian who has not verified yet gives it through "Send main guardian verification",
and a verified guardian is not offered another email, which the server refuses on a closed path.

The student captures on the pending page with the signup camera:

- `POST .../registration-capture-check`: one `image`, the same per-photo check as signup (under
  OpenVINO it also checks the expected pose). The pending check never sends the public signup's
  `adultConfirmed`.
- `POST .../registration-captures`: `metadata`, seven `images` (7 MiB in total), `consentGiven=true`,
  the current notice, and `adultConfirmed=true` for an adult. Poses run `front, slight_left, left,
  slight_right, right, chin_up, chin_down`.
- A new submission replaces the waiting photos. Replacing photos that are still waiting keeps the first
  submission's seven-day deadline; a submission after the photos expired starts a new seven-day deadline.
  The latest submission time is the consent time used at approval.
- Limits: checks 60 a minute per student, 60 per IP and 120 in total; submissions 10 an hour per
  student, 30 per IP and 120 in total. Counted in memory per server instance. Over a limit the server
  returns 429 problem+json, `Too many photo requests. Wait and try again.`, without `Retry-After`.

On the pending page:

- 413 or 429 on the submission: the seven photos stay, the server's message is shown and nothing is
  sent again on its own.
- 422 naming a photo (`Capture N of 7 …`): only that photo is reopened, with the server's detail.
- 409 on the submission: the registration changed. The page reads the status again and closes the camera
  when capture is no longer allowed.
- 401, 403 or 409 on a per-photo check: the permission may be gone, so the camera closes at once and the page
  reads the status again. Still allowed reopens it with the photos already taken; a refusal or a failed read
  clears the consent tick and the photos, and a late check answer is ignored.
- Any other failed per-photo check, including 429 and 503, stops automatic capture until the student
  resumes it.

"Use manual attendance" (`PUT .../registration-attendance/manual`) ends the signup-time consent and
deletes the waiting photos. In v2 a confirmation comes first (U3).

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
guardian email reports "Verification email requested. Ask your guardian to check their inbox and spam
folder.", because the server only accepts the request (202).

## Withdrawal

Every Phase 4C withdrawal path (student, guardian link, administrator record, manual switch, guardian
change after the guardian acted) also ends the signup-time consent and deletes pending photos in the
same transaction. A withdrawal that changes nothing adds no row. A withdrawn signup consent never comes
back.

## One-step approval

The admin queue (`GET /api/admin/students/pending`) adds `faceSetup` and `guardianCheck {required,
currentStep: DETAILS_REQUIRED | EMAIL_PENDING | SIGNUP_PERMISSION_PENDING | READY}` and keeps
upstream's `requestedClasses`: the course codes of the student's pending class requests, empty when there are none.
Each queue row shows them as "Requested classes" (nothing when there are none), the approval dialog shows them
(or "none"), and the queue search matches them, but the administrator still picks the actual classes, sent as
`classOfferingIds`; they are never filled in from the request. `GET /api/admin/students/{id}/registration-face` adds `photoRevision`.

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
it, even a change back to the ticked values. The queue ignores a refresh that started before an approval or rejection. A pending photo set
without all seven photos, or a face row state the form does not know, reads as "Face setup needs
checking": approval stays blocked and "Reload photos" is offered, so photos nobody checked are never
deleted by a manual approval. A fast double click or Enter sends one approval or rejection, and a toast
confirms the decision after the review closes (U1, U2). A failed rejection shows its reason inside the
reject dialog; closing it or opening another student's clears it.

The queue also reads `registration-options` once. A minor's face step that waits for consent or photos while
students under 18 cannot use face attendance, or expired photos while face registration is off, reads as "Face
attendance unavailable", and the dialog says approval uses manual attendance. Photos already sent can still be
decided. Until the options load, the queue keeps the ordinary wording, which no longer says "waiting" ("No guardian
face consent yet").

## Approval notice

After an approval of a minor commits, the server tries once to email the verified main guardian, on a
background executor and only when SMTP is configured. The email has no link: the student's display
name, approval, whether face attendance is on and how to withdraw. A failed or uncertain send is not
retried. Contacts are never logged.

## Guided capture

Signup, a claim and pending capture share the PR #41 camera (`RegistrationCamera`). The pending page
passes its own check path and none of the public signup's consent fields.

- OpenVINO (adults only): capture is automatic and the server also checks each photo's pose. A
  correctable rejection (blur, lighting, pose and similar) is tried again after a pause, with a direction
  hint for the pose. A failed request stops automatic capture until "Resume auto capture". There is no
  manual shutter.
- `local`: "Start auto capture" runs the in-browser guide; "Capture photo" is there whenever automatic
  capture is not running.
- CARES: pose prompts and "Capture photo"; no automatic capture.
- Per-photo retakes, "Cancel retake" and "Retake all photos" work with every provider. A final
  submission that names a photo (`Capture N of 7 …`, 422) reopens only that photo.
- The camera's "Use manual attendance" switches the signup form to manual attendance; on the pending page
  it opens the U3 confirmation.
- The server checks every photo either way. No guide verifies liveness.

Teacher-supervised enrollment keeps the PR #41 camera and API (`POST
/api/vision/students/{id}/capture-check`, unchanged). Before the camera opens it reads the student's face
profile again (`enrollmentReadiness`: face attendance enabled and consent active). A profile that is not
ready gets the reason and no camera; a failed read offers only "Try again" and "Close enrollment". It
asks for no signup adult confirmation and forces no pose check.

## Action feedback (v2)

v2 adds these three changes and nothing more; other convenience work moves to Phase 4E.

- U1, results: an action whose result is easy to miss says so after the request ends, in a status line
  beside the button or in the page's toast, and only once. The profile editor shows "Profile saved."
  beside Save and email results beside the email buttons. An email request says "Verification email
  requested. Ask your guardian to check their inbox and spam folder." ("Check your inbox and spam folder."
  for the student's own email): the server only accepts it (202), so the page never says it was
  delivered. The admin guardian review says "Relationship check recorded.", and approve or reject shows a
  toast after the review closes. Failures keep their reason and a way to try again. Signup, the guardian
  visit and assisted activation already change the screen or confirm, so they get nothing new.
- U2, progress and single requests: the pressed button says what is happening ("Saving…", "Requesting
  email…", "Submitting securely…", "Switching…", "Approving…", "Rejecting…"), and a guard sends one
  request however fast the button or Enter is pressed. Only the same action and conflicting ones are
  locked: the pending guardian email and the manual switch do not lock each other. After a failure or a
  timeout the action can be tried again. Server checks are unchanged.
- U3, manual switch confirmation: on the pending page, "Use manual attendance" (or the camera's link)
  opens "Switch to manual attendance?" before the existing PUT. It says the signup face consent ends. It
  says the waiting ClassLens photos are deleted only when photos are waiting ("Remove photos and switch"),
  and then adds that copies the CARES laboratory service may keep are not deleted from here. Cancel, Esc
  and the close button send nothing; confirm sends one request. A failure keeps the dialog open with the
  reason and is never shown as done. The first signup's manual choice and the other withdrawal paths get
  no such dialog.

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
- `MINOR_FACE_ENABLED` is `false` in `application.yml` and `application-production.yml` (S2) until the
  minor-face legal review. Turn it on only for a local or test stack.
- The policy texts are drafts.
- With CARES, photos stored on the laboratory server are not deleted by withdrawal.
- The legacy face-enrollment endpoints remain outside these rules (Phase 4C known limit).
- CARES has no automatic capture (S3).
- Capture limits are per server instance.
- `VisionServiceTest.historyIsBoundedAndInvalidChangesDoNotLeaveEvents` can fail when two records share
  a time; its fix (`62db647`) is not in this branch.
- Templates enrolled under OpenVINO do not match under the Local provider, and the reverse. Switching provider
  needs new enrollments.
- `pip check` in the OpenVINO environment reports that MediaPipe asks for `opencv-contrib-python`. The project
  keeps `opencv-python-headless` to avoid two OpenCV installs; MediaPipe and the model checks run (2026-12-21).
- The admin queue's keyboard scroll uses `matches(':focus-visible')`, which Safari before 15.4 rejects with a
  console error. Left for Phase 4E.

## Validation

v2, on the integration branch `dojun-feat/signup-consent-v2`. Each run used an export of the commit named:

| Check | Result |
| --- | --- |
| `cd frontend && npm test` | Passed (`f235737`, the last code commit): 643 run, 0 failed |
| `cd frontend && npm run build`, `npx tsc --noEmit`, module boundary check | Passed (`f235737`) |
| `cd backend && mvn -q test` | Passed (`d134d9c`): 959 run, 0 failed, 10 skipped (8 need PostgreSQL, 1 synthetic video, 1 `CV_TEST_SERVICE_URL`) |
| AI service tests | Passed (`d134d9c`): 176 run, 2 skipped (symlink privilege, real model) |
| Script tests | `d134d9c`: 13 passed; 7 known Windows errors (`os.O_DIRECTORY` 6, symlink privilege 1) |
| `/security-review` against upstream main | No findings (`d134d9c`) |
| PostgreSQL schema harness, including `SignupConsentPostgresTest` | Not run here: needs Docker (Ubuntu CI) |

Only frontend files and documentation changed after `d134d9c`. The backend, AI service and scripts are unchanged.

v1, before PR #41:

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

### v2 (2026-12-17 to 2026-12-21)

Main checkout, branch `dojun-feat/signup-consent-v2` (from `248ec7b`):

- `d134d9c` merges Claude `5875e66` and Codex `0c472e6`.
- `d39cf35`, `57799d3` and `f235737` merge Codex's UI fixes `c6185cf`, `97cd534` and `24eb105`.

Database `classroom_4b`, `CV_PROVIDER=local`, `MINOR_FACE_ENABLED` off (the code default) unless a row says
otherwise, account mail through Brevo. Codex ran the checks with Jun, who handled sign-ins, mailboxes, the webcam and
the approval decisions. Test addresses, links, passwords, student IDs and photos are not recorded.

Real stack (Local provider, real API, database and mail):

| Flow | Result |
| --- | --- |
| Minor signup with manual attendance → student and main guardian verification email → guardian signup permission | Passed. Each request ran once and returned 202 with the "requested" notice; both mails arrived and both links worked. The pending screen kept Verified and Confirmed after a reload, and the mail buttons disappeared. |
| Pending screen before and after verification, 7 sizes | Passed: no horizontal overflow, nothing clipped or covered. |
| Main guardian edit: phone only versus email | Passed. Only the email edit warned that verification restarts; nothing was saved. |
| Approval: Level 1, TEST 4B, email attestation, manual attendance | Passed. Approve stayed off without Level or class; changing Level, class or guardian method cleared the tick; cancelling a rejection sent nothing. One approval request returned 200, the Toast showed and the row left the queue. Student ID issued, one class assigned. |
| Approval notice to the guardian | Passed. One mail arrived and said face attendance is off. |
| An older `FACE_LATER` registration with minor face off | Passed in the queue: "Face attendance unavailable" with the guardian's email check. Capture after the student signs in again was not checked. |
| Teacher account: created, activated through the one-time link, added to TEST 4B | Passed. |
| Supervised enrollment for a student without consent, as that teacher (table at 1440×1000, list at 390×844) | Passed. "No active consent", Enroll face disabled at 7 sizes, no camera stream, no writes. |
| Camera permission blocked at signup | Passed. Retry camera and Use manual attendance appeared at all seven sizes. At 1440×1000 and 390×844, retrying and then choosing manual attendance returned to the signup form. |
| Admin queue keyboard (`c6185cf`, `97cd534`) | Passed. At widths of 1440, 1180 and 820 px, the focused sort button stayed clear of the sticky actions during Tab and Shift+Tab navigation. Each of the four headers was clicked twice per width, for 24 sort changes in total. |
| Minor `FACE_LATER` signup with `MINOR_FACE_ENABLED` on (`d134d9c`, 2026-12-17) | Passed up to consent. With `MINOR_FACE_ENABLED` on in Local, a `FACE_LATER` signup returned 201. The camera and capture button were hidden before guardian permission. Jun confirmed student verification and guardian consent. Signing back in as the student and capturing photos after consent was not tested. |

Real stack with OpenVINO (on `57799d3`; Spring's face calls went to a separate OpenVINO worker, and Local was
restored afterwards):

| Flow | Result |
| --- | --- |
| OpenVINO 2025.4.1 and MediaPipe 0.10.32 in a separate environment | Passed: model checksums, CPU inference; `test_openvino_face.py` (4) and `test_registration_pose.py` (5). `pip check`: see Known limits. |
| Signup check without `expectedPose` | 400. |
| Minor signup with minor face off | Manual attendance only; no face consent asked. |
| Adult signup with Jun's webcam: 7 automatic captures and submit | Passed. 17 photo checks, one signup request, 201. |
| Admin review and face approval (1036×711) | Passed. 7 photos loaded; Approve stayed off until Jun checked the photos and identity; one request with `photoRevision`, 200. The profile shows face enrollment complete; Level 1 and one class. |

Browser checks with a mocked API (Codex's isolated Chrome running the real frontend code with mocked responses,
synthetic profiles and a virtual camera; nothing reached the server):

| Flow | Result |
| --- | --- |
| The v2 checklist rows A1–A7, B1–B5, C1–C4 and C6 at 1440×1000 and 390×844; layout at the other 5 sizes | Passed. Includes the per-photo 422 retake, 409 re-read, 429 and 503 stopping automatic capture, U1–U3 and the closed face path. C5 needs real mail (see above). |
| Admin queue layout (`c6185cf`, `97cd534`) | Passed. Two synthetic applicants changed order when sorting. At all four phone sizes, a long email address and two requested class codes wrapped without truncation. |
| Signup camera on short screens (`24eb105`): the 7 sizes and 6 laptop sizes (1036×711, 1280×700, 1280×820, 1366×768, 1536×730, 1024×600) | Passed. At all 13 sizes, the face guide was centred in the preview and the sound button at the bottom right was visible without scrolling. |

Claude rechecked the merged camera fix at `f235737` in the built-in browser, which has no camera: at 1036×711,
1280×700 and the 7 sizes the preview stays in the first screen with no horizontal overflow and the guide centred.
The sound control only shows with a camera, so it was not seen there.

Found and fixed during the v2 check:

- Admin queue: emails and requested classes were cut off, and on tablets the sticky actions covered the Submitted
  sort button and date (`c6185cf`).
- Admin queue: Tab could leave a sort button under the sticky actions (`97cd534`).
- Signup camera: on short laptop screens the bottom of the preview fell below the first screen (`24eb105`).

Not run in v2:

- Real phones and tablets, Safari.
- OpenVINO kiosk and attendance matching, RTMPose, CARES.
- On a real stack with `MINOR_FACE_ENABLED` on: signing back in as the student and capturing photos after guardian consent.
- Supervised capture of a consenting student by a teacher.
- 409, 422, 429 and 503 caused with real data (covered by tests and the mocked checks).
- The PostgreSQL schema harness and Ubuntu-only scripts.

### v1 (2026-12-14)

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
