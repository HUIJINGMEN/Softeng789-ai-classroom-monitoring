"""No database is used by these migration-map checks."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('overlay', Path(__file__).with_name('prepare-local-legacy-webcam-migrations.py'))
overlay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(overlay)


class LocalLegacyMigrationTests(unittest.TestCase):
    def test_old_checksum_and_version_mapping(self):
        plan = overlay.migration_plan()
        self.assertEqual(len(plan), 13)
        self.assertEqual(overlay.flyway_checksum(plan['V7__live_camera_attendance.sql']), -368779965)
        self.assertEqual(plan['V8__voluntary_webcam_observations.sql'].name, 'V7__voluntary_webcam_observations.sql')
        self.assertEqual(plan['V9__webcam_pause_and_optional_review.sql'].name, 'V8__webcam_pause_and_optional_review.sql')
        self.assertEqual(plan['V10__entrance_kiosk_attendance.sql'].name, 'V9__entrance_kiosk_attendance.sql')
        self.assertEqual(plan['V11__kiosk_review_fixes.sql'].name, 'V10__kiosk_review_fixes.sql')
        self.assertEqual(plan['V12__student_registration_contacts.sql'].name, 'V11__student_registration_contacts.sql')
        self.assertEqual(plan['V13__student_number_reservations.sql'].name, 'V12__student_number_reservations.sql')

    def test_future_version_requires_explicit_review(self):
        with tempfile.TemporaryDirectory() as directory:
            canonical = Path(directory)
            for source in overlay.CANONICAL.glob('V*.sql'):
                (canonical / source.name).touch()
            (canonical / 'V13__future.sql').touch()
            with self.assertRaisesRegex(ValueError, 'versions changed'):
                overlay.migration_plan(canonical=canonical)

    def test_changed_historical_script_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            legacy = Path(directory) / 'legacy.sql'
            legacy.touch()
            with self.assertRaisesRegex(ValueError, 'checksum changed'):
                overlay.migration_plan(legacy=legacy)


if __name__ == '__main__':
    unittest.main()
