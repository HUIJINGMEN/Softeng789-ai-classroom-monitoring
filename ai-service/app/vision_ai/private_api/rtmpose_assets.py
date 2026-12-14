"""OpenMMLab ONNX archives, pinned against the rtmlib maintainer's published hashes."""
import hashlib
import os
from pathlib import Path

SOURCE = 'https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk'
# Filename stem, archive hash, extracted ONNX hash, extracted byte size.
ARTIFACTS = {
    'detector': ('yolox_tiny_8xb8-300e_humanart-6f3252f9',
        '36e09ca555916253fa1b5d51bec01e48e98e1f0af966c51ce3e844d8c8fc4cfc',
        'ceb11c07298f95c50d7c5abeb906d03340c85f23aa79e3e66966e7fb6c307250', 20283006),
    'pose': ('rtmpose-s_simcc-body7_pt-body7_420e-256x192-acd4a1ef_20230504',
        '7673922e531014906ca4f0f239b7e233b740146a10b632deaa2a28d45470d802',
        '9aeb635b83f86aea45cf45d85798f7eba1a162de8e0d721c44e54fe5eebaf47d', 21890172),
}


def model_directory():
    return Path(os.environ.get('CV_MODEL_DIR', '../models')) / 'rtmpose'


def checked_model(kind):
    path = model_directory() / f'{kind}.onnx'
    _, _, checksum, size = ARTIFACTS[kind]
    with path.open('rb') as stream:
        if path.stat().st_size != size or hashlib.file_digest(stream, 'sha256').hexdigest() != checksum:
            raise RuntimeError('RTMPose asset failed integrity verification.')
    return str(path)
