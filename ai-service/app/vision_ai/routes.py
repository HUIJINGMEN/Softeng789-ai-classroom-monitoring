"""Authenticated internal API; Spring owns consent, identity and persistence."""
import hmac
import json
import os
from functools import lru_cache
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from app.vision_ai.frame_analysis import analyze_camera_frame
from app.vision_ai import provider_selection
from app.vision_ai.private_api.registration_pose import RegistrationGuideUnavailable, registration_guide, validate_registration_poses
from app.vision_ai.settings import selected_provider
from app.vision_ai.contracts import (
    CaptureCheckResult, ClassroomPoseResult, EnrollmentResult, FrameResult, RecognitionResult, validate_result,
)

router = APIRouter(prefix='/v2/face')

VISION_ERROR_RESPONSES = {
    401: {'description': 'Missing or invalid internal CV service credential.'},
    413: {'description': 'Image, combined captures, or request body exceeds the size limit.'},
    422: {'description': 'Invalid form, captures, roster, template, or image.'},
    502: {'description': 'The selected provider returned an invalid response.'},
    503: {'description': 'CV service key or model configuration is unavailable.'},
}


def authorize(x_cv_service_key: Annotated[str | None, Header()] = None):
    key = os.environ.get('CV_SERVICE_KEY', '')
    if len(key) < 32:
        raise HTTPException(503, 'CV service is disabled until its service key is configured.')
    if not x_cv_service_key or not hmac.compare_digest(key.encode('utf-8'), x_cv_service_key.encode('utf-8')):
        raise HTTPException(401, 'Invalid service credential.')


@lru_cache(maxsize=1)
def face_provider():
    return provider_selection.create_face_provider()


def available_face_provider():
    try:
        return face_provider()
    except (ImportError, OSError, RuntimeError, ValueError, KeyError) as exc:
        raise HTTPException(503, 'The selected visual provider is not configured correctly.') from exc


async def bounded_image(image):
    data = await image.read(7 * 1024 * 1024 + 1)
    if len(data) > 7 * 1024 * 1024:
        raise HTTPException(413, 'Image exceeds 7 MB.')
    return data


@router.post('/enroll', dependencies=[Depends(authorize)], responses=VISION_ERROR_RESPONSES, response_model=EnrollmentResult)
async def enroll(poses: Annotated[str, Form()], images: Annotated[list[UploadFile], File()],
                 registration: Annotated[bool, Form()] = False):
    if len(images) != 7:
        raise HTTPException(422, 'Seven captures required.')
    try:
        labels = json.loads(poses)
        contents = [await bounded_image(image) for image in images]
        if sum(map(len, contents)) > 7 * 1024 * 1024:
            raise HTTPException(413, 'Captures must total at most 7 MB.')
        # Both TCP requests and local inference run outside the ASGI event loop.
        if registration:
            require_registration_guide_provider()
            await run_in_threadpool(validate_registration_poses, contents, labels)
        return validate_result(EnrollmentResult, await run_in_threadpool(available_face_provider().enroll, contents, labels))
    except RegistrationGuideUnavailable as exc:
        raise HTTPException(503, 'Registration head-direction check is unavailable.') from exc
    except ValueError as exc:
        raise HTTPException(422, getattr(exc, 'detail', str(exc))) from exc


def require_registration_guide_provider():
    if selected_provider() != 'openvino':
        raise HTTPException(503, 'Registration face provider configuration does not match.')


def registration_capture_result(content, pose):
    reasons = registration_guide().reasons(content, pose)
    if reasons:
        return {'accepted': False, 'reasons': reasons}
    return available_face_provider().check_capture(content)


@router.post('/check-capture', dependencies=[Depends(authorize)], responses=VISION_ERROR_RESPONSES, response_model=CaptureCheckResult)
async def check_capture(image: Annotated[UploadFile, File()], expectedPose: Annotated[str | None, Form()] = None):
    content = await bounded_image(image)
    if expectedPose is None:
        return validate_result(CaptureCheckResult, await run_in_threadpool(available_face_provider().check_capture, content))
    require_registration_guide_provider()
    try:
        return validate_result(CaptureCheckResult, await run_in_threadpool(registration_capture_result, content, expectedPose))
    except RegistrationGuideUnavailable as exc:
        raise HTTPException(503, 'Registration head-direction check is unavailable.') from exc
    except ValueError as exc:
        raise HTTPException(422, 'Invalid registration pose or image.') from exc


@router.post('/recognize', dependencies=[Depends(authorize)], responses=VISION_ERROR_RESPONSES, response_model=RecognitionResult)
async def recognize(subjects: Annotated[str, Form()], image: Annotated[UploadFile, File()]):
    try:
        if len(subjects) > 1_500_000:
            raise ValueError('Roster too large.')
        roster = json.loads(subjects)
        if not isinstance(roster, list) or len(roster) > 30:
            raise ValueError('Pilot supports up to 30 registered subjects.')
        service = available_face_provider()
        identifiers = set()
        for subject in roster:
            identifier = str(UUID(subject['studentId']))
            if identifier in identifiers:
                raise ValueError('Duplicate student.')
            identifiers.add(identifier)
            service.validate_subject(subject)
        content = await bounded_image(image)
        return validate_result(RecognitionResult, await run_in_threadpool(service.recognize, content, roster))
    except (ValueError, KeyError, TypeError) as exc:
        raise HTTPException(422, 'Invalid roster, enrollment reference or image. Check the provider and re-enroll if it changed.') from exc


def infer_classroom_pose(content):
    return provider_selection.create_pose_provider().estimate(content)


@router.post('/pose', dependencies=[Depends(authorize)], responses=VISION_ERROR_RESPONSES, response_model=ClassroomPoseResult)
async def estimate_pose(image: Annotated[UploadFile, File()]):
    try:
        result = await run_in_threadpool(infer_classroom_pose, await bounded_image(image))
        return validate_result(ClassroomPoseResult, result)
    except provider_selection.PoseUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, 'Invalid pose image or configuration.') from exc


@router.post('/frame', dependencies=[Depends(authorize)], responses=VISION_ERROR_RESPONSES, response_model=FrameResult)
async def observe_frame(image: Annotated[UploadFile, File()]):
    content = await bounded_image(image)
    try:
        return validate_result(FrameResult, await run_in_threadpool(analyze_camera_frame, content))
    except provider_selection.PoseUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, 'Invalid camera image or laboratory configuration.') from exc
