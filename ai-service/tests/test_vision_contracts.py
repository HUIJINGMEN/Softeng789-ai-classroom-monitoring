import os
import unittest
from copy import deepcopy
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.vision_ai.contracts import (
    CaptureCheckResult, EnrollmentResult, FrameResult, PoseResult, RecognitionResult,
    VisionContractError, validate_result,
)

REFERENCE = {'provider': 'cares', 'schemaVersion': 1, 'subjectId': 'classlens_' + 'a' * 32}
TEMPLATES = [[0.1] * 128]
BOX = {'x': 0.1, 'y': 0.2, 'width': 0.3, 'height': 0.4}
POSE = {'provider': 'cares', 'schema': 'provider-keypoints-v1', 'width': 320, 'height': 240,
        'keypoints': [[[10, 20, 0.9]]], 'events': []}
HEADERS = {'X-CV-Service-Key': 't' * 32}


class VisionContractTests(unittest.TestCase):
    def test_enrollment_contract_accepts_cares_local_and_combined_profiles_without_filling_fields(self):
        for version, templates in [('cares-face-v1', REFERENCE), ('sface-v1', TEMPLATES),
                                   ('cares-face-v1+sface-v1', {'cares': REFERENCE, 'local': TEMPLATES})]:
            with self.subTest(version=version):
                value = {'templates': templates, 'modelVersion': version, 'qualityPassed': True,
                         'padStatus': 'NOT_PERFORMED', 'poseStatus': 'TEACHER_REVIEW_REQUIRED'}
                self.assertEqual(validate_result(EnrollmentResult, value), value)
                self.assertNotIn('provider', validate_result(EnrollmentResult, value))
                tracked = {**value, 'provider': 'local', 'fallback': True}
                self.assertEqual(validate_result(EnrollmentResult, tracked), tracked)

    def test_recognition_preserves_unscored_laboratory_matches_and_checks_bounds(self):
        face = {'faceId': 'f1', 'box': BOX, 'decision': 'MATCH_CANDIDATE', 'qualityReasons': [],
                'candidates': [{'studentId': 'student', 'similarity': None}]}
        result = {'faces': [face], 'modelVersion': 'cares-face-v1', 'thresholdVersion': 't'}
        self.assertEqual(validate_result(RecognitionResult, result), result)
        for field, value in [('decision', 'PRESENT'), ('box', {**BOX, 'x': -1}),
                             ('box', {**BOX, 'width': float('nan')}),
                             ('candidates', [{'studentId': 'student', 'similarity': 1.1}])]:
            with self.subTest(field=field, value=value), self.assertRaises(VisionContractError):
                validate_result(RecognitionResult, {**result, 'faces': [{**face, field: value}]})

    def test_capture_check_rejects_inconsistent_or_coerced_flags(self):
        for value in [{'accepted': True, 'reasons': ['BLUR']}, {'accepted': 'true', 'reasons': []},
                      {'accepted': False, 'reasons': []}]:
            with self.subTest(value=value), self.assertRaises(VisionContractError):
                validate_result(CaptureCheckResult, value)

    def test_frame_allows_explicit_missing_pose_but_rejects_counts_and_invented_events(self):
        for pose in [POSE, None]:
            frame = {'count': 1, 'boxes': [BOX], 'pose': pose, 'provider': 'local' if pose is None else 'cares'}
            self.assertEqual(validate_result(FrameResult, frame), frame)
        with self.assertRaises(VisionContractError):
            validate_result(FrameResult, {'count': 1, 'boxes': [], 'pose': None})
        for pose in [{**POSE, 'events': ['fall']}, {**POSE, 'keypoints': [float('inf')]}]:
            with self.subTest(pose=pose), self.assertRaises(VisionContractError):
                validate_result(PoseResult, pose)

    def test_bad_provider_output_is_a_safe_502_not_user_validation_or_sensitive_json(self):
        provider = Mock()
        provider.enroll.return_value = {'templates': 'sensitive-template-data'}
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client, \
                patch('app.vision_ai.routes.available_face_provider', return_value=provider):
            response = client.post('/v2/face/enroll', headers=HEADERS, data={'poses': '[]'},
                                   files=[('images', ('capture.jpg', b'photo', 'image/jpeg'))] * 7)
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertNotIn('sensitive-template-data', response.text)
        self.assertNotIn('templates', response.text)

    def test_valid_optional_provenance_survives_http_serialization(self):
        result = {'count': 1, 'boxes': [BOX], 'pose': None, 'provider': 'local'}
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client, \
                patch('app.vision_ai.routes.analyze_camera_frame', return_value=deepcopy(result)):
            response = client.post('/v2/face/frame', headers=HEADERS,
                                   files={'image': ('frame.jpg', b'photo', 'image/jpeg')})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), result)

    def test_every_visual_endpoint_publishes_its_response_schema(self):
        paths = app.openapi()['paths']
        for endpoint in ['enroll', 'check-capture', 'recognize', 'pose', 'frame']:
            schema = paths['/v2/face/' + endpoint]['post']['responses']['200']['content']['application/json']['schema']
            if endpoint == 'pose':
                self.assertEqual(set(schema['discriminator']['mapping']), {'cares', 'rtmpose'})
                self.assertTrue(all('$ref' in shape for shape in schema['oneOf']))
            else:
                self.assertIn('$ref', schema)
