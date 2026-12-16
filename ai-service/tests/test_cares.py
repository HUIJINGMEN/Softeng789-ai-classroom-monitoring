import io
import json
import os
import time
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
from PIL import Image

from app.vision_ai.cares.settings import CaresSettings
from app.vision_ai.settings import selected_provider
from app.vision_ai.cares.tcp_transport import CaresTransport, CaresUnavailable, CaresProtocolError, CaresRejected
from app.vision_ai.cares.face_provider import CaresFaceProvider, VERSION, POSES, reference
from app.vision_ai.cares.pose_provider import CaresPoseProvider
from app.vision_ai.cares.image_input import prepare_image
from app.vision_ai.provider_selection import create_face_provider
from app.main import app


def photo():
    stream = io.BytesIO()
    Image.new('RGB', (320, 240), (90, 110, 130)).save(stream, format='PNG')
    return stream.getvalue()


def subject(identity=None):
    return {'studentId': str(uuid4()), 'modelVersion': VERSION,
            'templates': {'provider': 'cares', 'schemaVersion': 1, 'subjectId': identity or 'classlens_' + uuid4().hex}}


class WireSocket:
    """Real JSON/framing state machine; deterministic, no network permissions needed."""
    def __init__(self, transform=lambda value: value):
        self.stage = 0
        self.buffer = b''
        self.transform = transform
        self.sent = []
        self.closed = False

    def __enter__(self): return self
    def __exit__(self, *args): self.closed = True
    def settimeout(self, value):
        if value <= 0: raise AssertionError('Nonpositive socket timeout')

    def sendall(self, value):
        self.sent.append(value)
        if self.stage == 0:
            self.buffer = value
        elif self.stage == 1:
            request = json.loads(value)
            response = self.transform({**request, 'command': [], 'parameters': {'detections': []}, 'content': {}})
            self.payload = json.dumps(response).encode()
            self.buffer = str(len(self.payload)).encode()
        else:
            self.buffer = self.payload
        self.stage += 1

    def recv(self, size):
        # Echo and body can be fragmented; the upstream response header is undelimited.
        limit = min(size, 2) if self.stage in (1, 3) else size
        result, self.buffer = self.buffer[:limit], self.buffer[limit:]
        return result


class TransportTests(unittest.TestCase):
    def test_fragmented_echo_body_and_utf8_byte_length(self):
        sock = WireSocket()
        connector = Mock(return_value=sock)
        result = CaresTransport(CaresSettings(), connector).request('FACE', {'operation': 'detect'}, '测试')
        self.assertEqual(result['command'], [])
        self.assertEqual(int(sock.sent[0]), len(sock.sent[1]))
        self.assertTrue(sock.closed)
        connector.assert_called_once()

    def test_wrong_ids_incomplete_errors_and_nonfinite_json_fail_closed(self):
        changes = [({'request_id': 'other'}, CaresProtocolError), ({'robot_id': 'other'}, CaresProtocolError),
                   ({'command': ['FACE']}, CaresProtocolError), ({'command': ['ERR'], 'content': 'private/path'}, CaresRejected),
                   ({'content': float('nan')}, CaresProtocolError)]
        for fields, error in changes:
            with self.subTest(fields=fields):
                sock = WireSocket(lambda value: {**value, **fields})
                with self.assertRaises(error) as raised:
                    CaresTransport(CaresSettings(), Mock(return_value=sock)).request('FACE', {}, '')
                self.assertNotIn('private/path', str(raised.exception))
                self.assertTrue(sock.closed)

    def test_connection_failure_and_deadline_do_not_retry(self):
        connect = Mock(side_effect=TimeoutError('timeout with sensitive details'))
        with self.assertRaises(CaresUnavailable):
            CaresTransport(CaresSettings(), connect).request('FACE', {}, '')
        connect.assert_called_once()
        connect.reset_mock()
        with self.assertRaises(CaresUnavailable):
            CaresTransport(CaresSettings(), connect).request('FACE', {}, '', deadline=time.monotonic() - 1)
        connect.assert_not_called()

    def test_bounded_capacity_and_unsupported_module(self):
        connect = Mock()
        client = CaresTransport(CaresSettings(), connect)
        client._slots.acquire(); client._slots.acquire()
        with self.assertRaises(CaresUnavailable): client.request('FACE', {}, '')
        with self.assertRaises(ValueError): client.request('LLM', {}, '')
        connect.assert_not_called()

    def test_bad_header_and_truncated_payload_close_connection(self):
        for header in (b'0', b'8388609', b'garbage', b''):
            sock = WireSocket()
            original_recv = sock.recv
            sock.recv = lambda size: header if sock.stage == 2 else original_recv(size)
            with self.subTest(header=header), self.assertRaises(CaresProtocolError):
                CaresTransport(CaresSettings(), Mock(return_value=sock)).request('FACE', {}, '')
            self.assertTrue(sock.closed)
        sock = WireSocket()
        original_recv = sock.recv
        sock.recv = lambda size: b'' if sock.stage == 3 else original_recv(size)
        with self.assertRaises(CaresUnavailable):
            CaresTransport(CaresSettings(), Mock(return_value=sock)).request('FACE', {}, '')


