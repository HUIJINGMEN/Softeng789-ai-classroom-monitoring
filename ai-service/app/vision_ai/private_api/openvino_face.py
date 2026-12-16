"""OpenVINO identity embeddings with Intel's documented five-point face alignment."""

import hashlib
import os
from pathlib import Path

import cv2
import numpy as np

from app.vision_ai.embedding_pipeline import YuNetEmbeddingPipeline, model_file, normalized
from app.vision_ai.private_api.openvino_assets import FILES, MODEL, verify

VERSION = 'openvino-yunet-retail-0095-v1'
DETECTOR = 'face_detection_yunet_2023mar.onnx'
DETECTOR_SHA256 = '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'
ALIGNED_POINTS = 128 * np.array(
    [
        (0.31556875, 0.46157411),
        (0.68262292, 0.46157411),
        (0.50026250, 0.64050536),
        (0.34947188, 0.82469196),
        (0.65343646, 0.82469196),
    ],
    dtype=np.float32,
)


def align_face(image, face):
    points = np.asarray(face[4:14], dtype=np.float32).reshape(5, 2).copy()
    # YuNet gives right then left features anatomically; normalize to image-left then image-right.
    points[:2] = points[:2][np.argsort(points[:2, 0])]
    points[3:] = points[3:][np.argsort(points[3:, 0])]
    if not np.isfinite(points).all():
        raise ValueError('Face landmarks cannot be aligned.')
    matrix, _ = cv2.estimateAffinePartial2D(points, ALIGNED_POINTS, method=cv2.LMEDS)
    if matrix is None or not np.isfinite(matrix).all():
        raise ValueError('Face landmarks cannot be aligned.')
    return cv2.warpAffine(image, matrix, (128, 128))


class OpenVinoFaceEngine(YuNetEmbeddingPipeline):
    dimensions = 256

    def __init__(self):
        from openvino import Core

        folder = Path(os.environ.get('CV_MODEL_DIR', '../models'))
        detector = model_file(folder, DETECTOR)
        if hashlib.sha256(detector.read_bytes()).hexdigest() != DETECTOR_SHA256:
            raise RuntimeError('YuNet model checksum mismatch.')
        weights = folder / 'openvino-face'
        for name in FILES:
            verify(name, model_file(weights, name).read_bytes())
        super().__init__(
            detector,
            VERSION,
            float(os.environ.get('CV_OPENVINO_MATCH_THRESHOLD', '.65')),
            float(os.environ.get('CV_OPENVINO_MATCH_MARGIN', '.08')),
        )
        core = Core()
        self.recognizer = core.compile_model(str(model_file(weights, f'{MODEL}.xml')), 'CPU')

    def embedding(self, image, face):
        aligned = align_face(image, face)
        tensor = np.ascontiguousarray(aligned.transpose(2, 0, 1)[None], dtype=np.float32)
        output = self.recognizer([tensor])[self.recognizer.output(0)]
        return normalized(output, self.dimensions)

    def enroll(self, contents, poses):
        return {**super().enroll(contents, poses), 'provider': 'openvino'}

    def recognize(self, content, subjects):
        return {**super().recognize(content, subjects), 'provider': 'openvino'}
