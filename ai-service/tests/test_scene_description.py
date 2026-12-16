import base64
import io
import json
import os
import unittest
from unittest.mock import patch

import httpx
import numpy as np
from anyio import WouldBlock
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.vision_ai.http_boundary import CLIP_BODY_LIMIT
from app.vision_ai.private_api.scene.frames import contact_sheet, sampled_frame_jpegs
from app.vision_ai.private_api.scene.ollama import (
    MODEL, MODEL_DIGEST, SceneResponseInvalid, SceneUnavailable, describe_frames, runner_base_url,
)

NOTES = {'summary': 'Two people sit at a table.', 'observations': [{'frames': [1, 4], 'detail': 'Their hands touch.'}]}
FRAME_NOTES = ('Red background.', 'Red background.', 'Blue background.', 'Blue background.')
JPEG_FRAMES = (b'jpeg 1', b'jpeg 2', b'jpeg 3', b'jpeg 4')
DIGEST = MODEL_DIGEST
ROUTE = '/v2/scene/describe'
KEY = 's' * 32
HEADERS = {'X-CV-Service-Key': KEY, 'Content-Type': 'video/mp4'}


class LocalOllamaTest(unittest.TestCase):
    def setUp(self):
        self.original_client = httpx.Client
        self.requests = []

    def call(self, catalog=None, outputs=None, invalid_frame=1, done_reason='stop'):
        frame_index = 0

        def respond(request):
            nonlocal frame_index
            self.requests.append(request)
            if request.url.path == '/api/tags':
                rows = [{'name': MODEL, 'digest': DIGEST}] if catalog is None else catalog
                return httpx.Response(200, json={'models': rows})
            index = frame_index
            frame_index += 1
            content = outputs[index] if outputs is not None else {'detail': FRAME_NOTES[index]}
            return httpx.Response(200, json={
                'model': MODEL, 'done': True, 'done_reason': done_reason if index == invalid_frame else 'stop',
                'message': {'content': json.dumps(content)},
            })

        def client(**kwargs):
            self.assertEqual(kwargs['base_url'], 'http://127.0.0.1:11435')
            self.assertFalse(kwargs['trust_env'])
            self.assertFalse(kwargs['follow_redirects'])
            return self.original_client(transport=httpx.MockTransport(respond), **kwargs)

        with patch.dict(os.environ, {'CV_OLLAMA_PORT': '11435'}), \
                patch('app.vision_ai.private_api.scene.ollama.httpx.Client', side_effect=client):
            return describe_frames(JPEG_FRAMES)

    def test_pinned_model_gets_four_isolated_requests_and_adapter_assigns_frame_numbers(self):
        response = self.call()
        self.assertEqual(response.model, MODEL)
        self.assertEqual(response.modelDigest, DIGEST)
        self.assertTrue(response.requiresReview)
        self.assertEqual([item.frames for item in response.description.observations], [[1], [2], [3], [4]])
        self.assertEqual([item.detail for item in response.description.observations], list(FRAME_NOTES))
        self.assertIn('between samples is not shown', response.description.summary)
        self.assertEqual([r.url.path for r in self.requests], ['/api/tags'] + ['/api/chat'] * 4)
        for request, jpeg in zip(self.requests[1:], JPEG_FRAMES, strict=True):
            payload = json.loads(request.content)
            self.assertEqual([message['role'] for message in payload['messages']], ['system', 'user'])
            self.assertEqual(tuple(map(base64.b64decode, payload['messages'][1]['images'])), (jpeg,))
            self.assertIn('this single image', payload['messages'][0]['content'])
            self.assertNotIn('tools', payload)
            self.assertNotIn('context', payload)
            self.assertEqual(set(payload['format']['properties']), {'detail'})

    def test_missing_unpinned_or_remote_model_does_not_receive_a_photo(self):
        for rows in ([], [{'name': MODEL, 'digest': 'a' * 64}],
                     [{'name': MODEL, 'digest': DIGEST, 'remote_host': 'cloud.invalid'}]):
            self.requests.clear()
            with self.assertRaises(SceneUnavailable):
                self.call(catalog=rows)
            self.assertEqual([r.url.path for r in self.requests], ['/api/tags'])

    def test_incomplete_generated_or_malformed_evidence_is_rejected(self):
        with self.assertRaises(SceneResponseInvalid):
            self.call(done_reason='length')
        self.assertEqual([r.url.path for r in self.requests], ['/api/tags', '/api/chat', '/api/chat'])
        for notes in ({'detail': 'A desk.', 'event': 'fall'}, {'detail': '   '}, {}):
            self.requests.clear()
            with self.assertRaises(SceneResponseInvalid):
                self.call(outputs=[{'detail': FRAME_NOTES[0]}, notes])
            self.assertEqual([r.url.path for r in self.requests], ['/api/tags', '/api/chat', '/api/chat'])

    def test_total_deadline_can_stop_before_sending_the_next_image(self):
        with patch('app.vision_ai.private_api.scene.ollama.monotonic', side_effect=[0, 1, 81]):
            with self.assertRaises(SceneUnavailable):
                self.call()
        self.assertEqual([r.url.path for r in self.requests], ['/api/tags', '/api/chat'])

    def test_cannot_select_external_url(self):
        with patch.dict(os.environ, {'CV_OLLAMA_PORT': 'https://cloud.invalid'}):
            with self.assertRaises(SceneUnavailable):
                runner_base_url()


class SceneRouteTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {'CV_SERVICE_KEY': KEY, 'CV_SCENE_PROVIDER': 'qwen3-vl'})
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app)

    def post(self, content=b'video', headers=HEADERS):
        return self.client.post(ROUTE, content=content, headers=headers)

    def test_checks_credentials_and_input_before_model(self):
        with patch('app.vision_ai.private_api.scene.routes.describe_clip') as describe:
            self.assertEqual(self.post(headers={'Content-Type': 'video/mp4'}).status_code, 401)
            self.assertEqual(self.post(b'').status_code, 422)
            self.assertEqual(self.post(b'x' * (CLIP_BODY_LIMIT + 1)).status_code, 413)
            self.assertEqual(self.post(headers={**HEADERS, 'Content-Type': 'image/jpeg'}).status_code, 415)
            with patch.dict(os.environ, {'CV_SCENE_PROVIDER': 'none'}):
                self.assertEqual(self.post().status_code, 503)
            describe.assert_not_called()

    def test_private_response_and_safe_error_if_model_fails(self):
        response = {'provider': 'ollama', 'model': MODEL, 'modelDigest': DIGEST, 'scope': 'sampled_frames',
                    'sampledFrames': 4, 'requiresReview': True, 'description': NOTES}
        with patch('app.vision_ai.private_api.scene.routes.describe_clip', return_value=response) as describe:
            result = self.post()
            self.assertEqual(result.json(), response)
            self.assertEqual(result.headers['Cache-Control'], 'no-store')
            describe.side_effect = SceneUnavailable('No local weights.')
            self.assertEqual(self.post().status_code, 503)
            describe.side_effect = SceneResponseInvalid('Invalid output.')
            self.assertEqual(self.post().status_code, 502)

    def test_busy_clip_returns_retry_hint_and_does_not_release_an_unowned_slot(self):
        with patch('app.vision_ai.private_api.scene.routes.capacity') as capacity:
            capacity.acquire_nowait.side_effect = WouldBlock()
            response = self.post()
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response.headers['Retry-After'], '2')
            capacity.release.assert_not_called()

    def test_four_panels_keep_chronological_order(self):
        frames = [np.full((200, 200, 3), index * 30, dtype=np.uint8) for index in range(8)]
        with patch('app.vision_ai.private_api.scene.frames.sample_clip', return_value=frames):
            with Image.open(io.BytesIO(contact_sheet(b'clip'))) as sheet:
                self.assertEqual(sheet.size, (896, 610))
                pixels = [sheet.getpixel((x, y))[0] for x, y in ((220, 150), (670, 150), (220, 450), (670, 450))]
                self.assertEqual(pixels, [0, 60, 150, 210])

    def test_runtime_sends_bounded_separate_images_in_chronological_order(self):
        frames = [np.full((360, 480, 3), index * 30, dtype=np.uint8) for index in range(8)]
        with patch('app.vision_ai.private_api.scene.frames.sample_clip', return_value=frames):
            pixels = []
            for jpeg in sampled_frame_jpegs(b'clip'):
                with Image.open(io.BytesIO(jpeg)) as frame:
                    self.assertEqual(frame.size, (224, 168))
                    pixels.append(frame.getpixel((0, 0))[0])
            self.assertEqual(pixels, [0, 60, 150, 210])
