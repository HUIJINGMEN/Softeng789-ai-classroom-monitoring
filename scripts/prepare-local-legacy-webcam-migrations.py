#!/usr/bin/env python3
"""Build an opt-in migration overlay for the historical local live-camera database.

No database connection, repair, cleanup or canonical SQL edits are performed.
Standard installations must continue to use the classpath migrations unchanged.
"""
from pathlib import Path
import shutil
import tempfile
import zlib

ROOT = Path(__file__).resolve().parent.parent
CANONICAL = ROOT / 'backend/src/main/resources/db/migration'
LEGACY = ROOT / 'scripts/fixtures/legacy-V7__live_camera_attendance.sql'


def flyway_checksum(path):
    checksum = 0
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        checksum = zlib.crc32(line.encode('utf-8'), checksum)
    return checksum if checksum < 2**31 else checksum - 2**32


def migration_plan(canonical=CANONICAL, legacy=LEGACY):
    if flyway_checksum(legacy) != -368779965:
        raise ValueError('Historical V7 checksum changed; refusing the local overlay.')
    files = {path.name: path for path in canonical.glob('V*.sql')}
    expected = {f'V{version}' for version in range(1, 16)}
    if {name.split('__', 1)[0] for name in files} != expected or len(files) != 15:
        raise ValueError('Canonical migration versions changed; review the local overlay mapping before restarting.')
    plan = {name: path for name, path in files.items() if int(name[1:].split('__', 1)[0]) <= 6}
    plan['V7__live_camera_attendance.sql'] = legacy
    plan['V8__voluntary_webcam_observations.sql'] = files['V7__voluntary_webcam_observations.sql']
    plan['V9__webcam_pause_and_optional_review.sql'] = files['V8__webcam_pause_and_optional_review.sql']
    plan['V10__entrance_kiosk_attendance.sql'] = files['V9__entrance_kiosk_attendance.sql']
    plan['V11__kiosk_review_fixes.sql'] = files['V10__kiosk_review_fixes.sql']
    plan['V12__student_registration_contacts.sql'] = files['V11__student_registration_contacts.sql']
    plan['V13__student_number_reservations.sql'] = files['V12__student_number_reservations.sql']
    plan['V14__student_signup_guardians.sql'] = files['V13__student_signup_guardians.sql']
    plan['V15__identity_and_guardian_face_consent.sql'] = files['V14__identity_and_guardian_face_consent.sql']
    plan['V16__signup_consent_flow.sql'] = files['V15__signup_consent_flow.sql']
    return plan


def prepare():
    plan = migration_plan()
    output = Path(tempfile.mkdtemp(prefix='classlens-local-flyway-'))
    for name, source in plan.items():
        shutil.copyfile(source, output / name)
    return output


if __name__ == '__main__':
    print(prepare())