class ProviderTests(unittest.TestCase):
    def setUp(self):
        self.transport = Mock()
        self.transport.settings = CaresSettings()
        self.face = CaresFaceProvider(self.transport)

    def detect(self, detections):
        self.transport.request.return_value = {'parameters': {'detections': detections}}

    def test_laboratory_only_mode_does_not_load_local_weights(self):
        with patch.dict(os.environ, {'CV_PROVIDER': 'cares', 'CV_FALLBACK_PROVIDER': 'none'}), patch('app.vision_ai.legacy_local.face_engine.LegacyLocalFaceEngine') as local:
            self.assertIsInstance(create_face_provider(), CaresFaceProvider)
            local.assert_not_called()
        with patch.dict(os.environ, {'CV_PROVIDER': 'typo'}), self.assertRaises(ValueError): selected_provider()
        with patch.dict(os.environ, {'CV_PROVIDER': 'local'}), patch('app.vision_ai.legacy_local.face_engine.LegacyLocalFaceEngine') as local:
            self.assertIs(create_face_provider(), local.return_value)

    def test_capture_count_and_invalid_image(self):
        for count, reasons in ((0, ['NO_FACE']), (1, []), (2, ['MULTIPLE_FACES'])):
            self.detect([{}] * count)
            self.assertEqual(self.face.check_capture(photo()), {'accepted': not reasons, 'reasons': reasons})
        self.assertEqual(self.face.check_capture(b'private-invalid-image')['reasons'], ['INVALID_IMAGE'])

    def test_enrollment_preflight_finishes_before_writes_and_reference_is_opaque(self):
        self.detect([{}])
        result = self.face.enroll([photo()] * 7, POSES)
        self.assertEqual(result['modelVersion'], VERSION)
        identity = reference(result['templates'])
        calls = self.transport.request.call_args_list
        self.assertEqual([c.args[1]['operation'] for c in calls], ['detect'] * 7 + ['enroll'] * 7)
        self.assertEqual({c.args[1]['name'] for c in calls[7:]}, {identity})
        self.assertEqual(result['identityStatus'], 'TEACHER_REVIEW_REQUIRED')
        self.assertNotIn('studentId', result['templates'])

    def test_failed_preflight_never_enrolls_and_failed_writes_never_retry(self):
        self.detect([])
        with self.assertRaises(ValueError): self.face.enroll([photo()] * 7, POSES)
        self.assertEqual(self.transport.request.call_count, 1)
        self.transport.request.reset_mock()
        self.transport.request.side_effect = [{'parameters': {'detections': [{}]}}] * 7 + [CaresUnavailable('offline')]
        with self.assertRaises(CaresUnavailable): self.face.enroll([photo()] * 7, POSES)
        self.assertEqual(self.transport.request.call_count, 8)

    def test_roster_scope_optional_score_duplicates_and_box_coordinates(self):
        person = subject(); identity = reference(person['templates'])
        self.detect([{'name': identity, 'box': [32, 24, 96, 120]},
                     {'name': 'someone-outside-class', 'box': [0, 0, 80, 80]}])
        result = self.face.recognize(photo(), [person])
        self.assertEqual(result['faces'][0]['candidates'], [{'studentId': person['studentId'], 'similarity': None}])
        self.assertEqual(result['faces'][0]['box'], {'x': .1, 'y': .1, 'width': .2, 'height': .4})
        self.assertEqual(result['faces'][1]['decision'], 'UNKNOWN')
        self.assertNotIn('someone-outside-class', str(result))
        self.detect([{'name': identity, 'box': [0, 0, 80, 80]}] * 2)
        self.assertTrue(all(f['decision'] == 'UNCERTAIN' for f in self.face.recognize(photo(), [person])['faces']))

    def test_invalid_boxes_scores_payloads_and_legacy_vectors_are_rejected(self):
        person = subject()
        for detection in ({'box': [-1, 0, 1, 1]}, {'box': [0, 0, 9999, 9999]},
                          {'box': [0, 0, 80, 80], 'similarity': float('nan')}, {'box': 'invalid'}):
            self.detect([detection])
            with self.subTest(detection=detection), self.assertRaises(CaresProtocolError): self.face.recognize(photo(), [person])
        for payload in ([], {'provider': 'cares', 'schemaVersion': 1, 'subjectId': '../private'},
                        {**person['templates'], 'schemaVersion': True}, {**person['templates'], 'extra': True}):
            with self.assertRaises(ValueError): reference(payload)
        person['modelVersion'] = 'legacy-local'
        with self.assertRaises(ValueError): self.face.recognize(photo(), [person])

    def test_pose_returns_keypoints_not_invented_events(self):
        self.transport.request.return_value = {'content': {'keypoints': [[[1, 2, .9]]], 'image': 'not-returned'}}
        result = CaresPoseProvider(self.transport).estimate(photo())
        self.assertEqual(result['events'], [])
        self.assertNotIn('image', result)
        self.assertEqual(self.transport.request.call_args.args[1], {'confidence': .5, 'return': 'keypoints'})
        for keypoints in ('unknown', [float('nan')], {'joint': [1, 2]}, [[[[[[[1]]]]]]]):
            self.transport.request.return_value = {'content': {'keypoints': keypoints}}
            with self.assertRaises(CaresProtocolError): CaresPoseProvider(self.transport).estimate(photo())

    def test_images_are_validated_and_bounded(self):
        result = prepare_image(photo())
        import base64
        self.assertLessEqual(len(base64.b64decode(result.content)), 600000)
        self.assertEqual((result.width, result.height), (320, 240))
        for raw in (b'', b'not-image', b'x' * (7 * 1024 * 1024 + 1)):
            with self.assertRaises(ValueError): prepare_image(raw)


