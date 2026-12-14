import io
import os
from threading import Lock
import unittest
from unittest.mock import Mock, patch

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.vision_ai.provider_selection import create_pose_provider
from app.vision_ai.private_api.rtmpose import RtmPoseProvider


def image_bytes():
    buffer = io.BytesIO()
    Image.new('RGB', (128, 128)).save(buffer, format='PNG')
    return buffer.getvalue()


class RtmPoseTest(unittest.TestCase):
    def setUp(self):
        self.pose = RtmPoseProvider.__new__(RtmPoseProvider)
        self.pose.lock = Lock()
        self.pose.detector = Mock()
        self.pose.pose = Mock()

    def test_empty_image_does_not_generate_a_phantom_person(self):
        self.pose.detector.return_value = np.array([])
        self.assertEqual(self.pose.estimate(image_bytes())['people'], [])
        self.pose.pose.assert_not_called()

    def test_separate_people_have_normalized_coco17_keypoints(self):
        self.pose.detector.return_value = np.array([[0, 0, 40, 80], [48, 0, 95, 96]])
        points = np.zeros((2, 17, 2), dtype=np.float32)
        points[0, 0] = [64, 32]
        points[1, 0] = [-4, 32]
        self.pose.pose.return_value = points, np.ones((2, 17))
        result = self.pose.estimate(image_bytes())
        self.assertEqual(result['events'], [])
        self.assertEqual(len(result['people']), 2)
        self.assertEqual(result['people'][0]['keypoints'][0], {'x': .5, 'y': .25, 'score': 1.})
        self.assertIsNone(result['people'][1]['keypoints'][0])

    def test_api_does_not_initialize_cares_or_allow_claims_about_events(self):
        self.pose.detector.return_value = np.array([])
        env = {'CV_PROVIDER': 'openvino', 'CV_POSE_PROVIDER': 'rtmpose', 'CV_SERVICE_KEY': 't' * 32}
        with patch.dict(os.environ, env), patch('app.vision_ai.provider_selection.rtmpose_provider', return_value=self.pose), \
                patch('app.vision_ai.provider_selection.cares_transport') as cares, TestClient(app) as client:
            self.assertIs(create_pose_provider(), self.pose)
            request = {'files': {'image': ('frame.png', image_bytes(), 'image/png')},
                       'headers': {'X-CV-Service-Key': 't' * 32}}
            self.assertEqual(client.post('/v2/face/pose', **request).json()['provider'], 'rtmpose')
            self.assertEqual(client.post('/v2/face/frame', **request).status_code, 503)
            result = self.pose.estimate(image_bytes())
            with patch.object(self.pose, 'estimate', return_value={**result, 'events': ['fall']}):
                self.assertEqual(client.post('/v2/face/pose', **request).status_code, 502)
            cares.assert_not_called()
