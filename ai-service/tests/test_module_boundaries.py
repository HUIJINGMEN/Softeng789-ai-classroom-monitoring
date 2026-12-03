"""Keep text, visual inference and old compatibility routes independently maintainable."""
import ast
import os
from pathlib import Path
import subprocess
import sys
import unittest


APP = Path(__file__).resolve().parents[1] / 'app'
FEATURES = ('text_ai', 'vision_ai', 'legacy_api')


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
