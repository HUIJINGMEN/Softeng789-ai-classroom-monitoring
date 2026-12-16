"""Keep text, visual inference and old compatibility routes independently maintainable."""
import ast
import os
from importlib.util import resolve_name
from pathlib import Path
import subprocess
import sys
import unittest


APP = Path(__file__).resolve().parents[1] / 'app'
FEATURES = ('text_ai', 'vision_ai', 'legacy_api')
VISUAL_PROVIDERS = ('cares', 'legacy_local', 'private_api')


class ModuleBoundaryTests(unittest.TestCase):
    def test_feature_packages_do_not_import_each_other(self):
        for feature in FEATURES:
            forbidden = {f'app.{name}' for name in FEATURES if name != feature}
            for path in (APP / feature).rglob('*.py'):
                for node in ast.walk(ast.parse(path.read_text(encoding='utf-8'))):
                    if isinstance(node, ast.Import):
                        imports = [part.name for part in node.names]
                    elif isinstance(node, ast.ImportFrom) and node.level <= 1:
                        imports = [node.module or '']
                        if node.module == 'app':
                            imports.extend(f'app.{part.name}' for part in node.names)
                    else:
                        continue
                    with self.subTest(feature=feature, file=path.name, line=node.lineno):
                        self.assertFalse(any(module == prefix or module.startswith(prefix + '.')
                                             for module in imports for prefix in forbidden))

    def test_visual_provider_packages_do_not_import_other_providers(self):
        vision = APP / 'vision_ai'
        for provider in VISUAL_PROVIDERS:
            forbidden = {f'app.vision_ai.{name}' for name in VISUAL_PROVIDERS if name != provider}
            for path in (vision / provider).rglob('*.py'):
                package = '.'.join(('app', 'vision_ai', *path.relative_to(vision).parent.parts))
                for node in ast.walk(ast.parse(path.read_text(encoding='utf-8'))):
                    if isinstance(node, ast.Import):
                        imports = [alias.name for alias in node.names]
                    elif isinstance(node, ast.ImportFrom):
                        source = node.module or ''
                        if node.level:
                            source = resolve_name('.' * node.level + source, package)
                        imports = [source, *(f'{source}.{alias.name}' for alias in node.names)]
                    else:
                        continue
                    for module in imports:
                        self.assertFalse(
                            any(module == root or module.startswith(root + '.') for root in forbidden),
                            f'{path.relative_to(APP)}:{node.lineno} must not depend on {module}',
                        )

    def test_laboratory_only_selection_does_not_import_local_model_engine(self):
        result = subprocess.run([sys.executable, '-c', '''
import sys
from app.main import app
from app.vision_ai.provider_selection import create_face_provider, create_pose_provider
assert type(create_face_provider()).__name__ == 'CaresFaceProvider'
assert type(create_pose_provider()).__name__ == 'CaresPoseProvider'
assert 'app.vision_ai.legacy_local.face_engine' not in sys.modules
assert 'cv2' not in sys.modules
'''], cwd=APP.parent, env={**os.environ, 'CV_PROVIDER': 'cares', 'CV_FALLBACK_PROVIDER': 'none'},
                                capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_local_selection_only_loads_the_configured_face_engine(self):
        bootstrap = """
import sys
from unittest.mock import patch
from app.main import app
from app.vision_ai.provider_selection import create_face_provider, create_pose_provider, PoseUnavailable

provider, target, other = sys.argv[1:]
assert target.rsplit('.', 1)[0] not in sys.modules, 'HTTP startup loaded a model engine'
with patch(target) as engine:
    assert create_face_provider() is engine.return_value
assert other not in sys.modules
assert 'app.vision_ai.cares.face_provider' not in sys.modules
assert 'app.vision_ai.cares.failover' not in sys.modules
assert 'app.vision_ai.private_api.rtmpose' not in sys.modules, 'face selection loaded pose inference'
if provider == 'local':
    try:
        create_pose_provider()
    except PoseUnavailable:
        pass
    else:
        raise AssertionError('SFace unexpectedly supplied a pose provider')
"""
        legacy = 'app.vision_ai.legacy_local.face_engine'
        private = 'app.vision_ai.private_api.openvino_face'
        for provider, target, other in (
            ('local', legacy + '.LegacyLocalFaceEngine', private),
            ('openvino', private + '.OpenVinoFaceEngine', legacy),
        ):
            with self.subTest(provider=provider):
                result = subprocess.run(
                    [sys.executable, '-c', bootstrap, provider, target, other],
                    cwd=APP.parent,
                    env={**os.environ, 'CV_PROVIDER': provider, 'CV_FALLBACK_PROVIDER': 'none', 'CV_POSE_PROVIDER': ''},
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
