"""Install the pinned Face Landmarker using a verified download or a local copy."""
from argparse import ArgumentParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from app.vision_ai.private_api.registration_pose import MODEL_SIZE, model_path, verify_model

OFFICIAL_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--from-file', type=Path, help='Use an existing Face Landmarker asset.')
    args = parser.parse_args()
    target = model_path()
    if target.exists():
        with target.open('rb') as source:
            verify_model(source.read(MODEL_SIZE + 1))
        print('Face Landmarker model already verified.')
        return
    if args.from_file:
        with args.from_file.open('rb') as source:
            content = source.read(MODEL_SIZE + 1)
    else:
        with urlopen(OFFICIAL_MODEL, timeout=30) as response:
            content = response.read(MODEL_SIZE + 1)
    verify_model(content)
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        pending = Path(temp.name)
        try:
            temp.write(content)
            temp.close()
            pending.replace(target)
        finally:
            pending.unlink(missing_ok=True)
    print('Face Landmarker model installed and verified.')


if __name__ == '__main__':
    main()
