"""Check the local scene runner and pinned model without sending images."""
import argparse
import sys
import time

import httpx

from app.vision_ai.private_api.scene.ollama import MODEL, SceneResponseInvalid, SceneUnavailable, local_model_digest, runner_base_url


def check_model(timeout: float) -> None:
    with httpx.Client(base_url=runner_base_url(), timeout=timeout, trust_env=False, follow_redirects=False) as client:
        local_model_digest(client)


def wait_for_model(wait_seconds: int) -> bool:
    deadline = time.monotonic() + wait_seconds
    while True:
        remaining = deadline - time.monotonic()
        if wait_seconds and remaining <= 0:
            return False
        try:
            check_model(min(2, remaining) if wait_seconds else 2)
            return True
        except (httpx.HTTPError, SceneResponseInvalid, SceneUnavailable):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return False
            time.sleep(min(1, remaining))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wait', type=int, default=0, metavar='SECONDS', help='retry for up to 30 seconds')
    args = parser.parse_args(argv)
    if not 0 <= args.wait <= 30:
        parser.error('--wait must be between 0 and 30 seconds')
    if wait_for_model(args.wait):
        print(f'Visual Ollama: ready ({MODEL})')
        return 0
    print(f'Visual Ollama is not ready. Check its loopback port and the pinned {MODEL} model.', file=sys.stderr)
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
