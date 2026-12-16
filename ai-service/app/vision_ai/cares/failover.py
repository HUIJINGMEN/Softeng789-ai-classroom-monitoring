"""CARES first, with the local model as a backup while the laboratory is unreachable.

Enrollment always creates local templates, so the backup can recognize everyone enrolled
under this mode. A CARES reference is added when the laboratory is reachable. Laboratory
writes are still never retried. Students enrolled while CARES was down have no CARES
reference; while CARES is up, the local model matches only those students and the two
results are merged face by face.
"""
import threading
import time

from app.vision_ai.cares.face_provider import VERSION as CARES_VERSION
from app.vision_ai.cares.tcp_transport import CaresBusy, CaresProtocolError, CaresRejected, CaresUnavailable

# A profile holding both parts is versioned "cares-face-v1+<local model version>".
COMBINED_PREFIX = CARES_VERSION + '+'


class CaresHealth:
    """After a laboratory failure, skip CARES for a cooldown, then let the next real request try again."""

    def __init__(self, cooldown_seconds=30.0, clock=time.monotonic):
        self._cooldown = cooldown_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._failed_at = None

    def available(self):
        with self._lock:
            return self._failed_at is None or self._clock() - self._failed_at >= self._cooldown

    def failed(self):
        with self._lock:
            self._failed_at = self._clock()

    def succeeded(self):
        with self._lock:
            self._failed_at = None


def call_laboratory(health, call, *, ignored=()):
    """Run one CARES call. Return None when this request should use the local backup instead."""
    if not health.available():
        return None
    try:
        result = call()
    except CaresBusy:
        return None  # Reachable but saturated: use the backup without marking CARES as down.
    except (CaresUnavailable, CaresProtocolError):
        health.failed()
        return None
    except (CaresRejected, *ignored):
        return None  # The laboratory answered; this request alone is unusable there.
    health.succeeded()
    return result


def split_subject(subject):
    """Return (CARES subject or None, local subject or None) for one enrolled student."""
    version = subject['modelVersion']
    if not isinstance(version, str):
        raise ValueError('Invalid model version.')
    if version == CARES_VERSION:
        return subject, None
    if version.startswith(COMBINED_PREFIX):
        templates = subject['templates']
        if not isinstance(templates, dict) or set(templates) != {'cares', 'local'}:
            raise ValueError('Invalid combined enrollment.')
        student = subject['studentId']
        return ({'studentId': student, 'modelVersion': CARES_VERSION, 'templates': templates['cares']},
                {'studentId': student, 'modelVersion': version[len(COMBINED_PREFIX):], 'templates': templates['local']})
    if version.startswith('cares-'):
        raise ValueError('Unsupported laboratory version. Re-enrollment is required.')
    return None, subject


class FailoverFaceProvider:
    def __init__(self, cares, local, health):
        self.cares = cares
        self.local = local
        self.health = health

    def check_capture(self, content):
        # The local quality check guarantees every accepted photo can also produce a backup template.
        return self.local.check_capture(content)

    def enroll(self, contents, poses):
        backup = self.local.enroll(contents, poses)
        # A CARES face-count disagreement (ValueError) leaves this student on the backup only.
        laboratory = call_laboratory(self.health, lambda: self.cares.enroll(contents, poses), ignored=(ValueError,))
        if laboratory is None:
            return {**backup, 'provider': 'local', 'fallback': True}
        return {**backup, 'templates': {'cares': laboratory['templates'], 'local': backup['templates']},
                'modelVersion': COMBINED_PREFIX + backup['modelVersion'], 'provider': 'cares', 'fallback': False}

    def validate_subject(self, subject):
        cares_part, local_part = split_subject(subject)
        if cares_part:
            self.cares.validate_subject(cares_part)
        if local_part:
            self.local.validate_subject(local_part)

    def recognize(self, content, subjects):
        parts = [split_subject(subject) for subject in subjects]
        laboratory_subjects = [cares_part for cares_part, _ in parts if cares_part]
        backup_only = [local_part for cares_part, local_part in parts if local_part and not cares_part]
        if laboratory_subjects:
            laboratory = call_laboratory(self.health, lambda: self.cares.recognize(content, laboratory_subjects))
            if laboratory is not None:
                if not backup_only:
                    return {**laboratory, 'provider': 'cares', 'fallback': False}
                return merge_results(laboratory, self.local.recognize(content, backup_only))
        # CARES is unavailable (or nobody has a reference): every student with backup templates.
        backup_subjects = [local_part for _, local_part in parts if local_part]
        if not backup_subjects:
            raise CaresUnavailable('The laboratory service is unavailable and these students have no backup templates.')
        return {**self.local.recognize(content, backup_subjects), 'provider': 'local', 'fallback': True}

    def observe(self, content):
        result = call_laboratory(self.health, lambda: self.cares.observe(content))
        if result is not None:
            return {**result, 'provider': 'cares'}
        return {**self.local.observe(content), 'provider': 'local'}


