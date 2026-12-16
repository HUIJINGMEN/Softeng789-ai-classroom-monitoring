"""Check the selected adapter runtime without starting a listener or making model requests."""

import os
import sys
from importlib import import_module

from app.vision_ai.settings import fallback_provider, selected_pose_provider, selected_provider


def required_modules(face, pose, fallback, action, scene):
    required = ['uvicorn', 'fastapi', 'httpx']
    if face == 'openvino':
        required += ['cv2', 'openvino', 'mediapipe']
    if face == 'local' or fallback == 'local':
        required += ['cv2']
    if pose == 'rtmpose':
        required += ['cv2', 'onnxruntime', 'rtmlib']
    if face in ('cares', 'local', 'openvino') or pose != 'none' or scene == 'qwen3-vl':
        required += ['PIL']
    if action == 'mmaction2':
        required += ['mmaction', 'av']
    if scene == 'qwen3-vl':
        required += ['av']
    return tuple(dict.fromkeys(required))


def main():
    try:
        face, pose, fallback = selected_provider(), selected_pose_provider(), fallback_provider()
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    action = os.environ.get('CV_ACTION_PROVIDER', 'none')
    scene = os.environ.get('CV_SCENE_PROVIDER', 'none')
    if action not in ('none', 'mmaction2') or scene not in ('none', 'qwen3-vl'):
        print('Invalid clip analysis provider configuration.', file=sys.stderr)
        return 1

    print(f'Local runtime: face={face}, pose={pose}, actions={action}, scene={scene}')
    failed = False
    for module in required_modules(face, pose, fallback, action, scene):
        try:
            import_module(module)
        except (ImportError, OSError, RuntimeError, ValueError, AssertionError) as error:
            print(f'  {module}: import failed ({type(error).__name__})', file=sys.stderr)
            failed = True
        else:
            print(f'  {module}: OK')
    if failed:
        print('Check the selected providers and optional dependencies in ai-service/README.md.', file=sys.stderr)
    return int(failed)


if __name__ == '__main__':
    raise SystemExit(main())
