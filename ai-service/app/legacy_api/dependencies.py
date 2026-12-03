"""Development-only dependencies for the original API contracts."""
from functools import lru_cache

from app.legacy_api.face_enrollment_mock import FaceEnrollmentAnalyzer, MockFaceEnrollmentAnalyzer
from app.legacy_api.person_detection_placeholder import PersonDetector, PlaceholderPersonDetector


@lru_cache
def get_face_enrollment_analyzer() -> FaceEnrollmentAnalyzer:
    return MockFaceEnrollmentAnalyzer()


@lru_cache
def get_person_detector() -> PersonDetector:
    return PlaceholderPersonDetector()
