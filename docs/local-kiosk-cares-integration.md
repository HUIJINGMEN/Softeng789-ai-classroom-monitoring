# Local kiosk and CARES integration

This checkout integrates main `9deda8d` (registration guidance and entrance kiosk)
with the existing ClassLens local work. The runtime visual provider remains `cares`;
text AI configuration is independent. No implicit fallback to the retained local models is allowed.

## Provider boundaries

- Kiosk eligibility, capture snapshots and confirmation rechecks require a profile
  for the selected provider and its consent notice. Legacy templates stay stored
  but are not used for laboratory recognition. CARES profiles store an encrypted
  opaque reference; the application does not invent a numeric similarity score.
- In CARES mode the kiosk opens a camera preview only. The student presses **Check
  in now**, the laboratory service suggests candidates, and confirming a name
  records attendance directly, as intended for the classroom entrance device.
  No continuous presence images are sent to the laboratory.
- The retained browser-local two-second presence trigger and registration
  pose-worker guidance run only in explicitly selected local mode. CARES
  registration keeps the pose prompts and manual shutter with laboratory checks.
  It does not claim pose accuracy or liveness verification.
- Errors remain visible; they never select a different provider. Real multi-person
  recognition and camera usability still need a consented end-to-end trial.

## Historical local database

Canonical Flyway migrations are unchanged. The opt-in local overlay preserves
the historical V7 live-camera migration and installed local V8/V9. It appends
canonical kiosk V9/V10 as local V10/V11 and registration contacts V11 as local V12.
Checksums remain validated; no repair,
baseline, clean or database reset is used. The mapping refuses unknown versions.

`CLASSLENS_LEGACY_WEBCAM_BACKUP=/absolute/path/database.dump python3 scripts/test-postgres-schema.py`
restores a private backup into a disposable PostgreSQL container and verifies
the upgrade, unchanged row fingerprints, repeatability, and Hibernate mappings.
The existing development database is not targeted by that test.
