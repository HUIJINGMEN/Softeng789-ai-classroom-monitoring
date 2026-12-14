"""Read-only laboratory smoke test using a generated blank image, never enrollment photos."""
import argparse
import io
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from PIL import Image
from app.vision_ai.cares.settings import CaresSettings
from app.vision_ai.cares.image_input import prepare_image
from app.vision_ai.cares.tcp_transport import CaresTransport, CaresUnavailable, CaresProtocolError, CaresRejected


def shape(value, depth=0):
    """Only structural metadata is printed; no names, image bytes or server paths."""
    if depth > 4:
        return type(value).__name__
    if isinstance(value, dict):
        return {k: shape(v, depth + 1) for k, v in value.items() if k not in ('robot_id', 'request_id', 'image', 'name')}
    if isinstance(value, list):
        return {'length': len(value), 'first': shape(value[0], depth + 1) if value else None}
    return type(value).__name__


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--module', choices=('face', 'pose', 'all'), default='all')
    args = parser.parse_args()
    stream = io.BytesIO()
    Image.new('RGB', (320, 240), (128, 128, 128)).save(stream, format='PNG')
    image = prepare_image(stream.getvalue())
    settings = CaresSettings.from_environment()
    transport = CaresTransport(settings)
    print(f'CARES target: {settings.host}:{settings.port}; synthetic blank image; no enrollment writes')
    modules = ['face', 'pose'] if args.module == 'all' else [args.module]
    failed = False
    for module in modules:
        try:
            command, params = ('FACE', {'operation': 'detect', 'format': 'jpeg'}) if module == 'face' else ('HPE', {'confidence': 0.5, 'return': 'keypoints'})
            result = transport.request(command, params, image.content)
            print(module, 'protocol OK', shape(result))
        except (CaresUnavailable, CaresProtocolError, CaresRejected) as exc:
            failed = True
            print(module, type(exc).__name__, str(exc))
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
