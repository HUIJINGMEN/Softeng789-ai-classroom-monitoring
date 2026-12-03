"""Translate laboratory FACE responses into ClassLens' provider-neutral review contract."""
import math
import re
import time
from uuid import uuid4

from app.vision_ai.cares.image_input import prepare_image
from app.vision_ai.cares.tcp_transport import CaresProtocolError

VERSION = 'cares-face-v1'
SUBJECT_PATTERN = re.compile(r'classlens_[0-9a-f]{32}')
POSES = ['front', 'slight_left', 'left', 'slight_right', 'right', 'chin_up', 'chin_down']


def reference(value):
    if (not isinstance(value, dict) or set(value) != {'provider', 'schemaVersion', 'subjectId'}
            or value.get('provider') != 'cares' or type(value.get('schemaVersion')) is not int or value.get('schemaVersion') != 1
            or not isinstance(value.get('subjectId'), str) or not SUBJECT_PATTERN.fullmatch(value['subjectId'])):
        raise ValueError('Invalid laboratory enrollment reference. Re-enrollment is required.')
    return value['subjectId']


class CaresFaceProvider:
    version = VERSION  # Adapter contract version, not a claim about the server's model weights.

    def __init__(self, transport):
        self.transport = transport

    def _call(self, operation, image, *, name=None, deadline=None):
        params = {'operation': operation, 'format': 'jpeg'}
        if name is not None:
            params['name'] = name
        return self.transport.request('FACE', params, image.content, deadline=deadline)

    @staticmethod
    def _detections(response):
        params = response.get('parameters')
        detections = params.get('detections') if isinstance(params, dict) else None
        if not isinstance(detections, list) or len(detections) > 30 or any(not isinstance(d, dict) for d in detections):
            raise CaresProtocolError('Invalid CARES face detections. Confirm the server response schema.')
        return detections

    def check_capture(self, content):
        try:
            image = prepare_image(content)
        except ValueError:
            return {'accepted': False, 'reasons': ['INVALID_IMAGE']}
        detections = self._detections(self._call('detect', image))
        if not detections:
            reasons = ['NO_FACE']
        elif len(detections) != 1:
            reasons = ['MULTIPLE_FACES']
        else:
            reasons = []
        return {'accepted': not reasons, 'reasons': reasons}

    def enroll(self, contents, poses):
        if poses != POSES or len(contents) != 7:
            raise ValueError('Seven ordered captures are required.')
        images = [prepare_image(content) for content in contents]
        deadline = time.monotonic() + self.transport.settings.operation_timeout
        # Complete non-mutating checks first, before creating any remote identity.
        for image in images:
            count = len(self._detections(self._call('detect', image, deadline=deadline)))
            if count != 1:
                raise ValueError('Each capture must contain exactly one face.')
        identity = 'classlens_' + uuid4().hex
        # Never retry these writes: a timeout can mean that the server saved a photo.
        for image in images:
            self._call('enroll', image, name=identity, deadline=deadline)
        return {'templates': {'provider': 'cares', 'schemaVersion': 1, 'subjectId': identity},
                'modelVersion': self.version, 'qualityPassed': True, 'padStatus': 'NOT_PERFORMED',
                'poseStatus': 'TEACHER_REVIEW_REQUIRED', 'identityStatus': 'TEACHER_REVIEW_REQUIRED'}

    def validate_subject(self, subject):
        if subject['modelVersion'] != self.version:
            raise ValueError('Provider changed. Complete laboratory face enrollment first.')
        reference(subject['templates'])

    def observe(self, content):
        image = prepare_image(content)
        detections = self._detections(self._call('detect', image))
        return {'count': len(detections), 'boxes': [self._box(d, image) for d in detections]}

    def recognize(self, content, subjects):
        image = prepare_image(content)
        allowed = {}
        for subject in subjects:
            self.validate_subject(subject)
            identity = reference(subject['templates'])
            if identity in allowed:
                raise ValueError('Duplicate laboratory identity.')
            allowed[identity] = subject['studentId']
        detections = self._detections(self._call('recognize', image))
        faces = []
        for i, detection in enumerate(detections):
            name = detection.get('name')
            student = allowed.get(name) if isinstance(name, str) else None
            score = detection.get('similarity')
            if score is not None and (isinstance(score, bool) or not isinstance(score, (int, float))
                                      or not math.isfinite(score) or not -1 <= score <= 1):
                raise CaresProtocolError('Invalid CARES similarity.')
            faces.append({'faceId': f'f{i + 1}', 'box': self._box(detection, image),
                          'decision': 'MATCH_CANDIDATE' if student else 'UNKNOWN', 'qualityReasons': [],
                          # A name-only response is not assigned a fabricated score.
                          'candidates': [{'studentId': student, 'similarity': score}] if student else []})
        counts = {}
        for face in faces:
            for candidate in face['candidates']:
                key = candidate['studentId']
                counts[key] = counts.get(key, 0) + 1
        for face in faces:
            if any(counts[c['studentId']] > 1 for c in face['candidates']):
                face['decision'] = 'UNCERTAIN'
                face['qualityReasons'] = ['DUPLICATE_IDENTITY']
        return {'faces': faces, 'modelVersion': self.version, 'thresholdVersion': 'cares-server-decision-v1'}

    def _box(self, detection, image):
        box = detection.get('box', detection.get('bbox'))
        if isinstance(box, dict) and set(box) == {'x', 'y', 'width', 'height'}:
            values = [box[k] for k in ('x', 'y', 'width', 'height')]
            mode = 'xywh'
        elif isinstance(box, list) and len(box) == 4:
            values = box
            mode = self.transport.settings.box_format
        else:
            raise CaresProtocolError('Unsupported CARES face box schema.')
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in values):
            raise CaresProtocolError('Invalid CARES face coordinates.')
        x, y, a, b = values
        width, height = (a - x, b - y) if mode == 'xyxy' else (a, b)
        if x < 0 or y < 0 or width <= 0 or height <= 0 or x + width > image.width + 1 or y + height > image.height + 1:
            raise CaresProtocolError('CARES face box lies outside the submitted image.')
        return dict(x=x / image.width, y=y / image.height,
                    width=min(width / image.width, 1), height=min(height / image.height, 1))
