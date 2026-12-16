"""Compare both private visual APIs on a public or synthetic MP4."""
from argparse import ArgumentParser
import json
import os
from pathlib import Path
from time import perf_counter

import httpx

from app.vision_ai.http_boundary import CLIP_BODY_LIMIT
from scripts.visual_benchmark.fixtures import red_blue_clip
from scripts.visual_benchmark.gemini import BenchmarkError, KEY_ENV, describe_red_blue_case


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('video', nargs='?', type=Path, help='A public or synthetic H.264 MP4 clip (local only).')
    parser.add_argument('--synthetic', action='store_true', help='Generate the built-in red/blue clip in memory.')
    parser.add_argument('--gemini', action='store_true',
                        help='Send one image from the built-in fixture to Gemini; never accepted with a file.')
    parser.add_argument('--port', type=int, default=8000, help='Local visual adapter port.')
    parser.add_argument('--key-file', type=Path,
                        default=Path(__file__).resolve().parents[2] / 'data/local-cv/service.key')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error('Invalid local port.')
    if bool(args.video) == args.synthetic:
        parser.error('Choose a local video path or --synthetic.')
    api_key = ''
    if args.gemini:
        if not args.synthetic:
            parser.error('--gemini only accepts the built-in --synthetic case, never a video file.')
        api_key = os.environ.get(KEY_ENV, '').strip()
        if not api_key:
            parser.error(f'Set {KEY_ENV} in this terminal to opt into the one-request Gemini test.')
    try:
        if args.synthetic:
            clip = red_blue_clip()
        else:
            with args.video.open('rb') as source:
                clip = source.read(CLIP_BODY_LIMIT + 1)
        key = args.key_file.read_text().strip()
    except ImportError:
        raise SystemExit('Install the optional video runtime before generating the synthetic fixture.') from None
    except OSError as exc:
        raise SystemExit(f'Cannot read the clip or service key: {exc.strerror}') from None
    if not 0 < len(clip) <= CLIP_BODY_LIMIT or len(key) < 32:
        parser.error('Provide a non-empty MP4 under 8 MB and a configured local service key.')
    headers = {'Content-Type': 'video/mp4', 'X-CV-Service-Key': key}
    failures = 0
    try:
        with httpx.Client(base_url=f'http://127.0.0.1:{args.port}', headers=headers, timeout=90,
                          follow_redirects=False, trust_env=False) as client:
            for path in ('/v2/actions/classify', '/v2/scene/describe'):
                start = perf_counter()
                response = client.post(path, content=clip)
                print(f'{path}: HTTP {response.status_code} ({perf_counter() - start:.2f}s)', flush=True)
                print(json.dumps(response.json(), ensure_ascii=False, indent=2), flush=True)
                failures += not response.is_success
    except (httpx.HTTPError, ValueError):
        raise SystemExit('The local adapter was unreachable or returned invalid JSON.') from None
    if args.gemini and not failures:
        try:
            start = perf_counter()
            result = describe_red_blue_case(api_key)
            print(f'Gemini: ({perf_counter() - start:.2f}s)', flush=True)
            print(json.dumps(result, ensure_ascii=False, indent=2), flush=True)
        except BenchmarkError as exc:
            raise SystemExit(str(exc)) from None
    return int(bool(failures))


if __name__ == '__main__':
    raise SystemExit(main())
