-- Existing student levels and course assignments remain unchanged.
ALTER TABLE students DROP CONSTRAINT students_level_check;
ALTER TABLE students ADD CONSTRAINT students_level_check
    CHECK (level IN ('UNSET', 'LEVEL_1', 'LEVEL_2', 'LEVEL_3', 'LEVEL_4'));
ALTER TABLE students ALTER COLUMN level SET DEFAULT 'UNSET';
ALTER TABLE students ADD COLUMN registration_contact_policy_version varchar(64);
ALTER TABLE students ADD COLUMN registration_contact_policy_accepted_at timestamptz;

CREATE TABLE student_parent_contacts (
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    contact_order integer NOT NULL,
    phone varchar(32) NOT NULL,
    email varchar(254) NOT NULL,
    PRIMARY KEY (student_id, contact_order)
);
