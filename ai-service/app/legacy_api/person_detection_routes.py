from typing import Annotated

from app.legacy_api.dependencies import get_person_detector
from app.legacy_api.person_detection_schema import PersonDetectionPlaceholderResponse
from app.legacy_api.person_detection_placeholder import PersonDetector
from fastapi import APIRouter, Depends

router = APIRouter()


@router.post("/detect/person")
def detect_person(
    detector: Annotated[PersonDetector, Depends(get_person_detector)],
) -> PersonDetectionPlaceholderResponse:
    return detector.status()
