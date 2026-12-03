"""Explicit provider selection. Import local model code only when local or the local backup is selected."""
from functools import lru_cache
from typing import Protocol

from app.vision_ai.settings import CaresSettings, fallback_provider, selected_provider
from app.vision_ai.cares.tcp_transport import CaresTransport, CaresUnavailable
from app.vision_ai.contracts import CaptureCheckResult, EnrollmentResult, FaceSubject, RecognitionResult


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
    if selected_provider() == 'cares':
        return failover_face_provider() if fallback_provider() else cares_face_provider()
    from app.vision_ai.legacy_local.face_engine import LegacyLocalFaceEngine
    return LegacyLocalFaceEngine()


@lru_cache(maxsize=1)
def cares_health():
    """Shared by face and frame requests, so one laboratory outage is detected once."""
    from app.vision_ai.failover import CaresHealth
    return CaresHealth()


@lru_cache(maxsize=1)
def failover_face_provider():
    # Create the local model up front, so a missing model file fails the first request, not an outage.
    from app.vision_ai.failover import FailoverFaceProvider
    from app.vision_ai.legacy_local.face_engine import LegacyLocalFaceEngine
    return FailoverFaceProvider(cares_face_provider(), LegacyLocalFaceEngine(), cares_health())


@lru_cache(maxsize=1)
def cares_face_provider():
    from app.vision_ai.cares.face_provider import CaresFaceProvider
    return CaresFaceProvider(cares_transport())


def create_pose_provider():
    if selected_provider() != 'cares':
        raise CaresUnavailable('Laboratory pose analysis requires CV_PROVIDER=cares.')
    from app.vision_ai.cares.pose_provider import CaresPoseProvider
    return CaresPoseProvider(cares_transport())
