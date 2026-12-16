"""Private action classifier. No student identifiers, writes or alert decisions."""

import os
import pickle
from functools import lru_cache
from typing import Annotated, Literal

from anyio import CapacityLimiter
from fastapi import APIRouter, HTTPException, Request
from pydantic import ConfigDict, Field, with_config
from starlette.concurrency import run_in_threadpool
from typing_extensions import TypedDict

from app.vision_ai.contracts import Unit, Version, VisionContractError, validate_result
from app.vision_ai.private_api.clip_http import MP4_REQUEST_BODY, accept_mp4
from app.vision_ai.private_api.video_clips import InvalidClip

router = APIRouter(prefix='/v2/actions')
capacity = CapacityLimiter(1)


@with_config(ConfigDict(strict=True, extra='forbid'))
class ActionPrediction(TypedDict):
    label: Annotated[str, Field(min_length=1, max_length=100)]
    score: Unit


@with_config(ConfigDict(strict=True, extra='forbid'))
class ActionResult(TypedDict):
    provider: Literal['mmaction2']
    modelVersion: Version
    scope: Literal['clip']
    sampledFrames: Literal[8]
    predictions: Annotated[list[ActionPrediction], Field(min_length=3, max_length=3)]


class ActionUnavailable(RuntimeError):
    pass


@lru_cache(maxsize=1)
def action_provider():
    try:
        from app.vision_ai.private_api.actions.mmaction import MmactionClassifier
        return MmactionClassifier()
    except (ImportError, OSError, RuntimeError, ValueError, KeyError, pickle.UnpicklingError) as exc:
        raise ActionUnavailable('MMAction2 is not ready. Check the runtime and model assets.') from exc


def classify_clip(content):
    try:
        return validate_result(ActionResult, action_provider().classify(content))
    except (InvalidClip, VisionContractError, ActionUnavailable):
        raise
    except (ImportError, OSError, RuntimeError, ValueError) as exc:
        raise ActionUnavailable('MMAction2 could not process the clip.') from exc


@router.post('/classify', response_model=ActionResult, openapi_extra=MP4_REQUEST_BODY)
async def classify(request: Request):
    if os.environ.get('CV_ACTION_PROVIDER', 'none') != 'mmaction2':
        raise HTTPException(503, 'Action classification is not enabled.')
    try:
        async with accept_mp4(request, capacity, 'The action classifier is busy. Try again.') as content:
            return await run_in_threadpool(classify_clip, content)
    except InvalidClip as exc:
        raise HTTPException(422, str(exc)) from exc
    except ActionUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
