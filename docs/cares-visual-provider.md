# CARES visual provider

## Current selection

CARES is a retained, opt-in provider, not the current visual API default. Select
`CV_PROVIDER=cares` and `CV_POSE_PROVIDER=cares` explicitly in Spring and FastAPI. In that
configuration the local backup can take over face work while CARES is unreachable, if allowed by
`CV_FALLBACK_PROVIDER`; see [Local backup](#local-backup-on-by-default). The current configuration
sets `none`. YuNet/SFace
model assets, local `LegacyLocalFaceEngine`, the MediaPipe worker and the eye/head experiment
are retained. They are not initialized while CARES is selected with the backup turned off. Text/report/chat providers are
unchanged. No existing face profiles or attendance records are migrated/deleted
by this switch.

The browser reads the selected provider from the authenticated face-profile API;
it does not know the laboratory IP or internal service keys.

On 24 November 2026 the user authorized the runtime switch after blank-image FACE
and HPE requests succeeded through the shared Tailscale device at
`100.110.91.42:8001`. Runtime selection must still be verified after each restart.
During staged upgrades, the browser recognizes the old
backend's `adult-pilot-v1` notice without provider metadata as the old local mode.
The new backend always declares its provider. A CARES error or disabled CARES
configuration never selects the local mode; only the explicit local backup below can
answer while CARES is unreachable.

```text
Browser -> Spring (session, CSRF, consent, roster, attendance review)
        -> FastAPI (CV_SERVICE_KEY, bounded images, provider normalization)
        -> CARES TCP (FACE / HPE only)
```

## Components

| File/module | Responsibility |
| --- | --- |
| `ai-service/app/vision_ai/settings.py` | Explicit provider, host, port, deadlines and box layout |
| `app/vision_ai/cares/tcp_transport.py` | Length/echo protocol, request IDs, bounded reads, deadlines; no enrollment retries |
| `app/vision_ai/cares/image_input.py` | JPEG/PNG validation, orientation and compression below 600,000 bytes |
| `app/vision_ai/cares/face_provider.py` | FACE operations, opaque enrollment references, roster filtering, review candidates |
| `app/vision_ai/cares/pose_provider.py` | HPE requests and bounded numeric keypoints; no action labels |
| `app/vision_ai/provider_selection.py` | Selects the visual provider; imports the local engine only for the local provider or the local backup |
| `app/vision_ai/failover.py` | Optional local backup: dual enrollment, outage detection, per-request switch to the local model |
| `app/vision_ai/frame_analysis.py` | Combines CARES face detections and pose keypoints for a camera frame |
| Spring `FaceEnrollmentContract` / `VisionProviderPolicy` | Validate encrypted payloads and exclude profiles from another provider |
| Spring `CaresFrameService` / `CaresVisionController` | Ephemeral, authorized frame/pose requests; no record writes |
| `frontend/.../cameraProvider.ts` / `caresCameraSession.ts` | Camera lifecycle, one upload in flight, abort and stale-result handling; no browser model fallback |

## Configuration and running

Set the following in the **process environment**, not only in `.env.example`:

```dotenv
CV_PROVIDER=cares
CV_FALLBACK_PROVIDER=local     # the default; none = CARES only
CARES_HOST=100.110.91.42
CARES_PORT=8001
CARES_CONNECT_TIMEOUT_SECONDS=5
CARES_REQUEST_TIMEOUT_SECONDS=30
CARES_OPERATION_TIMEOUT_SECONDS=75
CARES_FACE_BOX_FORMAT=xyxy
```

Spring additionally requires `CV_ENABLED=true`, its existing `CV_SERVICE_KEY`
and `CV_ENCRYPTION_KEY`. FastAPI requires the same `CV_SERVICE_KEY`. Retain all
existing database/auth/text-provider settings. Never expose these keys using a
`VITE_` variable. Spring does not automatically load the root `.env`.

From `ai-service`, install `requirements-cares.txt` into the existing venv (no
local CV weights/OpenCV are required), then run:

```sh
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --env-file ../.env
.venv/bin/python scripts/check_cares.py
```

Restart both Spring and FastAPI after changing provider configuration. A running
old process is not switched by editing the source or `.env.example`.

The check script generates a blank image and calls FACE detect and HPE only. It
does not enroll identities, upload the sample people in Finn's ZIP, or print
returned names/image bytes. The server needs a campus-network route or the VPN
arranged with Finn. There is no public Internet endpoint in the supplied package.

## Face enrollment and attendance

- Old local embeddings are not compatible with the laboratory's stateful face
  directory. They remain stored but are not offered to the CARES provider. Existing
  students must read the new laboratory notice and complete new enrollment.
- All seven captures are checked for exactly one detected face before writes.
  A fresh `classlens_<random UUID>` identifies the remote enrollment, not a name,
  email or student number. This is pseudonymous, not anonymous, biometric data.
- The adapter sends the seven enrollment photos under that reference and stores
  only the reference in the encrypted ClassLens profile payload. `cares-face-v1`
  identifies this adapter contract, not the actual server model/version.
- The laboratory may search its wider face directory. The adapter maps only the
  currently authorized, consenting roster references to student IDs. Outsiders
  become UNKNOWN; their server names are not returned to the browser.
- A server name without a numeric similarity remains a candidate with a null
  score. The UI does not invent a confidence percentage. Repeated identities in
  one frame require review. Teacher confirmation remains necessary to write
  photo attendance or approve a student check-in. Manual attendance remains.
- The laboratory client exposes no liveness check, automatic seven-pose check,
  cross-capture identity guarantee or measured accuracy. The teacher must inspect
  the captures and verify the participant in person.

## Remote retention needs laboratory support

Finn's README states that FACE enroll stores photos under
`models/face/known_faces/<name>/`. The supplied interface has **no delete operation**.
Withdrawal/expiry/rejection removes the relevant ClassLens reference and pending
review data, but cannot claim to delete the laboratory copies. The consent UI
states this. Arrange a remote deletion/retention procedure with Finn before real
participant enrollment. This includes rejected registrations and partly completed
enrollments: if a write times out, the server may already have saved a photo. The
adapter never retries an ambiguous enrollment write or activates a partial result.
Remote orphan cleanup requires laboratory administration; it is not implemented
by fabricating a delete command.

The supplied protocol has no authentication or TLS. Use the approved private
network path; do not expose or port-forward the service to the Internet.

## Pose and camera observations

The existing student Camera & activity entry now selects laboratory FACE detect
and HPE instead of loading MediaPipe. Users explicitly consent to sending sampled
frames to the lab. One request is in flight; hidden/muted/frozen frames and delayed
replies reset observation timing. Stop/unmount/withdrawal aborts pending uploads,
discards late replies and releases the camera. Existing optional metadata sharing
and WebRTC video sharing remain separate controls.

`POST /api/vision/students/{id}/camera-frame` requires student-self authentication,
CSRF, adult confirmation and laboratory-processing consent. It returns face boxes
and HPE keypoints. `POST /api/vision/sessions/{id}/pose` requires authorized staff
access to that session and capture consent. These routes do not save images,
attendance, health incidents or behaviour events. ClassLens does not record
video through them; the laboratory's inference logging policy is separately owned.

The keypoint order, coordinate units and per-person tracking are not documented
in the supplied clients. The adapter preserves a bounded numeric array under
`provider-keypoints-v1` and always returns `events: []`. It does **not** label
fighting, falling, attention, fatigue or sleep. Local head-angle/eye experiments
are inactive in laboratory mode. A temporal event classifier is a separate future
module after the real HPE schema and labelled cases have been verified.

## Local backup (on by default)

With `CV_PROVIDER=cares`, Spring and FastAPI both enable the local backup unless
`CV_FALLBACK_PROVIDER=none` is set. Set the same value in both processes. With
`CV_PROVIDER=local` there is no backup, and `CV_FALLBACK_PROVIDER=local` is rejected.

- **Enrollment** (registration and teacher-supervised): the local model checks quality and
  creates seven encrypted templates first, then CARES enrolls. The profile version is
  `cares-face-v1+<local model version>` when both succeed, or the local model version alone
  when CARES is unreachable. CARES writes are still never retried. Both parts are stored in
  the existing encrypted template column, so no migration is needed.
- **Capture checks** use the local quality rules (face size, blur, lighting), so every
  accepted photo can also produce a backup template.
- **Recognition** (photo attendance, student check-in, kiosk): CARES matches every student
  with a CARES reference. Students enrolled while CARES was down have only backup templates;
  the local model matches just those students on the same photo, and the two results are
  merged face by face (a modest box overlap, or one box's centre inside the other, counts as
  the same face, so a one-person kiosk capture stays one face). If the two models name
  different students for one face, it becomes `UNCERTAIN` with `MODEL_DISAGREEMENT` for the
  teacher to decide. When CARES fails during the request, the local model answers for every
  student with backup templates. Results carry `provider` (`cares`, `local` or `cares+local`)
  and `fallback`; the teacher photo review notes when the backup contributed. Kiosk code is
  unchanged: it calls the same recognition path.
- **Consent coverage**: backup templates are used only under the backup notices; a profile
  with only a CARES reference also works under the older CARES notices.
- **Outage detection**: after a connection or protocol failure, CARES is skipped for
  30 seconds. The next request after that tries CARES again, and one success restores it.
  A busy laboratory (both connection slots in use) uses the backup for that request without
  marking CARES as down.
- **Camera observation**: face boxes fall back to the local model and `pose` is `null`,
  because there is no local pose model. Teacher classroom pose requests still return 503
  during an outage.
- **Consent**: the notices become `registration-adult-pilot-cares-backup-v1` and
  `adult-pilot-cares-backup-v1`, which add: "We also keep an encrypted face template on the
  ClassLens server, used only when the laboratory service is unavailable. Withdrawing consent
  deletes it." Profiles under the older CARES-only notices keep working through CARES but
  have no backup. To add one, the student consents again under the new notice and is
  enrolled again. Withdrawal deletes the ClassLens copy (reference and backup template);
  laboratory photos still need laboratory staff.
- The local model files (`CV_MODEL_DIR`) load with the first face request. A missing or
  altered file fails that request with 503 instead of surfacing later during an outage.

## Live integration evidence

During the runtime switch on 24 November, HPE through the running adapter returned
HTTP 200 for a synthetic blank image. The upgraded laboratory FACE module returned
`ERR` with `cannot unpack non-iterable NoneType object` for the same blank input;
the adapter correctly returned 502, without a fabricated NO_FACE result or local
fallback. Earlier FACE smoke results do not establish current-server compatibility.
Real-person FACE detection/enrollment and reviewed attendance remain unverified.

### Historical local database compatibility

This Mac's database already contains `V7__live_camera_attendance.sql` (checksum
`-368779965`), not the standard repository's voluntary-webcam V7. The opt-in local
launcher setting `CLASSLENS_LOCAL_LEGACY_WEBCAM_MIGRATIONS=true` calls
`scripts/prepare-local-legacy-webcam-migrations.py`: V1–V6 remain byte-for-byte,
the archived live-camera V7 is preserved, and the standard webcam V7/V8 become
local V8/V9 in a temporary filesystem overlay. Standard classpath SQL stays unchanged.
Flyway validation, transactions and ORM validation stay enabled; no ledger repair,
baseline, table deletion or data reset is performed. This setting must persist on
this database's restarts. A future canonical migration requires explicit mapping
review; the preparer refuses unexpected versions rather than guessing.

