"""Fetch and verify official Intel weights. Run from ai-service as a module."""
from argparse import ArgumentParser
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from app.vision_ai.private_api.openvino_assets import ARTIFACT_ROOT, FILES, verify


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--from-directory', type=Path, help='Verify and install weights already downloaded by the operator.')
    args = parser.parse_args()
    folder = Path(os.environ.get('CV_MODEL_DIR', '../models')) / 'openvino-face'
    folder.mkdir(parents=True, exist_ok=True)
    for name, (size, _) in FILES.items():
        path = folder / name
        if path.exists():
            verify(name, path.read_bytes())
            print(f'Already verified: {name}')
            continue
        if args.from_directory is None:
            with urlopen(f'{ARTIFACT_ROOT}/{name}', timeout=30) as response:
                content = response.read(size + 1)
        else:
            with (args.from_directory / name).open('rb') as source:
                content = source.read(size + 1)
        verify(name, content)
        with NamedTemporaryFile(dir=folder, delete=False) as temp:
            pending = Path(temp.name)
            try:
                temp.write(content)
                temp.close()
                pending.replace(path)
            finally:
                pending.unlink(missing_ok=True)
        print(f'Installed and verified: {name}')


if __name__ == '__main__':
    main()
