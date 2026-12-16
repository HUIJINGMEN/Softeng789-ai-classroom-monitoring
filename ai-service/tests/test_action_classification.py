import os
import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.vision_ai.private_api.actions.assets import MODEL_VERSION
from app.vision_ai.private_api.video_clips import InvalidClip, sample_indices, valid_dimensions
from app.vision_ai.http_boundary import CLIP_BODY_LIMIT

ROUTE = '/v2/actions/classify'
KEY = 'c' * 32
HEADERS = {'X-CV-Service-Key': KEY, 'Content-Type': 'video/mp4'}


def result():
    return {'provider': 'mmaction2', 'modelVersion': MODEL_VERSION, 'scope': 'clip', 'sampledFrames': 8,
            'predictions': [{'label': 'reading book', 'score': .6}, {'label': 'writing', 'score': .2},
                            {'label': 'drawing', 'score': .1}]}


class ActionClassificationTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {'CV_SERVICE_KEY': KEY, 'CV_ACTION_PROVIDER': 'mmaction2', 'CV_PROVIDER': 'openvino'})
        env.start()
        self.addCleanup(env.stop)
        classifier = patch('app.vision_ai.private_api.actions.routes.action_provider')
        self.provider = classifier.start()
        self.provider.return_value.classify.return_value = result()
        self.addCleanup(classifier.stop)
        self.client = TestClient(app)

    def post(self, content=b'example', headers=HEADERS):
        return self.client.post(ROUTE, content=content, headers=headers)

    def test_one_midpoint_per_segment_and_bounded_dimensions(self):
        self.assertEqual(sample_indices(80), [5, 15, 25, 35, 45, 55, 65, 75])
        self.assertEqual(sample_indices(8), list(range(8)))
        with self.assertRaises(InvalidClip):
            sample_indices(7)
        self.assertTrue(valid_dimensions(1280, 720))
        self.assertFalse(valid_dimensions(1280, 1280))
        self.assertFalse(valid_dimensions(1280, 64))

    def test_requires_cv_key_and_never_uses_the_text_key(self):
        response = self.post(headers={'Content-Type': 'video/mp4', 'X-AI-Adapter-Key': KEY})
        self.assertEqual(response.status_code, 401)
        self.provider.assert_not_called()

    def test_rejects_oversized_empty_and_unsupported_body(self):
        self.assertEqual(self.post(b'x' * (CLIP_BODY_LIMIT + 1)).status_code, 413)
        self.assertEqual(self.post(b'').status_code, 422)
        self.assertEqual(self.post(headers={**HEADERS, 'Content-Type': 'image/jpeg'}).status_code, 415)
        self.provider.assert_not_called()

    def test_disabled_does_not_load_old_providers(self):
        with patch.dict(os.environ, {'CV_ACTION_PROVIDER': 'none'}):
            self.assertEqual(self.post().status_code, 503)
        self.provider.assert_not_called()

    def test_returns_clip_predictions_without_persistence_or_event_claims(self):
        response = self.post()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), result())
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        self.provider.return_value.classify.assert_called_once_with(b'example')
        self.provider.return_value.classify.return_value = {**result(), 'events': ['fall']}
        self.assertEqual(self.post().status_code, 502)

    def test_invalid_video_is_a_422_not_a_model_outage(self):
        self.provider.return_value = Mock()
        self.provider.return_value.classify.side_effect = InvalidClip('The video could not be decoded.')
        self.assertEqual(self.post().status_code, 422)
