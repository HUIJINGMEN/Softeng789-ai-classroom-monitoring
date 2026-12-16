import os
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from app.vision_ai import frame_analysis, provider_selection
from app.vision_ai.cares.face_provider import VERSION as CARES_VERSION
from app.vision_ai.cares.tcp_transport import CaresBusy, CaresProtocolError, CaresRejected, CaresUnavailable
from app.vision_ai.cares.failover import COMBINED_PREFIX, CaresHealth, FailoverFaceProvider, merge_results, split_subject
from app.vision_ai.settings import fallback_provider

LOCAL_VERSION = 'opencv-test-v1'
REFERENCE = {'provider': 'cares', 'schemaVersion': 1, 'subjectId': 'classlens_' + 'a' * 32}
TEMPLATES = [[1.0] + [0.0] * 127] * 7


class Clock:
    def __init__(self): self.now = 100.0
    def __call__(self): return self.now


def local_result():
    return {'templates': TEMPLATES, 'modelVersion': LOCAL_VERSION, 'qualityPassed': True,
            'padStatus': 'NOT_PERFORMED', 'poseStatus': 'TEACHER_REVIEW_REQUIRED'}


def face(x, candidates=(), decision=None, width=.2):
    return {'faceId': 'x', 'box': {'x': x, 'y': .1, 'width': width, 'height': width},
            'decision': decision or ('MATCH_CANDIDATE' if candidates else 'UNKNOWN'), 'qualityReasons': [],
            'candidates': [{'studentId': student, 'similarity': score} for student, score in candidates]}


def result(version, *faces):
    return {'faces': list(faces), 'modelVersion': version, 'thresholdVersion': version + '-threshold'}


def combined_subject():
    return {'studentId': str(uuid4()), 'modelVersion': COMBINED_PREFIX + LOCAL_VERSION,
            'templates': {'cares': REFERENCE, 'local': TEMPLATES}}


class HealthTests(unittest.TestCase):
    def test_failure_skips_laboratory_until_cooldown_then_success_closes(self):
        clock = Clock()
        health = CaresHealth(cooldown_seconds=30, clock=clock)
        self.assertTrue(health.available())
        health.failed()
        self.assertFalse(health.available())
        clock.now += 29.9
        self.assertFalse(health.available())
        clock.now += 0.2
        self.assertTrue(health.available())
        health.succeeded()
        self.assertTrue(health.available())


class FailoverProviderTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.health = CaresHealth(clock=self.clock)
        self.cares = Mock()
        self.local = Mock()
        self.local.enroll.return_value = local_result()
        self.cares.enroll.return_value = {'templates': REFERENCE, 'modelVersion': CARES_VERSION, 'qualityPassed': True}
        self.provider = FailoverFaceProvider(self.cares, self.local, self.health)

    def test_capture_check_always_uses_local_quality_rules(self):
        self.local.check_capture.return_value = {'accepted': False, 'reasons': ['BLUR']}
        self.assertEqual(self.provider.check_capture(b'image')['reasons'], ['BLUR'])
        self.cares.check_capture.assert_not_called()

    def test_enrollment_stores_both_parts_when_laboratory_is_reachable(self):
        result = self.provider.enroll([b'x'] * 7, ['front'] * 7)
        self.assertEqual(result['modelVersion'], COMBINED_PREFIX + LOCAL_VERSION)
        self.assertEqual(result['templates'], {'cares': REFERENCE, 'local': TEMPLATES})
        self.assertFalse(result['fallback'])
        # Local quality checks run before anything is written to the laboratory.
        self.local.enroll.assert_called_once()
        self.cares.enroll.assert_called_once()

    def test_enrollment_rejected_by_local_quality_never_reaches_laboratory(self):
        self.local.enroll.side_effect = ValueError('Capture 3: BLUR')
        with self.assertRaises(ValueError):
            self.provider.enroll([b'x'] * 7, ['front'] * 7)
        self.cares.enroll.assert_not_called()

    def test_enrollment_keeps_backup_only_when_laboratory_fails_and_never_retries(self):
        for error, trips in ((CaresUnavailable('down'), True), (CaresProtocolError('bad'), True),
                             (CaresBusy('busy'), False), (CaresRejected('err'), False), (ValueError('2 faces'), False)):
            with self.subTest(error=type(error).__name__):
                self.health.succeeded(); self.cares.enroll.reset_mock()
                self.cares.enroll.side_effect = error
                result = self.provider.enroll([b'x'] * 7, ['front'] * 7)
                self.assertEqual(result['modelVersion'], LOCAL_VERSION)
                self.assertEqual(result['templates'], TEMPLATES)
                self.assertTrue(result['fallback'])
                self.cares.enroll.assert_called_once()
                self.assertEqual(self.health.available(), not trips)

    def test_recognition_uses_laboratory_when_every_student_has_a_reference(self):
        subjects = [combined_subject(), {'studentId': str(uuid4()), 'modelVersion': CARES_VERSION, 'templates': REFERENCE}]
        self.cares.recognize.return_value = {'faces': [], 'modelVersion': CARES_VERSION, 'thresholdVersion': 't'}
        result = self.provider.recognize(b'image', subjects)
        self.assertEqual((result['provider'], result['fallback']), ('cares', False))
        sent = self.cares.recognize.call_args.args[1]
        self.assertTrue(all(subject['modelVersion'] == CARES_VERSION for subject in sent))
        self.local.recognize.assert_not_called()

    def test_recognition_falls_back_within_the_same_request(self):
        subjects = [combined_subject()]
        self.cares.recognize.side_effect = CaresUnavailable('down')
        self.local.recognize.return_value = {'faces': [], 'modelVersion': LOCAL_VERSION, 'thresholdVersion': 't'}
        result = self.provider.recognize(b'image', subjects)
        self.assertEqual((result['provider'], result['fallback'], result['modelVersion']), ('local', True, LOCAL_VERSION))
        sent = self.local.recognize.call_args.args[1]
        self.assertEqual(sent[0]['templates'], TEMPLATES)
        self.assertEqual(sent[0]['modelVersion'], LOCAL_VERSION)
        # The next request skips the unreachable laboratory instead of waiting for another timeout.
        self.cares.recognize.reset_mock()
        self.provider.recognize(b'image', subjects)
        self.cares.recognize.assert_not_called()
        self.clock.now += 31
        self.cares.recognize.side_effect = None
        self.cares.recognize.return_value = {'faces': [], 'modelVersion': CARES_VERSION, 'thresholdVersion': 't'}
        self.assertEqual(self.provider.recognize(b'image', subjects)['provider'], 'cares')

    def test_mixed_roster_asks_each_model_only_about_its_own_students_and_merges(self):
        laboratory, backup_only = combined_subject(), {'studentId': str(uuid4()), 'modelVersion': LOCAL_VERSION, 'templates': TEMPLATES}
        self.cares.recognize.return_value = result(CARES_VERSION, face(.1, [(laboratory['studentId'], None)]))
        self.local.recognize.return_value = result(LOCAL_VERSION, face(.6, [(backup_only['studentId'], .8)]))
        merged = self.provider.recognize(b'image', [laboratory, backup_only])
        self.assertEqual([s['studentId'] for s in self.cares.recognize.call_args.args[1]], [laboratory['studentId']])
        self.assertEqual([s['studentId'] for s in self.local.recognize.call_args.args[1]], [backup_only['studentId']])
        self.assertEqual((merged['provider'], merged['modelVersion']), ('cares+local', COMBINED_PREFIX + LOCAL_VERSION))
        self.assertEqual([f['candidates'][0]['studentId'] for f in merged['faces']], [laboratory['studentId'], backup_only['studentId']])

    def test_mixed_roster_during_an_outage_uses_the_local_model_for_everyone_with_a_backup(self):
        subjects = [combined_subject(), {'studentId': str(uuid4()), 'modelVersion': LOCAL_VERSION, 'templates': TEMPLATES}]
        self.health.failed()
        self.local.recognize.return_value = result(LOCAL_VERSION)
        self.assertEqual(self.provider.recognize(b'image', subjects)['provider'], 'local')
        self.cares.recognize.assert_not_called()
        self.assertEqual(len(self.local.recognize.call_args.args[1]), 2)

    def test_backup_only_roster_never_calls_the_laboratory(self):
        subjects = [{'studentId': str(uuid4()), 'modelVersion': LOCAL_VERSION, 'templates': TEMPLATES}]
        self.local.recognize.return_value = result(LOCAL_VERSION)
        self.assertEqual(self.provider.recognize(b'image', subjects)['provider'], 'local')
        self.cares.recognize.assert_not_called()

    def test_laboratory_only_students_are_unavailable_during_an_outage(self):
        subjects = [{'studentId': str(uuid4()), 'modelVersion': CARES_VERSION, 'templates': REFERENCE}]
        self.health.failed()
        with self.assertRaises(CaresUnavailable):
            self.provider.recognize(b'image', subjects)
        self.local.recognize.assert_not_called()

    def test_subject_validation_checks_each_part_and_rejects_unknown_laboratory_versions(self):
        self.provider.validate_subject(combined_subject())
        self.cares.validate_subject.assert_called_once()
        self.local.validate_subject.assert_called_once()
        for subject in ({'studentId': 'x', 'modelVersion': 'cares-face-v2', 'templates': REFERENCE},
                        {'studentId': 'x', 'modelVersion': COMBINED_PREFIX + LOCAL_VERSION, 'templates': {'cares': REFERENCE}},
                        {'studentId': 'x', 'modelVersion': None, 'templates': TEMPLATES}):
            with self.subTest(subject=subject['modelVersion']), self.assertRaises(ValueError):
                split_subject(subject)

    def test_observe_labels_the_provider_used(self):
        self.cares.observe.return_value = {'count': 0, 'boxes': []}
        self.assertEqual(self.provider.observe(b'image')['provider'], 'cares')
        self.cares.observe.side_effect = CaresUnavailable('down')
        self.local.observe.return_value = {'count': 1, 'boxes': [{'x': 0, 'y': 0, 'width': .5, 'height': .5}]}
        self.assertEqual(self.provider.observe(b'image'), {**self.local.observe.return_value, 'provider': 'local'})


