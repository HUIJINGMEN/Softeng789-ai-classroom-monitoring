"""Private clip description endpoint. It cannot create events or attendance records."""

import os

from anyio import CapacityLimiter
from fastapi import APIRouter, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from app.vision_ai.private_api.clip_http import MP4_REQUEST_BODY, accept_mp4
from app.vision_ai.private_api.scene.contracts import SceneDescription
from app.vision_ai.private_api.scene.frames import sampled_frame_jpegs
from app.vision_ai.private_api.scene.ollama import SceneResponseInvalid, SceneUnavailable, describe_frames
from app.vision_ai.private_api.video_clips import InvalidClip

router = APIRouter(prefix='/v2/scene')
capacity = CapacityLimiter(1)


def describe_clip(content):
    try:
        frames = sampled_frame_jpegs(content)
    except ImportError as exc:
        raise SceneUnavailable('Install the private video runtime before using scene description.') from exc
    return describe_frames(frames)


@router.post('/describe', response_model=SceneDescription, openapi_extra=MP4_REQUEST_BODY)
async def describe(request: Request):
    if os.environ.get('CV_SCENE_PROVIDER', 'none') != 'qwen3-vl':
        raise HTTPException(503, 'Local scene description is not enabled.')
    try:
        async with accept_mp4(request, capacity, 'The scene model is busy. Try again.') as content:
            return await run_in_threadpool(describe_clip, content)
    except InvalidClip as exc:
        raise HTTPException(422, str(exc)) from exc
    except SceneUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except SceneResponseInvalid as exc:
        raise HTTPException(502, str(exc)) from exc
