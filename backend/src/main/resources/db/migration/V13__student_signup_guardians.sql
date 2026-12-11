-- Keep historical parent contacts intact until the copied guardians have been verified.
ALTER TABLE students ALTER COLUMN student_number DROP NOT NULL;
ALTER TABLE students ADD COLUMN date_of_birth date;
ALTER TABLE students ADD COLUMN school_name varchar(160);
ALTER TABLE students ADD COLUMN address varchar(500);
ALTER TABLE students ADD COLUMN phone varchar(40);
ALTER TABLE students ADD COLUMN contact_email varchar(255);
ALTER TABLE students ADD COLUMN signup_checks_required boolean NOT NULL DEFAULT false;
ALTER TABLE students ADD COLUMN email_verified_at timestamp with time zone;
ALTER TABLE students ADD COLUMN profile_revision bigint NOT NULL DEFAULT 0;

CREATE TABLE student_guardians (
    id uuid PRIMARY KEY,
    student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    position smallint NOT NULL CHECK (position BETWEEN 1 AND 3),
    UNIQUE (student_id, position),
    name varchar(160), relationship varchar(80),
    email varchar(254) NOT NULL, phone varchar(32) NOT NULL, revision uuid,
    email_verified_at timestamp with time zone, signup_consented_at timestamp with time zone,
    notice_version varchar(80), relationship_confirmed_at timestamp with time zone,
    relationship_confirmed_by uuid REFERENCES teachers(id), verification_method varchar(32),
    version bigint NOT NULL DEFAULT 0
);
-- ROW_NUMBER handles both zero-based JPA order and historical gaps. Only the first three are copied.
INSERT INTO student_guardians (id, student_id, position, email, phone)
SELECT gen_random_uuid(), student_id, contact_position, lower(trim(email)), phone
FROM (SELECT student_id, email, phone,
             row_number() OVER (PARTITION BY student_id ORDER BY contact_order) AS contact_position
      FROM student_parent_contacts) ordered_contacts
WHERE contact_position <= 3;
-- Flyway reports this aggregate; extra contacts remain exclusively in the legacy table.
SELECT count(*) AS students_with_more_than_three_legacy_contacts FROM
(SELECT student_id FROM student_parent_contacts GROUP BY student_id HAVING count(*) > 3) excess;

ALTER TABLE account_links ADD COLUMN subject_id uuid;
ALTER TABLE account_links ADD COLUMN subject_revision varchar(64);
ALTER TABLE account_links DROP CONSTRAINT account_links_purpose_check;
ALTER TABLE account_links ADD CONSTRAINT account_links_purpose_check CHECK (purpose IN (
    'STUDENT_REGISTRATION', 'STAFF_ACTIVATION', 'PASSWORD_RESET', 'STUDENT_EMAIL', 'GUARDIAN_VERIFICATION'));

-- A database row lock serializes number selection through the student transaction's commit.
CREATE TABLE student_number_issuer (id integer PRIMARY KEY CHECK (id = 1));
INSERT INTO student_number_issuer (id) VALUES (1);
DROP TABLE student_number_reservations;
