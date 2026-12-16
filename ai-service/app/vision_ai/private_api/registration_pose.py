"""MediaPipe head-direction checks for still registration photos; not liveness."""

import math
import os
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from threading import Lock

from app.vision_ai.enrollment_capture import EnrollmentRejected, POSES

MODEL_NAME = 'face_landmarker.task'
MODEL_SIZE = 3758596
MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'


class RegistrationGuideUnavailable(RuntimeError):
    pass


def model_path():
    return Path(os.environ.get('CV_MODEL_DIR', '../models')) / 'mediapipe' / MODEL_NAME


def verify_model(content):
    if len(content) != MODEL_SIZE or sha256(content).hexdigest() != MODEL_SHA256:
        raise RegistrationGuideUnavailable('MediaPipe model failed integrity verification.')


def angles(matrix):
    import numpy as np

    # Python Tasks gives a 4×4 ndarray; use the third column of its rotation block.
    matrix = np.asarray(matrix)
    if matrix.shape != (4, 4) or not np.isfinite(matrix).all():
        return None
    x, y, z = matrix[:3, 2]
    if math.hypot(x, y, z) < 1e-5:
        return None
    return math.degrees(math.atan2(x, z)), math.degrees(math.atan2(-y, math.hypot(x, z)))


def matches_pose(pose, measured):
    yaw, pitch = measured
    if pose == 'front':
        return abs(yaw) <= 11 and abs(pitch) <= 13
    if pose in ('chin_up', 'chin_down'):
        signed_pitch = -pitch if pose == 'chin_up' else pitch
        return abs(yaw) <= 11 and 14 <= signed_pitch <= 38
    # With an unmirrored input, positive yaw is toward the person's own left.
    signed_yaw = yaw if pose.endswith('left') else -yaw
    if abs(pitch) > 21:
        return False
    return 12 <= signed_yaw < 25 if pose.startswith('slight_') else 25 <= signed_yaw <= 45


class MediaPipeRegistrationGuide:
    def __init__(self):
        import mediapipe as mp

        with model_path().open('rb') as source:
            content = source.read(MODEL_SIZE + 1)
        verify_model(content)
        options = mp.tasks.vision.FaceLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_buffer=content, delegate=mp.tasks.BaseOptions.Delegate.CPU),
            running_mode=mp.tasks.vision.RunningMode.IMAGE,
            num_faces=2,
            output_facial_transformation_matrixes=True,
        )
        self.mp = mp
        self.task = mp.tasks.vision.FaceLandmarker.create_from_options(options)
        self.lock = Lock()

    def reasons(self, content, pose):
        import cv2
        from app.vision_ai.image_input import decode_image

        if pose not in POSES:
            raise ValueError('Choose one of the seven registration poses.')
        try:
            image = decode_image(content)
        except ValueError:
            return ['INVALID_IMAGE']
        height, width = image.shape[:2]
        if max(width, height) > 1280:
            ratio = 1280 / max(width, height)
            image = cv2.resize(image, (max(1, round(width * ratio)), max(1, round(height * ratio))), interpolation=cv2.INTER_AREA)
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        try:
            with self.lock:
                result = self.task.detect(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb))
        except (RuntimeError, ValueError) as exc:
            raise RegistrationGuideUnavailable('MediaPipe could not check the head direction.') from exc
        count = len(result.face_landmarks)
        if count != 1:
            return ['NO_FACE' if count == 0 else 'MULTIPLE_FACES']
        matrices = result.facial_transformation_matrixes
        measured = angles(matrices[0]) if len(matrices) == 1 else None
        if measured is None:
            return ['POSE_UNCERTAIN']
        return [] if matches_pose(pose, measured) else ['POSE_MISMATCH']


@lru_cache(maxsize=1)
def registration_guide():
    try:
        return MediaPipeRegistrationGuide()
    except (ImportError, OSError, RuntimeError, ValueError) as exc:
        raise RegistrationGuideUnavailable('MediaPipe head-direction check is unavailable.') from exc


def validate_registration_poses(contents, labels):
    if labels != POSES or len(contents) != len(POSES):
        raise ValueError('Complete all seven registration poses in order.')
    guide = registration_guide()
    for number, (content, pose) in enumerate(zip(contents, labels), 1):
        reasons = guide.reasons(content, pose)
        if reasons:
            raise EnrollmentRejected(number, reasons)
