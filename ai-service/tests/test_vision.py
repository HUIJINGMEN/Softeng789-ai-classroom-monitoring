import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

import numpy as np
from PIL import Image
from fastapi.testclient import TestClient
from app.main import app
from app.vision_ai.embedding_pipeline import YuNetEmbeddingPipeline, classify, model_file, normalized
from app.vision_ai.enrollment_capture import POSES
from app.vision_ai.image_input import decode_image
from app.vision_ai.legacy_local.face_engine import LegacyLocalFaceEngine


def photo(width=320, height=240):
    output = io.BytesIO()
    Image.new('RGB', (width, height), (100, 120, 140)).save(output, format='PNG')
    return output.getvalue()


def vector(index=0):
    result = np.zeros(128, dtype=np.float32); result[index] = 1
    return result.tolist()


class VisionTests(unittest.TestCase):
    @patch('app.vision_ai.embedding_pipeline.cv2.setNumThreads')
    @patch('app.vision_ai.embedding_pipeline.cv2.FaceDetectorYN.create')
    def test_matching_settings_accept_only_finite_values_inside_open_unit_interval(self, create_detector, set_threads):
        for invalid in (-0.01, 0.0, 1.0, 1.01, float('nan'), float('inf'), -float('inf')):
            for threshold, margin in ((invalid, 0.08), (0.65, invalid)):
                with self.subTest(threshold=threshold, margin=margin):
                    with self.assertRaisesRegex(RuntimeError, 'Invalid matching thresholds'):
                        YuNetEmbeddingPipeline('detector.onnx', 'test', threshold, margin)
        create_detector.assert_not_called()
        set_threads.assert_not_called()

        pipeline = YuNetEmbeddingPipeline('detector.onnx', 'test', 0.65, 0.08)
        self.assertEqual((pipeline.threshold, pipeline.margin), (0.65, 0.08))
        self.assertEqual(pipeline.threshold_version, 'uncalibrated-pilot:0.65:0.08')
        create_detector.assert_called_once()

    def test_cv_openapi_documents_runtime_error_responses(self):
        schema = app.openapi()
        for endpoint in ('enroll', 'check-capture', 'recognize'):
            responses = schema['paths'][f'/v2/face/{endpoint}']['post']['responses']
            for status in ('401', '413', '422', '503'):
                with self.subTest(endpoint=endpoint, status=status):
                    self.assertTrue(responses[status]['description'])

    def test_capture_check_reports_quality_without_creating_identity_templates(self):
        engine = self.fake_engine()
        with patch.object(engine, 'embedding') as embed:
            for detected, quality, expected in [([], [], ['NO_FACE']),
                    ([np.zeros(15)] * 2, [], ['MULTIPLE_FACES']),
                    ([np.zeros(15)], ['BLUR', 'LIGHTING'], ['BLUR', 'LIGHTING']),
                    ([np.zeros(15)], ['FACE_TOO_SMALL'], ['FACE_TOO_SMALL']),
                    ([np.zeros(15)], [], [])]:
                with patch.object(engine, 'faces', return_value=detected), patch.object(engine, 'quality', return_value=quality):
                    self.assertEqual(engine.check_capture(photo()), {'accepted': not expected, 'reasons': expected})
            self.assertEqual(engine.check_capture(b'invalid'), {'accepted': False, 'reasons': ['INVALID_IMAGE']})
            embed.assert_not_called()

    def test_capture_check_api_auth_limits_and_safe_response(self):
        engine = self.fake_engine()
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client, \
                patch('app.vision_ai.routes.available_face_provider', return_value=engine), patch.object(engine, 'faces', return_value=[]):
            files = {'image': ('capture.png', photo(), 'image/png')}
            self.assertEqual(client.post('/v2/face/check-capture', files=files).status_code, 401)
            headers = {'X-CV-Service-Key': 't' * 32}
            result = client.post('/v2/face/check-capture', files=files, headers=headers)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.headers['cache-control'], 'no-store')
            self.assertEqual(result.json(), {'accepted': False, 'reasons': ['NO_FACE']})
            self.assertEqual(client.post('/v2/face/check-capture', headers=headers,
                files={'image': ('big.png', b'x' * (7 * 1024 * 1024 + 1), 'image/png')}).status_code, 413)

    def test_unknown_and_ambiguous_are_not_forced_matches(self):
        subjects = [{'studentId': 'a', 'templates': [vector(0)]}]
        self.assertEqual(classify(vector(1), subjects, .5, .08), ('UNKNOWN', []))
        self.assertEqual(classify(vector(0), subjects, .5, .08)[0], 'MATCH_CANDIDATE')
        subjects.append({'studentId': 'b', 'templates': [vector(0)]})
        self.assertEqual(classify(vector(0), subjects, .5, .08)[0], 'UNCERTAIN')

    def test_invalid_embeddings_are_rejected(self):
        for item in [[0] * 128, [1, 2], [float('nan')] * 128, [float('inf')] * 128]:
            with self.assertRaises(ValueError): normalized(item)

    def test_image_validation_and_exif_orientation(self):
        self.assertEqual(decode_image(photo()).shape, (240, 320, 3))
        for invalid in [b'not an image', b'', b'x' * (7 * 1024 * 1024 + 1)]:
            with self.assertRaises(ValueError): decode_image(invalid)
        out = io.BytesIO(); exif = Image.Exif(); exif[274] = 6
        Image.new('RGB', (30, 20)).save(out, format='JPEG', exif=exif)
        self.assertEqual(decode_image(out.getvalue()).shape, (30, 20, 3))

    def fake_engine(self):
        engine = LegacyLocalFaceEngine.__new__(LegacyLocalFaceEngine); engine.lock = threading.Lock()
        engine.threshold = .5; engine.margin = .08; engine.version = 'test'; engine.threshold_version = 'test:.5:.08'
        return engine

    def test_observe_returns_clipped_face_boxes_without_matching(self):
        engine = self.fake_engine()
        with patch.object(engine, 'faces', return_value=[np.array([160, 120, 320, 240])]), \
                patch.object(engine, 'embedding') as embed:
            result = engine.observe(photo())
        self.assertEqual(result, {'count': 1, 'boxes': [{'x': .5, 'y': .5, 'width': .5, 'height': .5}]})
        embed.assert_not_called()

    def test_duplicate_matches_need_teacher_review(self):
        engine = self.fake_engine()
        with patch.object(engine, 'faces', return_value=[np.array([10, 10, 100, 100]), np.array([150, 10, 100, 100])]), \
                patch.object(engine, 'quality', return_value=[]), patch.object(engine, 'embedding', return_value=np.array(vector())):
            result = engine.recognize(photo(), [{'studentId': 'a', 'templates': [vector()]}])
        self.assertEqual([f['decision'] for f in result['faces']], ['UNCERTAIN', 'UNCERTAIN'])
        self.assertTrue(all('DUPLICATE_IDENTITY' in f['qualityReasons'] for f in result['faces']))

    def test_quality_failure_never_produces_candidates(self):
        engine = self.fake_engine()
        with patch.object(engine, 'faces', return_value=[np.array([10, 10, 10, 10])]):
            result = engine.recognize(photo(), [{'studentId': 'a', 'templates': [vector()]}])
        self.assertEqual(result['faces'][0]['decision'], 'LOW_QUALITY')
        self.assertEqual(result['faces'][0]['candidates'], [])

    def test_enrollment_rejects_missing_or_multiple_faces_and_inconsistent_identity(self):
        engine = self.fake_engine(); image = photo()
        with self.assertRaises(ValueError): engine.enroll([image], ['front'])
        for faces in [[], [np.zeros(15), np.zeros(15)]]:
            with patch.object(engine, 'faces', return_value=faces), self.assertRaises(ValueError):
                engine.enroll([image] * 7, POSES)
        with patch.object(engine, 'faces', return_value=[np.zeros(15)]), patch.object(engine, 'quality', return_value=[]), \
                patch.object(engine, 'embedding', side_effect=[np.array(vector(0)), np.array(vector(1))]), self.assertRaises(ValueError):
            engine.enroll([image] * 7, POSES)

    def test_enrollment_error_reports_first_failed_capture_and_safe_reasons(self):
        engine = self.fake_engine()
        for reasons in [['BLUR'], ['LIGHTING'], ['FACE_TOO_SMALL'], ['BLUR', 'LIGHTING']]:
            with self.subTest(reasons=reasons), patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client, \
                    patch('app.vision_ai.routes.available_face_provider', return_value=engine), \
                    patch.object(engine, 'faces', return_value=[np.zeros(15)]), \
                    patch.object(engine, 'quality', side_effect=[[], [], reasons]), \
                    patch.object(engine, 'embedding', return_value=np.array(vector())):
                response = client.post('/v2/face/enroll', headers={'X-CV-Service-Key': 't' * 32},
                    data={'poses': json.dumps(POSES)},
                    files=[('images', (f'{i}.png', photo(), 'image/png')) for i in range(7)])
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json(), {'detail': {'code': 'ENROLLMENT_CAPTURE_REJECTED',
                    'captureNumber': 3, 'reasons': reasons}})
                self.assertEqual(response.headers['cache-control'], 'no-store')

    def test_enrollment_face_count_identity_and_decode_diagnostics(self):
        engine = self.fake_engine()
        captures = [photo()] * 7
        for faces, code in [([], 'NO_FACE'), ([np.zeros(15), np.zeros(15)], 'MULTIPLE_FACES')]:
            with patch.object(engine, 'faces', return_value=faces), self.assertRaises(ValueError) as error:
                engine.enroll(captures, POSES)
            self.assertEqual(error.exception.detail['captureNumber'], 1)
            self.assertEqual(error.exception.detail['reasons'], [code])
        with patch.object(engine, 'faces', return_value=[np.zeros(15)]), patch.object(engine, 'quality', return_value=[]), \
                patch.object(engine, 'embedding', side_effect=[np.array(vector(0)), np.array(vector(1))]), self.assertRaises(ValueError) as error:
            engine.enroll(captures, POSES)
        self.assertEqual(error.exception.detail, {'code': 'ENROLLMENT_CAPTURE_REJECTED',
            'captureNumber': 2, 'reasons': ['INCONSISTENT_IDENTITY']})
        with self.assertRaises(ValueError) as error:
            engine.enroll([b'invalid-private-content'] * 7, POSES)
        self.assertEqual(error.exception.detail['reasons'], ['INVALID_IMAGE'])
        self.assertNotIn('invalid-private-content', str(error.exception))

    def test_successful_enrollment_does_not_claim_liveness_or_automatic_pose_checks(self):
        engine = self.fake_engine()
        with patch.object(engine, 'faces', return_value=[np.zeros(15)]), patch.object(engine, 'quality', return_value=[]), \
                patch.object(engine, 'embedding', return_value=np.array(vector())):
            result = engine.enroll([photo()] * 7, POSES)
        self.assertEqual(len(result['templates']), 7)
        self.assertEqual(result['padStatus'], 'NOT_PERFORMED')
        self.assertEqual(result['poseStatus'], 'TEACHER_REVIEW_REQUIRED')

    def test_api_auth_size_and_malformed_roster(self):
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client:
            self.assertEqual(client.post('/v2/face/recognize').status_code, 401)
            # The legacy adapter credential never authorizes the CV protocol.
            self.assertEqual(client.post('/v2/face/recognize', headers={'X-AI-Adapter-Key': 'test-only-secret'}).status_code, 401)
            headers = {'X-CV-Service-Key': 't' * 32}
            self.assertEqual(client.post('/v2/face/recognize', headers=headers, content=b'x' * (9 * 1024 * 1024 + 1)).status_code, 413)
            self.assertEqual(client.post('/v2/face/recognize', headers=headers, data={'subjects': 'not-json'}, files={'image': ('test.png', photo(), 'image/png')}).status_code, 422)
            with patch('app.vision_ai.routes.available_face_provider', return_value=self.fake_engine()):
                roster = [{'studentId': str(uuid4()), 'modelVersion': 'test', 'templates': [[0] * 128]}]
                self.assertEqual(client.post('/v2/face/recognize', headers=headers, data={'subjects': json.dumps(roster)}, files={'image': ('test.png', photo(), 'image/png')}).status_code, 422)

    def test_manifest_cannot_point_outside_the_model_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / 'models'
            folder.mkdir()
            (Path(tmp) / 'outside.onnx').write_bytes(b'x')
            (folder / 'inside.onnx').write_bytes(b'x')
            self.assertEqual(model_file(folder, 'inside.onnx'), (folder / 'inside.onnx').resolve())
            for name in ['../outside.onnx', str(Path(tmp) / 'outside.onnx'), 'sub/inside.onnx', '..', '.', '', None]:
                with self.subTest(name=name), self.assertRaises(RuntimeError):
                    model_file(folder, name)
            (folder / 'manifest.json').write_text(json.dumps({'version': 'v', 'models': [
                {'file': '../outside.onnx', 'sha256': hashlib.sha256(b'x').hexdigest()}]}))
            with patch.dict(os.environ, {'CV_MODEL_DIR': str(folder)}), self.assertRaises(RuntimeError):
                LegacyLocalFaceEngine()

    def test_real_pinned_models_load_and_no_face_smoke(self):
        folder = Path(__file__).resolve().parents[2] / 'models'
        if not (folder / 'manifest.json').exists(): self.skipTest('Run scripts/install_cv_models.py for real-model smoke testing.')
        with patch.dict(os.environ, {'CV_MODEL_DIR': str(folder)}):
            engine = LegacyLocalFaceEngine()
            self.assertEqual(engine.recognize(photo(), [])['faces'], [])
            self.assertEqual(engine.check_capture(photo()), {'accepted': False, 'reasons': ['NO_FACE']})
            captures = [photo()] * 7
            with self.assertRaises(ValueError):
                engine.enroll(captures, POSES)

    def test_successful_api_contract_with_synthetic_inference(self):
        engine = self.fake_engine()
        with patch.dict(os.environ, {'CV_SERVICE_KEY': 't' * 32}), TestClient(app) as client, \
                patch('app.vision_ai.routes.available_face_provider', return_value=engine), \
                patch.object(engine, 'faces', return_value=[np.array([10, 10, 100, 100])]), \
                patch.object(engine, 'quality', return_value=[]), patch.object(engine, 'embedding', return_value=np.array(vector())):
            headers = {'X-CV-Service-Key': 't' * 32}
            enrollment = client.post('/v2/face/enroll', headers=headers, data={'poses': json.dumps(POSES)},
                files=[('images', (f'{i}.png', photo(), 'image/png')) for i in range(7)])
            self.assertEqual(enrollment.status_code, 200)
            subject_id = str(uuid4())
            subjects = [{'studentId': subject_id, 'modelVersion': 'test', 'templates': enrollment.json()['templates']}]
            result = client.post('/v2/face/recognize', headers=headers, data={'subjects': json.dumps(subjects)}, files={'image': ('group.png', photo(), 'image/png')})
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.headers['cache-control'], 'no-store')
            self.assertEqual(result.json()['faces'][0]['candidates'][0]['studentId'], subject_id)


if __name__ == '__main__': unittest.main()
