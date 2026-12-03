import json
from typing import Annotated

from app.legacy_api.dependencies import get_face_enrollment_analyzer
from app.legacy_api.face_enrollment_schema import FaceEnrollmentResponse
from app.legacy_api.face_enrollment_mock import FaceEnrollmentAnalyzer
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

router = APIRouter()


@router.post("/face/enroll")
async def enroll_face(
    analyzer: Annotated[FaceEnrollmentAnalyzer, Depends(get_face_enrollment_analyzer)],
    student_id: Annotated[str, Form()],
    image: Annotated[UploadFile, File()],
) -> FaceEnrollmentResponse:
    content = await image.read()
    return analyzer.analyze(student_id, content)


@router.post(
    "/face/enroll/captures",
    responses={400: {"description": "Invalid pose metadata or image-to-pose mapping."}},
)
async def enroll_face_captures(
    analyzer: Annotated[FaceEnrollmentAnalyzer, Depends(get_face_enrollment_analyzer)],
    subject_id: Annotated[str, Form()],
    poses: Annotated[str, Form()],
    images: Annotated[list[UploadFile], File()],
) -> FaceEnrollmentResponse:
    """Receive one ordered pose label for each registration image.

    The education backend remains the workflow owner. This endpoint only evaluates the capture
    set and never creates a student or an Admin registration request.
    """
    try:
        parsed_poses = json.loads(poses)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="poses must be a JSON array") from exc
    if not isinstance(parsed_poses, list) or not all(isinstance(pose, str) for pose in parsed_poses):
        raise HTTPException(status_code=400, detail="poses must be a JSON array of strings")
    if len(parsed_poses) != len(images):
        raise HTTPException(status_code=400, detail="each image must have one pose")

    contents = [await image.read() for image in images]
    # Lengths were checked above. Keep this route compatible with existing local 3.9 environments.
    return analyzer.analyze_captures(subject_id, list(zip(parsed_poses, contents)))
