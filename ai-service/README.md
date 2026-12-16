# ClassLens AI Adapter

Python FastAPI adapter for private text and visual inference.
It contains integration code, not model weights. The three visual integrations share the
authenticated FastAPI routes, but keep their inference code and enrollment formats separate:

| Visual route | Configuration | Implementation |
| --- | --- | --- |
| CARES laboratory | `CV_PROVIDER=cares` | [`cares/`](app/vision_ai/cares/) — remote face and pose, laboratory connection configuration and CARES-specific backup orchestration. |
| Original local model | `CV_PROVIDER=local` | [`legacy_local/`](app/vision_ai/legacy_local/) — YuNet and SFace, face matching only. |
| Self-hosted visual API (default) | `CV_PROVIDER=openvino` | [`private_api/`](app/vision_ai/private_api/) — OpenVINO face embeddings, MediaPipe registration checks, RTMPose, and optional MMAction2 and Qwen3-VL clip analysis. |

The default OpenVINO path does not fall back to either older provider. CARES alone
can use its existing SFace backup and combined enrollment format; select
`CV_FALLBACK_PROVIDER=none` for CARES only. See the [CARES guide](../docs/cares-visual-provider.md)
before changing the laboratory configuration. Pose and clip provider settings stay independent.
Uploading a short clip does not enable live classroom monitoring.

`/summaries/feedback`, `/summaries/payment-message` and `/assistant/plan` use the private
OpenAI-compatible runtime configured by `LLM_RUNTIME`, `LLM_BASE_URL`, `LLM_API_KEY` and
`LLM_MODEL`. Drafts and query plans do not write business records; Spring owns review,
persistence and delivery.

## Setup

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

For CARES image validation/compression, install `requirements-cares.txt` instead.
For explicit legacy local face recognition, use `requirements-cv.txt` and the existing model installer.
The legacy `/face/enroll` and `/detect/person` routes remain development contracts;
the active visual workflow uses the separately authenticated `/v2/face/*` routes.

### Default private visual API

From `ai-service`, activate the local Python environment and install the optional visual dependencies:

```bash
python -m pip install -r requirements-visual-api.txt
python -m pip install --no-deps rtmlib==0.0.16 mediapipe==0.10.32
python scripts/install_cv_models.py
python -m scripts.install_openvino_face
python -m scripts.install_rtmpose
python -m scripts.install_registration_landmarker
```

