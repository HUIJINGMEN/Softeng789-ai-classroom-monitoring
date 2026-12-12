package io.github.huijingmen.softeng789.classroommonitoring.vision;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** Encrypted visual enrollment payload: legacy vectors or a CARES identity reference. */
@Entity
@Table(name = "cv_face_profiles")
public class FaceProfile {
    @Id UUID studentId;
    @Version Long version;
    UUID revision;
    Instant consentAt;
    Instant expiresAt;
    Instant revokedAt;
    String noticeVersion;
    @Column(columnDefinition = "text") String encryptedTemplates;
    String modelVersion;
    UUID enrolledBy;
    Instant enrolledAt;

    // Lifetime/storage prefilters only. Every face use also applies GuardianFacePolicy
    // for today's age, provider notice coverage and the current main guardian grant.
    static final String ACTIVE_PREDICATE =
            "p.consentAt is not null and p.revokedAt is null and p.expiresAt > :now";
    static final String READY_PREDICATE = ACTIVE_PREDICATE + " and p.encryptedTemplates is not null";

    boolean active() { return consentAt != null && revokedAt == null && expiresAt.isAfter(Instant.now()); }
    boolean ready() { return active() && encryptedTemplates != null; }
    void eraseTemplate() { encryptedTemplates = null; modelVersion = null; enrolledAt = null; enrolledBy = null; }
}
