import json
import os
import unittest
from unittest.mock import Mock, patch

import numpy as np
from fastapi.testclient import TestClient

from app.main import app
from app.vision_ai.enrollment_capture import POSES
from app.vision_ai.private_api.registration_pose import RegistrationGuideUnavailable, angles, matches_pose


class RegistrationPoseTest(unittest.TestCase):
    def test_matrix_orientation_and_distinct_prompts(self):
        for pose, yaw, pitch in (('front', 0, 0), ('slight_left', 16, 0), ('left', 30, 0),
                                 ('slight_right', -16, 0), ('right', -30, 0),
                                 ('chin_up', 0, -23), ('chin_down', 0, 23)):
            y, p = np.radians([yaw, pitch])
            matrix = np.eye(4)
            matrix[:3, 2] = [np.sin(y) * np.cos(p), -np.sin(p), np.cos(y) * np.cos(p)]
            measured = angles(matrix)
            np.testing.assert_allclose(measured, [yaw, pitch], atol=1e-8)
            self.assertEqual([label for label in POSES if matches_pose(label, measured)], [pose])
        self.assertIsNone(angles(np.zeros((4, 4))))
        self.assertIsNone(angles(np.full((4, 4), np.nan)))

    def setUp(self):
        self.client = TestClient(app)
        self.headers = {'X-CV-Service-Key': 't' * 32}
        env = patch.dict(os.environ, {'CV_PROVIDER': 'openvino', 'CV_SERVICE_KEY': 't' * 32})
        env.start()
        self.addCleanup(env.stop)

    def check(self, pose='left'):
        return self.client.post('/v2/face/check-capture', data={'expectedPose': pose},
                                files={'image': ('face.jpg', b'fixture', 'image/jpeg')}, headers=self.headers)

    def enroll(self):
        return self.client.post('/v2/face/enroll', data={'registration': 'true', 'poses': json.dumps(POSES)},
                                files=[('images', ('face.jpg', b'fixture', 'image/jpeg'))] * 7, headers=self.headers)

    def test_wrong_pose_stops_precheck_and_final_enrollment(self):
        guide = Mock()
        guide.reasons.side_effect = lambda photo, pose: ['POSE_MISMATCH'] if pose == 'left' else []
        with patch('app.vision_ai.routes.registration_guide', return_value=guide), \
                patch('app.vision_ai.private_api.registration_pose.registration_guide', return_value=guide), \
                patch('app.vision_ai.routes.available_face_provider') as face:
            self.assertEqual(self.check().json(), {'accepted': False, 'reasons': ['POSE_MISMATCH']})
            rejected = self.enroll()
            self.assertEqual(rejected.status_code, 422)
            self.assertEqual(rejected.json()['detail']['captureNumber'], 3)
            face.assert_not_called()

    def test_accepted_pose_still_requires_quality_check(self):
        guide = Mock()
        guide.reasons.return_value = []
        with patch('app.vision_ai.routes.registration_guide', return_value=guide), \
                patch('app.vision_ai.routes.available_face_provider') as face:
            face.return_value.check_capture.return_value = {'accepted': False, 'reasons': ['BLUR']}
            self.assertEqual(self.check().json(), {'accepted': False, 'reasons': ['BLUR']})
            face.return_value.check_capture.assert_called_once_with(b'fixture')

    def test_no_fallback_when_mediapipe_is_unavailable(self):
        with patch('app.vision_ai.routes.registration_guide', side_effect=RegistrationGuideUnavailable), \
                patch('app.vision_ai.private_api.registration_pose.registration_guide', side_effect=RegistrationGuideUnavailable), \
                patch('app.vision_ai.routes.available_face_provider') as face:
            self.assertEqual(self.check().status_code, 503)
            self.assertEqual(self.enroll().status_code, 503)
            face.assert_not_called()

    def test_registration_marker_cannot_use_an_old_provider(self):
        with patch.dict(os.environ, {'CV_PROVIDER': 'cares'}), \
                patch('app.vision_ai.routes.available_face_provider') as face:
            self.assertEqual(self.check().status_code, 503)
            self.assertEqual(self.enroll().status_code, 503)
            face.assert_not_called()