class MergeTests(unittest.TestCase):
    def test_one_face_framed_differently_by_each_model_stays_one_face(self):
        # Kiosk captures show one person; two entries would be reported as multiple faces.
        laboratory = result(CARES_VERSION, face(.30, width=.40))
        backup = result(LOCAL_VERSION, face(.38, [('backup-student', .7)], width=.22))
        merged = merge_results(laboratory, backup)
        self.assertEqual(len(merged['faces']), 1)
        self.assertEqual(merged['faces'][0]['candidates'], [{'studentId': 'backup-student', 'similarity': .7}])
        self.assertEqual(merged['faces'][0]['box'], laboratory['faces'][0]['box'])
        self.assertEqual(merged['faces'][0]['faceId'], 'f1')

    def test_disagreeing_models_leave_the_face_to_the_teacher(self):
        merged = merge_results(result(CARES_VERSION, face(.1, [('lab-student', None)])),
                               result(LOCAL_VERSION, face(.1, [('backup-student', .6), ('other', .55)])))
        only = merged['faces'][0]
        self.assertEqual((only['decision'], only['qualityReasons']), ('UNCERTAIN', ['MODEL_DISAGREEMENT']))
        self.assertEqual([c['studentId'] for c in only['candidates']], ['lab-student', 'backup-student', 'other'])

    def test_faces_found_by_one_model_are_kept_and_numbered_left_to_right(self):
        merged = merge_results(result(CARES_VERSION, face(.7, [('lab-student', None)])),
                               result(LOCAL_VERSION, face(.1, decision='LOW_QUALITY')))
        self.assertEqual([(f['faceId'], f['decision']) for f in merged['faces']], [('f1', 'LOW_QUALITY'), ('f2', 'MATCH_CANDIDATE')])
        self.assertEqual(merged['thresholdVersion'], CARES_VERSION + '-threshold+' + LOCAL_VERSION + '-threshold')

    def test_a_laboratory_match_is_kept_when_the_backup_sees_the_face_but_matches_nobody(self):
        merged = merge_results(result(CARES_VERSION, face(.1, [('lab-student', None)])), result(LOCAL_VERSION, face(.1)))
        self.assertEqual((merged['faces'][0]['decision'], merged['faces'][0]['candidates'][0]['studentId']),
                         ('MATCH_CANDIDATE', 'lab-student'))