def _center_inside(inner, outer):
    x, y = inner['x'] + inner['width'] / 2, inner['y'] + inner['height'] / 2
    return outer['x'] <= x <= outer['x'] + outer['width'] and outer['y'] <= y <= outer['y'] + outer['height']


def _overlap(a, b):
    """Intersection over union of two boxes given as image fractions."""
    width = min(a['x'] + a['width'], b['x'] + b['width']) - max(a['x'], b['x'])
    height = min(a['y'] + a['height'], b['y'] + b['height']) - max(a['y'], b['y'])
    shared = max(0., width) * max(0., height)
    union = a['width'] * a['height'] + b['width'] * b['height'] - shared
    return shared / union if union > 0 else 0.


def _same_face(a, b):
    # The two detectors frame a face differently (CARES boxes can include more of the head),
    # so a modest overlap or a centre inside the other box counts as the same face.
    return _overlap(a, b) >= 0.2 or _center_inside(a, b) or _center_inside(b, a)


def _merge_face(laboratory, backup):
    if backup is None:
        return dict(laboratory)
    if laboratory is None:
        return dict(backup)
    if laboratory['candidates'] and backup['candidates']:
        # The models matched disjoint rosters, so they named different students: the teacher decides.
        return {**laboratory, 'decision': 'UNCERTAIN', 'qualityReasons': ['MODEL_DISAGREEMENT'],
                'candidates': (laboratory['candidates'] + backup['candidates'])[:3]}
    if backup['candidates']:
        return {**backup, 'box': laboratory['box']}
    return dict(laboratory)


def merge_results(laboratory, backup):
    """One review list from a CARES result and a local result for the backup-only students."""
    pairs = sorted(((_overlap(a['box'], b['box']), i, j)
                    for i, a in enumerate(laboratory['faces']) for j, b in enumerate(backup['faces'])
                    if _same_face(a['box'], b['box'])), reverse=True)
    matched, used_lab, used_backup = [], set(), set()
    for _, i, j in pairs:
        if i not in used_lab and j not in used_backup:
            used_lab.add(i); used_backup.add(j)
            matched.append(_merge_face(laboratory['faces'][i], backup['faces'][j]))
    matched += [_merge_face(face, None) for i, face in enumerate(laboratory['faces']) if i not in used_lab]
    matched += [_merge_face(None, face) for j, face in enumerate(backup['faces']) if j not in used_backup]
    if len(matched) > 30:
        raise ValueError('More than 30 faces. Photograph smaller groups.')
    matched.sort(key=lambda face: (face['box']['x'], face['box']['y']))
    faces = [{**face, 'faceId': f'f{number}'} for number, face in enumerate(matched, start=1)]
    return {'faces': faces, 'modelVersion': COMBINED_PREFIX + backup['modelVersion'],
            'thresholdVersion': laboratory['thresholdVersion'] + '+' + backup['thresholdVersion'],
            'provider': 'cares+local', 'fallback': True}
