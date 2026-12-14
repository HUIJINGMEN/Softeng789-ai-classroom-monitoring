"""Install only the pinned ONNX files from OpenMMLab's published SDK archives."""
from argparse import ArgumentParser
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from zipfile import ZipFile

from app.vision_ai.private_api.rtmpose_assets import ARTIFACTS, SOURCE, checked_model, model_directory

ARCHIVE_LIMIT = 32 * 1024 * 1024


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--from-directory', type=Path, help='Verify local detector.zip and pose.zip instead of downloading.')
    args = parser.parse_args()
    folder = model_directory()
    folder.mkdir(parents=True, exist_ok=True)
    for kind, (name, archive_hash, model_hash, size) in ARTIFACTS.items():
        target = folder / f'{kind}.onnx'
        if not target.exists():
            source = (urlopen(f'{SOURCE}/{name}.zip', timeout=45) if args.from_directory is None
                      else (args.from_directory / f'{kind}.zip').open('rb'))
            with source:
                archive = source.read(ARCHIVE_LIMIT + 1)
            if len(archive) > ARCHIVE_LIMIT or sha256(archive).hexdigest() != archive_hash:
                raise RuntimeError(f'Unexpected {kind} archive; nothing was installed from it.')
            with ZipFile(BytesIO(archive)) as bundle:
                (entry,) = [item for item in bundle.infolist() if item.filename.endswith('/end2end.onnx')]
                if entry.file_size != size:
                    raise RuntimeError('Unexpected ONNX size.')
                model = bundle.read(entry)
            if sha256(model).hexdigest() != model_hash:
                raise RuntimeError('Unexpected ONNX checksum.')
            with NamedTemporaryFile(dir=folder, delete=False) as stream:
                pending = Path(stream.name)
                try:
                    stream.write(model)
                    stream.close()
                    pending.replace(target)
                finally:
                    pending.unlink(missing_ok=True)
        checked_model(kind)
        print(f'Verified {kind}.onnx')


if __name__ == '__main__':
    main()
