"""Pinned Open Model Zoo artifacts; the application never downloads them at runtime."""
from hashlib import sha384

MODEL = 'face-reidentification-retail-0095'
ARTIFACT_ROOT = f'https://storage.openvinotoolkit.org/repositories/open_model_zoo/2023.0/models_bin/1/{MODEL}/FP32'
FILES = {
    f'{MODEL}.xml': (237585, 'd5adadadf98f45459bf740b0d5cb425b029ef81133280d3b4f9d0ba0d565b8e21b834c3d030448b8926d849340a8ca7a'),
    f'{MODEL}.bin': (4427256, '953bb75f16d4e7faa0a19700871e6107726cb83e0e062215a841848335694a1e274c61efacab81b4d240d935fe30efda'),
}


def verify(name, data):
    size, checksum = FILES[name]
    if len(data) != size or sha384(data).hexdigest() != checksum:
        raise RuntimeError('OpenVINO model failed integrity verification.')