The explicit `rtmlib` and `mediapipe` installation reuses the headless OpenCV package instead of adding multiple
OpenCV builds. The installers verify model weights and store them under ignored `models/` folders.
The service never downloads models at runtime. The recognition model is the
[Intel Open Model Zoo FP32 face-reidentification-retail-0095](https://github.com/openvinotoolkit/open_model_zoo/tree/master/models/intel/face-reidentification-retail-0095).

Set `CV_PROVIDER=openvino`, `CV_POSE_PROVIDER=rtmpose` and `CV_FALLBACK_PROVIDER=none` in **both**
Spring and the chosen FastAPI worker. Enable `CV_ENABLED=true` in Spring once assets and private
keys are configured. Run the worker on a
private interface (loopback for local development) and point Spring's `CV_SERVICE_URL` to it.
Configure the same `CV_SERVICE_KEY` in both services. Use HTTPS if inference runs on another host;
do not expose the model API to the browser or the public network. A separate worker can be run on
another port without changing the text API (`AI_SERVICE_URL`).

This provider uses YuNet for detection and OpenVINO for identity embeddings, not SFace. It does not
reuse SFace or CARES enrollments. Re-enroll consenting test participants for OpenVINO before
switching an active class; a missing/incompatible template means manual attendance. The optional
`CV_OPENVINO_MATCH_THRESHOLD` and `CV_OPENVINO_MATCH_MARGIN` are uncalibrated pilot settings. Test
false matches and rejections with the real camera before rollout.

OpenVINO registration uses MediaPipe Face Landmarker to check the seven head directions on still
photos. Spring passes `expectedPose` for each registration capture and `registration=true` for
the final seven-photo request. Supervised enrolment and kiosk matching do not use this guide.
The direction is checked again server-side before registration can proceed. These checks are not
liveness or identity proof; administrator review remains required. If the runtime or model is
unavailable, new face registration returns an error and manual attendance remains available.
On macOS the MediaPipe runtime can require access to an active desktop session even with CPU inference.

RTMPose-S uses a YOLOX-Tiny person detector and ONNX Runtime CPU inference. The private `/v2/face/pose`
route and authorized staff `/api/vision/sessions/{id}/pose` route return a `coco17-normalized-v1`
result: up to 16 people, each with 17 COCO joints (missing joints are `null`), and `events: []`.
The staff route requires session access and capture consent. It does not store images, identify people,
score attention, or classify falls or fighting. The old CARES student-frame route is unavailable in
this configuration. Pose inference is not a dependency for photo attendance or kiosk matching.

### MMAction2 clip classification pilot

`POST /v2/actions/classify` accepts a raw `video/mp4` body with the private `X-CV-Service-Key`.
Use an H.264 clip from 0.5 to 12 seconds, at most 8 MB, 720p and 60 fps. Eight frames are sampled
in memory; audio is ignored. The response is the top three Kinetics-400 labels for the whole clip
with model scores. Scores are not calibrated classroom confidence. There is no per-student identity,
classroom event, alert, live camera connection, or database write. Test with public clips only until
the classroom workflow and its permissions have been approved.

Run these commands from `ai-service` with the visual Python environment active. Dependencies are
kept in an isolated target, and the existing Python environment should precede it on the import path.
Use the source tree rather than the v1.2.0 wheel, which omits a required subpackage.

```bash
python -m pip install --target .venv/mmaction-provider -r requirements-mmaction.txt
source_archive="$(mktemp -d)/mmaction2-v1.2.0.tar.gz"
curl -fLS https://codeload.github.com/open-mmlab/mmaction2/tar.gz/refs/tags/v1.2.0 -o "$source_archive"
printf '%s  %s\n' '2a21baf0aabb1843f1ac60da2f09653a1a8e0e3d38a24d5a40594025e0490dfb' "$source_archive" | shasum -a 256 -c - &&
  tar -xf "$source_archive" -C .venv mmaction2-1.2.0/mmaction
python -m scripts.install_mmaction
```

For the local worker, set `CV_ACTION_PROVIDER=mmaction2` and append the following paths to its
existing `PYTHONPATH`: `.venv/mmaction2-1.2.0`, the active environment's `site-packages`
(to prefer its existing headless OpenCV), and `.venv/mmaction-provider`. Leave the setting
at `none` when the action runtime is not installed. No model or code is downloaded at inference
time. [MMAction2's TSM model list](https://github.com/open-mmlab/mmaction2/blob/v1.2.0/configs/recognition/tsm/README.md)
contains the upstream checkpoint and training details.

To open the staff pilot in local development, set `CV_CLIP_ANALYSIS_ENABLED=true` in Spring
and enable both private clip models as described here. In the staff console, choose
**Live Monitoring → a saved session → Analyse a short clip**. Staff need access to that
session and must confirm the video is synthetic or all participants are consenting adults.
The raw MP4 is relayed locally, is not saved by this workflow, and cannot write attendance or
events. Leave the staff flag off for deployments that have not approved this trial.

### Qwen3-VL scene description pilot

`POST /v2/scene/describe` uses the same raw MP4 input, eight-frame decoder and
`X-CV-Service-Key` as clip classification. It sends four reduced JPEG images in time order
to a dedicated loopback Ollama instance, in four independent requests without conversation
history or other frames. Ollama receives no audio, roster, free-text user prompt, or continuous
video. The adapter assembles all four observations in time order and marks them as requiring
review. It does not let the model infer a continuous timeline.
This is not live monitoring,
identification, health inference or an alert. No application record is created.

For local testing, keep the MMAction2 video dependencies on the adapter's `PYTHONPATH` from
the section above (the scene route uses PyAV but does not need to load MMAction2's checkpoint).
From `ai-service`, start a separate Ollama server and download the pinned model:

```bash
# First terminal; leave the existing Ollama service alone.
bash scripts/run-local-scene.sh

# Second terminal; only downloads weights.
OLLAMA_HOST=127.0.0.1:11435 ollama pull qwen3-vl:4b-instruct-q4_K_M
bash scripts/run-local-scene.sh --check
```

Set `CV_SCENE_PROVIDER=qwen3-vl` and `CV_OLLAMA_PORT=11435` in the adapter environment and restart
the adapter. The Mac development launcher under `data/local-cv/` starts or reuses visual Ollama
when the staff clip pilot is enabled in its local `.env`. It does not start or stop the text Ollama.
The launcher gives the visual model catalogue up to 30 seconds to become ready. The app's stop
script leaves both Ollama processes running.
No remote URL, external model, or fallback is supported on this route. It checks the
installed model's pinned digest before sending an image. If the local service or model is missing,
the API returns an explicit error. Use public or simulated clips for this pilot. Consult the
[Ollama vision](https://docs.ollama.com/capabilities/vision) and
[local mode](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) documentation.

Run both private interfaces on the same clip:

```bash
python -m scripts.compare_visual_clip /path/to/public-test.mp4
```

### Optional: standalone Gemini benchmark

Gemini is not a ClassLens provider, route or fallback. Do not connect it to the student application
or send classroom or biometric data. [Google's terms](https://aistudio.google.com/docs/terms)
restrict applications directed toward or likely to be accessed by minors and prohibit sending
sensitive, confidential or personal information to unpaid services.

An adult developer can compare the two local models with
[`gemini-3.5-flash-lite`](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) from a terminal.
With the video dependencies on `PYTHONPATH`, `--synthetic` generates an in-memory, red-to-blue
clip. `--gemini` makes exactly one HTTPS request after the local checks pass; it sends only
the generated contact sheet and a fixed prompt. It refuses a user-supplied video. Keep the
key out of project configuration, source, shell history, and chat:

```zsh
read -rs 'CV_GEMINI_BENCHMARK_KEY?Gemini benchmark API key: '
export CV_GEMINI_BENCHMARK_KEY
python -m scripts.compare_visual_clip --synthetic --gemini
unset CV_GEMINI_BENCHMARK_KEY
```

Omit `--gemini` for an entirely local run. The benchmark does not enable billing, change
quotas, register tools, or retry. Actual free access depends on the Google project.

## Run

From the repository root, start the private local adapter using the same launcher as
`data/local-cv/run-ai.sh`:

```bash
bash ai-service/scripts/run-local.sh --check
bash ai-service/scripts/run-local.sh
```

The launcher loads the root `.env`, uses the existing local visual key when present, and
adds any optional provider layers installed under `ai-service/.venv` to the import path.
The base environment's OpenCV and NumPy take precedence. `--check` checks runtime imports
only; use actual inference requests to check models and weights. To try a clean worker
without replacing the running one, use `--port 18000` (still loopback only).

For development with auto-reload and dependencies already in the active Python environment:

```bash
uvicorn app.main:app --reload --env-file ../.env
```

Health endpoint:

```bash
curl http://localhost:8000/health
```

Person detection placeholder:

```bash
curl -X POST http://localhost:8000/detect/person
```

Feedback-summary contract (requires the Qwen server described in the root README):

```bash
curl -X POST http://localhost:8000/summaries/feedback \
  -H 'Content-Type: application/json' \
  -d '{
    "classLabel": "COMPSCI 335 · 2026 Teaching Year",
    "dateFrom": "2026-07-01",
    "dateTo": "2026-09-30",
    "feedback": ["Contributed a clear explanation during the group exercise."]
  }'
```

## Where to make changes

| Area | Code | Where inference runs |
| --- | --- | --- |
| Text: report summaries, payment messages, assistant query planning | [`app/text_ai/`](app/text_ai/) — `api/`, `schemas/`, `prompts/`, `providers/`, `settings.py` | The configured Ollama, LM Studio or vLLM runtime; `openai_compatible_*` describes the API, not the model vendor. |
| CARES face detection, enrollment and matching | [`app/vision_ai/cares/face_provider.py`](app/vision_ai/cares/face_provider.py) | CARES laboratory server. |
| CARES human pose | [`app/vision_ai/cares/pose_provider.py`](app/vision_ai/cares/pose_provider.py) | CARES laboratory server; keypoints only, no fall or fight classifier. |
| Old local face engine | [`app/vision_ai/legacy_local/face_engine.py`](app/vision_ai/legacy_local/face_engine.py) | This adapter process, using YuNet/SFace weights from `CV_MODEL_DIR`. Loaded only when selected directly or as the CARES backup. |
| OpenVINO face API | [`app/vision_ai/private_api/openvino_face.py`](app/vision_ai/private_api/openvino_face.py) | A private adapter process with `CV_PROVIDER=openvino`; the identity model runs on CPU. |
| RTMPose classroom pose API | [`app/vision_ai/private_api/rtmpose.py`](app/vision_ai/private_api/rtmpose.py) | The private adapter process with `CV_POSE_PROVIDER=rtmpose`, independent of the face provider. |
| Registration guide and short clips | [`private_api/registration_pose.py`](app/vision_ai/private_api/registration_pose.py), [`actions/`](app/vision_ai/private_api/actions/), [`scene/`](app/vision_ai/private_api/scene/) | MediaPipe checks still captures; MMAction2 and Qwen3-VL are independent, optional clip providers. |
| Old browser face/eye/head tools | [`frontend/src/features/webcam-events/`](../frontend/src/features/webcam-events/) | The browser, using assets in `frontend/public/webcam-model/`; not run in CARES mode. |
| Legacy development routes | [`app/legacy_api/`](app/legacy_api/) | No model: mock enrollment and a person-detection placeholder kept for compatibility. |

[`app/vision_ai/provider_selection.py`](app/vision_ai/provider_selection.py) selects
CARES, local SFace or OpenVINO face inference. Each provider validates its own
enrollment format. [`frame_analysis.py`](app/vision_ai/frame_analysis.py) combines
CARES face detection and pose results without classifying actions. The HTTP paths
under `/v2/face/` stay unchanged, including the pose and frame endpoints.

Keep model loading, inference, thresholds, and provider SDKs out of route handlers. See
`../docs/ai-integration.md` for the cross-service contract and human-review rules.
Provider selection and boundary tests are exercised by the root `scripts/quality-check.sh`
without requiring a connection to CARES or starting the optional model runtimes.

Run tests:

```bash
python3 -m unittest discover -s tests -p 'test_*.py'
```