class CaresApiTests(unittest.TestCase):
    def test_frame_composes_cares_face_and_pose_without_action_labels(self):
        transport = Mock(settings=CaresSettings())
        transport.request.side_effect = [
            {'parameters': {'detections': []}}, {'content': {'keypoints': [[[10, 20, 0.9]]]}},
        ]
        with patch.dict(os.environ, {'CV_PROVIDER': 'cares', 'CV_FALLBACK_PROVIDER': 'none', 'CV_SERVICE_KEY': 't' * 32}), \
                patch('app.vision_ai.provider_selection.cares_transport', return_value=transport), \
                patch('app.vision_ai.provider_selection.cares_face_provider', return_value=CaresFaceProvider(transport)), \
                TestClient(app) as client:
            response = client.post('/v2/face/frame', headers={'X-CV-Service-Key': 't' * 32},
                                   files={'image': ('frame.png', photo(), 'image/png')})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['boxes'], [])
        self.assertEqual(response.json()['pose']['keypoints'], [[[10, 20, 0.9]]])
        self.assertEqual(response.json()['pose']['events'], [])
        self.assertEqual([call.args[0] for call in transport.request.call_args_list], ['FACE', 'HPE'])

    def test_lab_frame_in_local_mode_does_not_invoke_any_face_provider(self):
        with patch.dict(os.environ, {'CV_PROVIDER': 'local', 'CV_SERVICE_KEY': 't' * 32}), \
                patch('app.vision_ai.provider_selection.cares_face_provider') as lab, \
                patch('app.vision_ai.legacy_local.face_engine.LegacyLocalFaceEngine') as local, TestClient(app) as client:
            response = client.post('/v2/face/frame', headers={'X-CV-Service-Key': 't' * 32},
                                   files={'image': ('frame.png', photo(), 'image/png')})
        self.assertEqual(response.status_code, 503)
        lab.assert_not_called()
        local.assert_not_called()

    def test_new_endpoints_require_cv_key_before_processing(self):
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client:
            for endpoint in ('frame', 'pose'):
                with self.subTest(endpoint=endpoint):
                    self.assertEqual(client.post('/v2/face/' + endpoint).status_code, 401)
                    self.assertEqual(client.post('/v2/face/' + endpoint, headers={'X-AI-Adapter-Key': 'wrong'}).status_code, 401)

    def test_remote_failure_is_unavailable_not_a_local_fallback(self):
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client, \
                patch('app.vision_ai.provider_selection.create_pose_provider', side_effect=CaresUnavailable('offline')), \
                patch('app.vision_ai.legacy_local.face_engine.LegacyLocalFaceEngine') as local:
            response = client.post('/v2/face/pose', headers={'X-CV-Service-Key': 't' * 32}, files={'image': ('frame.png', photo(), 'image/png')})
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.headers['cache-control'], 'no-store')
            local.assert_not_called()

    def test_lab_reference_round_trip_and_null_score(self):
        person = subject()
        transport = Mock(settings=CaresSettings())
        transport.request.return_value = {'parameters': {'detections': [{'name': reference(person['templates']), 'box': [0, 0, 100, 100]}]}}
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client, \
                patch('app.vision_ai.routes.available_face_provider', return_value=CaresFaceProvider(transport)):
            response = client.post('/v2/face/recognize', headers={'X-CV-Service-Key': 't' * 32},
                                   data={'subjects': json.dumps([person])}, files={'image': ('frame.png', photo(), 'image/png')})
            self.assertEqual(response.status_code, 200)
            self.assertIsNone(response.json()['faces'][0]['candidates'][0]['similarity'])
