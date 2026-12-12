-- Independent face-data permission; never backfill from signup or camera permissions.
CREATE TABLE guardian_face_consents (
    id uuid PRIMARY KEY,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    guardian_revision uuid,
    notice_version varchar(80) NOT NULL,
    granted_at timestamptz,
    grant_method varchar(40),
    withdrawn_at timestamptz,
    withdrawal_method varchar(40),
    withdrawn_by uuid,
    version bigint NOT NULL DEFAULT 0,
    CHECK ((granted_at IS NOT NULL AND grant_method IS NOT NULL)
        OR (withdrawn_at IS NOT NULL AND withdrawal_method IS NOT NULL)),
    CHECK (withdrawn_at IS NULL OR withdrawal_method IS NOT NULL)
);
CREATE INDEX idx_guardian_face_current ON guardian_face_consents(student_id, guardian_revision)
    WHERE granted_at IS NOT NULL AND withdrawn_at IS NULL;
ALTER TABLE account_links DROP CONSTRAINT account_links_purpose_check;
ALTER TABLE account_links ADD CONSTRAINT account_links_purpose_check CHECK (purpose IN (
    'STUDENT_REGISTRATION','STAFF_ACTIVATION','PASSWORD_RESET','STUDENT_EMAIL','GUARDIAN_VERIFICATION',
    'GUARDIAN_FACE_CONSENT','GUARDIAN_FACE_WITHDRAWAL'));
-- Application-managed history, not an immutable ledger. Original grants are kept by the
-- application; direct SQL can change them and deleting a student cascades to their history.
CREATE TABLE student_signup_gate (id integer PRIMARY KEY CHECK (id = 1));
INSERT INTO student_signup_gate(id) VALUES (1);
CREATE INDEX idx_students_signup_dob ON students(date_of_birth) WHERE approval_status <> 'REJECTED';
