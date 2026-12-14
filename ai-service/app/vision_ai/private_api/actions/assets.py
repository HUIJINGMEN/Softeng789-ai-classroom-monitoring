"""Pinned OpenMMLab releases for the eight-frame Kinetics-400 TSM pilot."""
import os
from hashlib import sha256
from pathlib import Path

MODEL_VERSION = 'mmaction2-tsm-mobilenetv2-k400-v1'
MODEL_NAME = 'tsm_imagenet-pretrained-mobilenetv2_8xb16-1x1x8-100e_kinetics400-rgb'
FILES = {
    'tsm.pth': (
        11199437, '401127fd339782fd37a83a749d53cd690aa0b3319d71166ab4b5f326d87aa517',
        f'https://download.openmmlab.com/mmaction/v1.0/recognition/tsm/{MODEL_NAME}/{MODEL_NAME}_20230414-401127fd.pth',
    ),
    'kinetics400.txt': (
        5956, 'e9f2806fe9109b851a80a74841244f6f8c9d10917fa0229cd82bab67f2f8e28f',
        'https://raw.githubusercontent.com/open-mmlab/mmaction2/v1.2.0/tools/data/kinetics/label_map_k400.txt',
    ),
}


def folder():
    return Path(os.environ.get('CV_MODEL_DIR', '../models')) / 'mmaction2'


def verified_bytes(name, source):
    size, checksum, _ = FILES[name]
    content = source.read(size + 1)
    if len(content) != size or sha256(content).hexdigest() != checksum:
        raise ValueError(f'Action model asset {name} failed integrity verification.')
    return content


def read_asset(name):
    with (folder() / name).open('rb') as source:
        return verified_bytes(name, source)
