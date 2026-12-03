# ClassLens AI Adapter

Python FastAPI adapter for private text inference and laboratory visual services.
It contains integration code, not a directory of model weights.
The visual provider defaults to CARES; the old local models remain available only
through explicit `CV_PROVIDER=local`, or as the backup while CARES is unreachable (on by
default; `CV_FALLBACK_PROVIDER=none` turns it off and disables any automatic fallback). See
[`docs/cares-visual-provider.md`](../docs/cares-visual-provider.md) for configuration,
live-connection status, remote retention, API boundaries and the integration gate.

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

## Run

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
| Old local face engine | [`app/vision_ai/legacy_local/face_engine.py`](app/vision_ai/legacy_local/face_engine.py) | This adapter process, using YuNet/SFace weights from `CV_MODEL_DIR` (default: repository `models/` when launched from `ai-service/`). Not loaded in CARES mode. |
| Old browser face/eye/head tools | [`frontend/src/features/webcam-events/`](../frontend/src/features/webcam-events/) | The browser, using assets in `frontend/public/webcam-model/`; not run in CARES mode. |
| Legacy development routes | [`app/legacy_api/`](app/legacy_api/) | No model: mock enrollment and a person-detection placeholder kept for compatibility. |

[`app/vision_ai/provider_selection.py`](app/vision_ai/provider_selection.py) is the
only switch between CARES and local face inference. Each provider validates its own
enrollment format. [`frame_analysis.py`](app/vision_ai/frame_analysis.py) combines
CARES face detection and pose results without classifying actions. The HTTP paths
under `/v2/face/` stay unchanged, including the pose and frame endpoints.

Keep model loading, inference, thresholds, and provider SDKs out of route handlers. See
`../docs/ai-integration.md` for the cross-service contract and human-review rules.

Run tests:

```bash
python3 -m unittest discover -s tests -p 'test_*.py'
```
