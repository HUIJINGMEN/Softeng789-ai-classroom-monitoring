"""Explicit provider selection; only load the requested model and compatible backup."""

from functools import lru_cache
from typing import Protocol

from app.vision_ai.cares.settings import CaresSettings
from app.vision_ai.cares.tcp_transport import CaresTransport
from app.vision_ai.contracts import CaptureCheckResult, EnrollmentResult, FaceSubject, RecognitionResult
from app.vision_ai.settings import fallback_provider, selected_pose_provider, selected_provider


class FaceProvider(Protocol):
    """Common attendance inference interface; each provider validates its own enrollment data."""

    def check_capture(self, content: bytes) -> CaptureCheckResult: ...
    def enroll(self, contents: list[bytes], poses: list[str]) -> EnrollmentResult: ...
    def validate_subject(self, subject: FaceSubject) -> None: ...
    def recognize(self, content: bytes, subjects: list[FaceSubject]) -> RecognitionResult: ...


@lru_cache(maxsize=1)
def cares_transport():
    return CaresTransport(CaresSettings.from_environment())


def create_face_provider() -> FaceProvider:
    provider = selected_provider()
    if provider == 'cares':
        return failover_face_provider() if fallback_provider() else cares_face_provider()
    if provider == 'openvino':
        fallback_provider()  # Reject a backup that cannot use the same enrollment templates.
        from app.vision_ai.private_api.openvino_face import OpenVinoFaceEngine

        return OpenVinoFaceEngine()
    from app.vision_ai.legacy_local.face_engine import LegacyLocalFaceEngine

    return LegacyLocalFaceEngine()


@lru_cache(maxsize=1)
def cares_health():
    """Shared by face and frame requests, so one laboratory outage is detected once."""
    from app.vision_ai.cares.failover import CaresHealth
    return CaresHealth()


@lru_cache(maxsize=1)
def failover_face_provider():
    # Create the local model up front, so a missing model file fails the first request, not an outage.
    from app.vision_ai.cares.failover import FailoverFaceProvider
    from app.vision_ai.legacy_local.face_engine import LegacyLocalFaceEngine
    return FailoverFaceProvider(cares_face_provider(), LegacyLocalFaceEngine(), cares_health())


@lru_cache(maxsize=1)
def cares_face_provider():
    from app.vision_ai.cares.face_provider import CaresFaceProvider
    return CaresFaceProvider(cares_transport())


def create_pose_provider():
    provider = selected_pose_provider()
    if provider == 'rtmpose':
        return rtmpose_provider()
    if provider != 'cares':
        raise PoseUnavailable('No pose API is configured.')
    from app.vision_ai.cares.pose_provider import CaresPoseProvider
    return CaresPoseProvider(cares_transport())


class PoseUnavailable(RuntimeError):
    """Pose API is disabled or its configured assets are unavailable."""


@lru_cache(maxsize=1)
def rtmpose_provider():
    try:
        from app.vision_ai.private_api.rtmpose import RtmPoseProvider
        return RtmPoseProvider()
    except (ImportError, OSError, RuntimeError, ValueError) as exc:
        raise PoseUnavailable('RTMPose is not ready. Check the local runtime and weights.') from exc
