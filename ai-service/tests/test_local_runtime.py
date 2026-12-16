from unittest import TestCase

from scripts.check_local_runtime import required_modules


class LocalRuntimeTest(TestCase):
    def test_checks_selected_libraries_without_duplicate_imports(self):
        self.assertEqual(
            ('uvicorn', 'fastapi', 'httpx', 'cv2', 'openvino', 'mediapipe', 'onnxruntime', 'rtmlib', 'PIL', 'mmaction', 'av'),
            required_modules('openvino', 'rtmpose', None, 'mmaction2', 'qwen3-vl'),
        )

    def test_remote_provider_does_not_require_local_inference_dependencies(self):
        self.assertEqual(('uvicorn', 'fastapi', 'httpx', 'PIL'), required_modules('cares', 'cares', None, 'none', 'none'))

    def test_face_only_local_provider_still_requires_the_image_decoder(self):
        self.assertIn('PIL', required_modules('local', 'none', None, 'none', 'none'))
        self.assertIn('PIL', required_modules('openvino', 'none', None, 'none', 'none'))

    def test_scene_without_action_classification_still_uses_video_decoder(self):
        self.assertEqual(('uvicorn', 'fastapi', 'httpx', 'cv2', 'PIL', 'av'),
                         required_modules('local', 'none', None, 'none', 'qwen3-vl'))