The approved upgrade applied local V8 and V9 successfully and passed ORM
validation. All 50 pre-existing public application tables retained their row
counts (766 rows total). A full pre-upgrade PostgreSQL dump and per-table counts
are in the ignored `data/local-cv/backups/before-cares-20261124-v4e723gd/` directory.
The local frontend proxy, backend health and registration-options endpoints
returned 200, with `registration-adult-pilot-cares-v1` active. The synthetic capture
request through the frontend proxy returned the sanitized 503 manual-attendance
message when CARES FACE rejected the blank image. This is a verified failure path,
not a successful face/attendance acceptance test.

On 24 November 2026, FACE detect, capture rejection for a blank image, empty-roster
FACE recognize, and HPE keypoints returned valid protocol responses at
`100.110.91.42:8001`. A blank image produced no faces or body keypoints. This verifies
the tested operations and response framing, not real-person recognition, enrollment,
latency under load or event classification. Real-person checks and the remote
retention/deletion arrangement remain outstanding.

### Historical connection checks (19 November 2026)

TCP connections to `172.24.37.54:7898` timed out, including after the user confirmed
UoA-WiFi. No real FACE/HPE response or real enrollment has been observed. Tests use
synthetic data and controlled protocol fixtures, not evidence of server accuracy.
The code is prepared for integration; live compatibility remains unverified.

Before declaring the switch operational:

1. Finn confirms the current IP, port, running orchestrator and campus subnet/VPN.
2. Re-run the synthetic smoke test after a server upgrade; obtain a consented face-response example to confirm
   `parameters.detections`, the `name` field and pixel box layout (`xyxy` vs `xywh`).
   Explicit object boxes `{x,y,width,height}` are interpreted as pixel `xywh`.
   Unknown schemas fail closed rather than guessing or fabricating a match.
3. Confirm HPE keypoint ordering, units, confidence and multi-person layout.
4. Agree remote retention/deletion; only then test a consenting volunteer's new
   enrollment, unknown/duplicate identities, reviewed check-in and withdrawal.
5. Test camera stop, timeout, class-scope permissions and unchanged attendance.

The upstream length header has no delimiter; like Finn's clients, it assumes a
single read for the response header. Echo/body fragments are read exactly, but
arbitrary header fragmentation needs a coordinated server-protocol change.

Explicit maintenance rollback, if deliberately requested later: set
`CV_PROVIDER=local` in both processes and restart. This is not an automatic failure
path. Preserved local model assets are untouched by this implementation.
