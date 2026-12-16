"""Retained YuNet/SFace provider. No OpenVINO dependency."""
import hashlib
import json
import os
from pathlib import Path

import cv2

from app.vision_ai.embedding_pipeline import YuNetEmbeddingPipeline, model_file, normalized


class LegacyLocalFaceEngine(YuNetEmbeddingPipeline):
    def __init__(self):
        folder = Path(os.environ.get('CV_MODEL_DIR', '../models'))
        manifest = json.loads((folder / 'manifest.json').read_text())
        files = [model_file(folder, item['file']) for item in manifest['models']]
        for path, item in zip(files, manifest['models']):
            if hashlib.sha256(path.read_bytes()).hexdigest() != item['sha256']:
                raise RuntimeError('Model checksum mismatch.')
        super().__init__(files[0], manifest['version'], float(os.environ.get('CV_MATCH_THRESHOLD', '.5')),
                         float(os.environ.get('CV_MATCH_MARGIN', '.08')))
        self.recognizer = cv2.FaceRecognizerSF.create(str(files[1]), '')

    def embedding(self, image, face):
        return normalized(self.recognizer.feature(self.recognizer.alignCrop(image, face)))