class SelectionTests(unittest.TestCase):
    def test_backup_is_on_by_default_with_cares_and_can_be_turned_off(self):
        for value, expected in (('', 'local'), ('local', 'local'), ('none', None)):
            with self.subTest(value=value), patch.dict(os.environ, {'CV_PROVIDER': 'cares', 'CV_FALLBACK_PROVIDER': value}):
                self.assertEqual(fallback_provider(), expected)
        with patch.dict(os.environ, {'CV_PROVIDER': 'cares'}):
            os.environ.pop('CV_FALLBACK_PROVIDER', None)
            self.assertEqual(fallback_provider(), 'local')
        with patch.dict(os.environ, {'CV_PROVIDER': 'local', 'CV_FALLBACK_PROVIDER': ''}):
            self.assertIsNone(fallback_provider())
        for env in ({'CV_PROVIDER': 'local', 'CV_FALLBACK_PROVIDER': 'local'},
                    {'CV_PROVIDER': 'cares', 'CV_FALLBACK_PROVIDER': 'cares'}):
            with self.subTest(env=env), patch.dict(os.environ, env), self.assertRaises(ValueError):
                fallback_provider()

    def test_default_cares_selection_uses_the_failover_provider(self):
        with patch.dict(os.environ, {'CV_PROVIDER': 'cares'}), \
                patch.object(provider_selection, 'failover_face_provider') as failover:
            os.environ.pop('CV_FALLBACK_PROVIDER', None)
            self.assertIs(provider_selection.create_face_provider(), failover.return_value)

    def test_camera_frame_keeps_face_boxes_and_drops_pose_during_an_outage(self):
        face = Mock()
        with patch.dict(os.environ, {'CV_PROVIDER': 'cares', 'CV_FALLBACK_PROVIDER': 'local'}), \
                patch.object(provider_selection, 'failover_face_provider', return_value=face), \
                patch.object(provider_selection, 'create_pose_provider') as pose, \
                patch.object(provider_selection, 'cares_health', side_effect=CaresHealth):
            face.observe.return_value = {'count': 0, 'boxes': [], 'provider': 'local'}
            self.assertEqual(frame_analysis.analyze_camera_frame(b'image'), {'count': 0, 'boxes': [], 'provider': 'local', 'pose': None})
            pose.assert_not_called()
            face.observe.return_value = {'count': 0, 'boxes': [], 'provider': 'cares'}
            pose.return_value.estimate.side_effect = CaresUnavailable('down')
            self.assertIsNone(frame_analysis.analyze_camera_frame(b'image')['pose'])
            pose.return_value.estimate.side_effect = None
            pose.return_value.estimate.return_value = {'provider': 'cares', 'keypoints': []}
            self.assertEqual(frame_analysis.analyze_camera_frame(b'image')['pose']['provider'], 'cares')


if __name__ == '__main__':
    unittest.main()
