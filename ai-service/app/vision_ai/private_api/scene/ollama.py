"""Local-only Ollama transport for the pinned Qwen3-VL pilot."""

import base64
import json
import os
import re
from time import monotonic

import httpx
from pydantic import ValidationError

from app.vision_ai.private_api.scene.contracts import (
    FRAME_SELECTION,
    FrameDescription,
    SceneDescription,
    sampled_scene_notes,
)
from app.vision_ai.private_api.scene.prompt import FRAME_PROMPT

MODEL = 'qwen3-vl:4b-instruct-q4_K_M'
MODEL_DIGEST = '84f7ed8042fa7cdbd902f7dcb7d0370e032095047cc3244179f263b77b5bc318'
MAX_JSON_BYTES = 128 * 1024
CLIP_INFERENCE_SECONDS = 80
FRAME_REQUEST_SECONDS = 35


class SceneUnavailable(RuntimeError):
    pass


class SceneResponseInvalid(RuntimeError):
    pass


def runner_base_url():
    # An environment change may select another local listener, never a hostname or cloud URL.
    raw = os.environ.get('CV_OLLAMA_PORT', '11435')
    if not re.fullmatch(r'[0-9]{1,5}', raw) or not 1 <= int(raw) <= 65535:
        raise SceneUnavailable('The local scene model is not configured correctly.')
    return f'http://127.0.0.1:{int(raw)}'


def bounded_json(client, method, path, **kwargs):
    with client.stream(method, path, **kwargs) as response:
        if response.status_code != 200:
            raise SceneUnavailable('The local Qwen3-VL service is unavailable.')
        body = bytearray()
        for chunk in response.iter_bytes():
            if len(body) + len(chunk) > MAX_JSON_BYTES:
                raise SceneResponseInvalid('The local scene model returned an oversized response.')
            body.extend(chunk)
    try:
        data = json.loads(body)
        if isinstance(data, dict):
            return data
    except (ValueError, UnicodeError):
        pass
    raise SceneResponseInvalid('The local scene model returned an invalid response.')


def local_model_digest(client):
    catalog = bounded_json(client, 'GET', '/api/tags').get('models')
    if isinstance(catalog, list):
        for item in catalog:
            if not isinstance(item, dict) or item.get('name') != MODEL:
                continue
            digest = item.get('digest')
            if digest == MODEL_DIGEST and not item.get('remote_model') and not item.get('remote_host'):
                return digest
    raise SceneUnavailable('Install the expected local Qwen3-VL model revision before sending clips.')


def _describe_frame(client, jpeg: bytes, timeout: float) -> str:
    payload = {
        'model': MODEL,
        'stream': False,
        'think': False,
        'keep_alive': '30s',
        'format': FrameDescription.model_json_schema(),
        'options': {'temperature': 0, 'num_ctx': 4096, 'num_predict': 128},
        'messages': [
            {'role': 'system', 'content': FRAME_PROMPT},
            {
                'role': 'user',
                'content': 'Return the visible observation as JSON.',
                'images': [base64.b64encode(jpeg).decode('ascii')],
            },
        ],
    }
    result = bounded_json(
        client,
        'POST',
        '/api/chat',
        json=payload,
        timeout=httpx.Timeout(timeout, connect=min(2, timeout)),
    )
    message = result.get('message')
    if (
        result.get('model') != MODEL
        or result.get('done') is not True
        or result.get('done_reason') != 'stop'
        or not isinstance(message, dict)
        or not isinstance(message.get('content'), str)
    ):
        raise SceneResponseInvalid('The local scene model did not return a complete description.')
    try:
        return FrameDescription.model_validate_json(message['content']).detail
    except ValidationError:
        # Validation errors may contain generated text or copied image content.
        raise SceneResponseInvalid('The local scene model returned an invalid description.') from None


def describe_frames(jpegs):
    if len(jpegs) != len(FRAME_SELECTION):
        raise SceneResponseInvalid('Expected four chronological frames.')
    deadline = monotonic() + CLIP_INFERENCE_SECONDS
    details = []
    try:
        with httpx.Client(base_url=runner_base_url(), trust_env=False, follow_redirects=False, timeout=2) as client:
            digest = local_model_digest(client)
            # Reuse only the connection and loaded model, never a previous turn or image.
            for jpeg in jpegs:
                remaining = deadline - monotonic()
                if remaining <= 0:
                    raise SceneUnavailable('The local Qwen3-VL request timed out.')
                details.append(_describe_frame(client, jpeg, min(FRAME_REQUEST_SECONDS, remaining)))
    except httpx.HTTPError as exc:
        raise SceneUnavailable('The local Qwen3-VL request failed or timed out.') from exc
    if monotonic() >= deadline:
        raise SceneUnavailable('The local Qwen3-VL request timed out.')
    return SceneDescription(
        provider='ollama',
        model=MODEL,
        modelDigest=digest,
        scope='sampled_frames',
        sampledFrames=4,
        requiresReview=True,
        description=sampled_scene_notes(details),
    )
