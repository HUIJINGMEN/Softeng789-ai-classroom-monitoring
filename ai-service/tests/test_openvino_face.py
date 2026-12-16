import os
import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

import numpy as np
from fastapi.testclient import TestClient

from app.main import app
from app.vision_ai import provider_selection
from app.vision_ai.enrollment_capture import POSES
from app.vision_ai.private_api.openvino_face import ALIGNED_POINTS, OpenVinoFaceEngine, VERSION, align_face
from test_vision import photo


class OpenVinoFaceTest(unittest.TestCase):
    def setUp(self):
        self.engine = OpenVinoFaceEngine.__new__(OpenVinoFaceEngine)
        self.engine.lock = threading.Lock()
        self.engine.version = VERSION
        self.engine.threshold, self.engine.margin = .65, .08
        self.engine.threshold_version = 'test'
        self.template = np.eye(1, 256, dtype=np.float32)[0]
        self.face = np.array([10, 10, 100, 100])

    def test_alignment_reorders_points_without_mutating_detector_output(self):
        points = ALIGNED_POINTS[[1, 0, 2, 4, 3]].ravel()
        face = np.r_[10, 10, 100, 100, points, .99].astype(np.float32)
        before = face.copy()
        image = np.arange(128 * 128 * 3, dtype=np.uint8).reshape(128, 128, 3)
        np.testing.assert_array_equal(align_face(image, face), image)
        np.testing.assert_array_equal(face, before)

    def test_enroll_and_recognize_with_separate_model_version(self):
        with patch.object(self.engine, 'faces', return_value=[self.face]), \
                patch.object(self.engine, 'quality', return_value=[]), \
                patch.object(self.engine, 'embedding', return_value=self.template):
            enrollment = self.engine.enroll([photo()] * 7, POSES)
            self.assertEqual(enrollment['modelVersion'], VERSION)
            self.assertEqual(enrollment['provider'], 'openvino')
            self.assertEqual(len(enrollment['templates'][0]), 256)
            profile = {'modelVersion': VERSION, 'templates': enrollment['templates'], 'studentId': str(uuid4())}
            self.engine.validate_subject(profile)
            match = self.engine.recognize(photo(), [profile])
            self.assertEqual(match['faces'][0]['decision'], 'MATCH_CANDIDATE')
            self.assertEqual(match['faces'][0]['candidates'][0]['studentId'], profile['studentId'])
            with self.assertRaises(ValueError):
                self.engine.validate_subject({**profile, 'modelVersion': 'opencv-yunet-2023mar-sface-2021dec-v1'})
            with self.assertRaises(ValueError):
                self.engine.validate_subject({**profile, 'templates': [self.template[:128].tolist()]})

    def test_http_provider_returns_distinct_version_and_rejects_old_profiles(self):
        import json
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 'k' * 32}), TestClient(app) as client, \
                patch('app.vision_ai.routes.available_face_provider', return_value=self.engine), \
                patch.object(self.engine, 'faces', return_value=[]):
            request = {'files': {'image': ('frame.png', photo(), 'image/png')},
                       'headers': {'X-CV-Service-Key': 'k' * 32}}
            response = client.post('/v2/face/recognize', data={'subjects': '[]'}, **request)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()['provider'], 'openvino')
            self.assertEqual(response.json()['modelVersion'], VERSION)
            legacy = [{'studentId': str(uuid4()), 'modelVersion': 'old', 'templates': [self.template[:128].tolist()]}]
            response = client.post('/v2/face/recognize', data={'subjects': json.dumps(legacy)}, **request)
            self.assertEqual(response.status_code, 422)

    def test_selecting_api_model_does_not_load_the_old_recognizer(self):
        with patch.dict(os.environ, {'CV_PROVIDER': 'openvino', 'CV_FALLBACK_PROVIDER': 'none'}), \
                patch('app.vision_ai.private_api.openvino_face.OpenVinoFaceEngine', return_value=self.engine):
            self.assertIs(provider_selection.create_face_provider(), self.engine)
        with patch.dict(os.environ, {'CV_PROVIDER': 'openvino', 'CV_FALLBACK_PROVIDER': 'local'}):
            with self.assertRaises(ValueError):
                provider_selection.create_face_provider()
