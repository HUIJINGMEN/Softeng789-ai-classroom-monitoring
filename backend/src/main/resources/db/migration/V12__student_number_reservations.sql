-- Self-registration shows the school student ID before the form is submitted. The number is
-- reserved here against a hashed one-time token; only the registration presenting that token
-- can use it. Format: Auckland date (yyMMdd) + daily sequence (001-999). Existing students are unchanged.
CREATE TABLE student_number_reservations (
    student_number varchar(32) PRIMARY KEY,
    token_hash varchar(64) NOT NULL,
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE INDEX student_number_reservations_expires_at_idx ON student_number_reservations (expires_at);
