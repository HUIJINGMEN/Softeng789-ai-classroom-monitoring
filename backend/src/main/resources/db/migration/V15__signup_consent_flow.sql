-- Current evidence, not an immutable ledger. Guardian attestation is revision-bound.
-- Additive signup evidence. Existing students, approvals and face consents are untouched.
CREATE TABLE signup_consents (
    student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    version bigint NOT NULL DEFAULT 0,
    terms_version varchar(80),
    privacy_version varchar(80),
    accepted_at timestamptz,
    face_consented_at timestamptz,
    face_notice_version varchar(80),
    face_withdrawn_at timestamptz,
    guardian_revision uuid,
    guardian_attested_at timestamptz,
    guardian_terms_version varchar(80),
    guardian_privacy_version varchar(80),
    guardian_accepted_at timestamptz,
    CONSTRAINT signup_acceptance_check CHECK (
        (terms_version IS NULL AND privacy_version IS NULL AND accepted_at IS NULL)
        OR (terms_version IS NOT NULL AND privacy_version IS NOT NULL AND accepted_at IS NOT NULL)
    ),
    CONSTRAINT signup_face_evidence_check CHECK (
        (face_consented_at IS NULL AND face_notice_version IS NULL AND face_withdrawn_at IS NULL)
        OR (face_consented_at IS NOT NULL AND face_notice_version IS NOT NULL)
    ),
    CONSTRAINT signup_guardian_evidence_check CHECK (
        (guardian_revision IS NULL AND guardian_attested_at IS NULL AND guardian_terms_version IS NULL
         AND guardian_privacy_version IS NULL AND guardian_accepted_at IS NULL)
        OR (guardian_revision IS NOT NULL AND guardian_attested_at IS NOT NULL AND guardian_terms_version IS NOT NULL
         AND guardian_privacy_version IS NOT NULL AND guardian_accepted_at IS NOT NULL)
    )
);

-- Preserve V5 registrations while allowing a minor to defer capture until permission.
ALTER TABLE cv_registration_faces DROP CONSTRAINT cv_registration_faces_attendance_mode_check;
ALTER TABLE cv_registration_faces ADD CONSTRAINT cv_registration_faces_attendance_mode_check
    CHECK (attendance_mode IN ('MANUAL','FACE','FACE_LATER'));
