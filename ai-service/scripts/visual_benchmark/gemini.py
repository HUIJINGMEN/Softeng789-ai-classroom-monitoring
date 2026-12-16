"""Developer-only Gemini comparison. The only public entry generates its own fixture."""
import base64
import json

import httpx

from app.vision_ai.private_api.scene.contracts import SceneNotes
from app.vision_ai.private_api.scene.frames import contact_sheet
from app.vision_ai.private_api.scene.prompt import REVIEW_PROMPT
from scripts.visual_benchmark.fixtures import red_blue_clip

MODEL = 'gemini-3.5-flash-lite'
URL = f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent'
KEY_ENV = 'CV_GEMINI_BENCHMARK_KEY'
RESPONSE_LIMIT = 128 * 1024
SCHEMA = {
    'type': 'object',
    'required': ['summary', 'observations'],
    'properties': {
        'summary': {'type': 'string'},
        'observations': {'type': 'array', 'items': {
            'type': 'object', 'required': ['frames', 'detail'],
            'properties': {'frames': {'type': 'array', 'items': {'type': 'integer'}},
                           'detail': {'type': 'string'}},
        }},
    },
}


class BenchmarkError(RuntimeError):
    """Safe diagnostic text; never include media, keys, or the provider response."""


def _read_response(response):
    status = response.status_code
    if status in (401, 403):
        raise BenchmarkError('Google rejected the configured benchmark key or project permissions.')
    if status == 429:
        raise BenchmarkError('Gemini quota or rate limit reached. No retry was sent.')
    if status != 200:
        raise BenchmarkError(f'Gemini returned HTTP {status}. No fallback or retry was sent.')
    body = bytearray()
    for chunk in response.iter_bytes():
        if len(body) + len(chunk) > RESPONSE_LIMIT:
            raise BenchmarkError('Gemini returned an oversized response.')
        body.extend(chunk)
    try:
        return json.loads(body)
    except (ValueError, UnicodeError):
        raise BenchmarkError('Gemini did not return a valid JSON response.') from None


def _scene_notes(result):
    try:
        candidate, = result['candidates']
        if candidate['finishReason'] != 'STOP':
            raise ValueError
        parts = candidate['content']['parts']
        if not isinstance(parts, list) or not parts:
            raise ValueError
        visible = [part['text'] for part in parts if not part.get('thought', False)]
        return SceneNotes.model_validate_json(''.join(visible))
    except (AttributeError, KeyError, TypeError, ValueError):
        raise BenchmarkError('Gemini did not return a complete, valid frame description.') from None


def describe_red_blue_case(api_key):
    if not api_key or not api_key.strip():
        raise BenchmarkError(f'Set {KEY_ENV} in this terminal before running the Gemini comparison.')
    sheet = contact_sheet(red_blue_clip())
    payload = {
        'systemInstruction': {'parts': [{'text': REVIEW_PROMPT}]},
        'contents': [{'role': 'user', 'parts': [
            {'text': 'Describe the numbered frames in JSON. Keep each text field under 280 characters.'},
            {'inlineData': {'mimeType': 'image/jpeg', 'data': base64.b64encode(sheet).decode('ascii')}},
        ]}],
        'generationConfig': {
            'responseMimeType': 'application/json', 'responseJsonSchema': SCHEMA, 'maxOutputTokens': 1024,
        },
    }
    try:
        with httpx.Client(follow_redirects=False, trust_env=False, timeout=httpx.Timeout(45, connect=5)) as client:
            with client.stream('POST', URL, headers={'x-goog-api-key': api_key}, json=payload) as response:
                result = _read_response(response)
    except (httpx.HTTPError, UnicodeError):
        raise BenchmarkError('The Google API request failed or timed out.') from None
    notes = _scene_notes(result)
    revision = result.get('modelVersion')
    return {'provider': 'gemini', 'model': MODEL,
            'modelVersion': revision if isinstance(revision, str) and len(revision) <= 128 else None,
            'scope': 'sampled_frames', 'sampledFrames': 4, 'requiresReview': True,
            'description': notes.model_dump()}
