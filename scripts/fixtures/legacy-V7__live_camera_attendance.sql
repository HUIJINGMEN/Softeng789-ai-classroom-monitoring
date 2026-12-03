-- Additive migration. Existing photo reviews and manual attendance are unchanged.
CREATE TABLE cv_live_runs (
    id UUID PRIMARY KEY,
    version BIGINT,
    session_id UUID NOT NULL REFERENCES classroom_sessions(id) ON DELETE CASCADE,
    requested_by UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    stopped_at TIMESTAMP WITH TIME ZONE,
    last_frame_at TIMESTAMP WITH TIME ZONE,
    last_sequence BIGINT NOT NULL DEFAULT 0,
    last_digest VARCHAR(255),
    encrypted_state TEXT,
    encrypted_result TEXT
);
CREATE INDEX idx_cv_live_run_expiry ON cv_live_runs(expires_at);
CREATE INDEX idx_cv_live_run_owner ON cv_live_runs(session_id, requested_by);
CREATE TABLE cv_live_run_subjects (
    run_id UUID NOT NULL REFERENCES cv_live_runs(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    PRIMARY KEY(run_id, student_id)
);
CREATE INDEX idx_cv_live_subject ON cv_live_run_subjects(student_id);
