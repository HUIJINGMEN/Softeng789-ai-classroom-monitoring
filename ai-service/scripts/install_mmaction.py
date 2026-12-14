"""Install and verify official TSM weights and labels; run from ai-service."""
from argparse import ArgumentParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from app.vision_ai.private_api.actions.assets import FILES, folder, read_asset, verified_bytes


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--from-directory', type=Path, help='Use tsm.pth and kinetics400.txt already downloaded.')
    args = parser.parse_args()
    destination = folder()
    destination.mkdir(parents=True, exist_ok=True)
    for name, (_, _, url) in FILES.items():
        target = destination / name
        if target.exists():
            read_asset(name)
            print(f'Already verified: {name}')
            continue
        source = (args.from_directory / name).open('rb') if args.from_directory else urlopen(url, timeout=45)
        with source:
            content = verified_bytes(name, source)
        with NamedTemporaryFile(dir=destination, delete=False) as temp:
            pending = Path(temp.name)
            try:
                temp.write(content)
                temp.close()
                pending.replace(target)
            finally:
                pending.unlink(missing_ok=True)
        print(f'Installed and verified: {name}')


if __name__ == '__main__':
    main()
