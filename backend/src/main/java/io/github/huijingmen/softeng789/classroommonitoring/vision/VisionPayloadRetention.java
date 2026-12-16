package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.UUID;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.NOT_FOUND;

/** Owns pending visual-payload invalidation and expiry, not recognition or attendance decisions. */
@Service
public class VisionPayloadRetention {
    private final FaceProfileRepository profiles;
    private final PhotoReviewRepository reviews;
    private final StudentCheckInRepository checkins;
    private final EntityManager em;
    private final TransactionTemplate tx;
    private final io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.GuardianFacePolicy policy;

    public VisionPayloadRetention(FaceProfileRepository profiles, PhotoReviewRepository reviews,
            StudentCheckInRepository checkins, EntityManager em, PlatformTransactionManager manager,
            io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.GuardianFacePolicy policy) {
        this.policy=policy; this.profiles = profiles; this.reviews = reviews; this.checkins = checkins; this.em = em;
        this.tx = new TransactionTemplate(manager);
    }

    /** Joins the consent/enrollment transaction: revocation and erasure must commit atomically. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean invalidate(UUID studentId) { return invalidateRows(studentId); }

    private boolean invalidateRows(UUID studentId) {
        boolean changed=false;
        for (StudentCheckIn row : checkins.findByStudentIdOrderById(studentId)) {
            em.refresh(row, LockModeType.PESSIMISTIC_WRITE);
            changed |= row.encryptedResult!=null;
            row.erasePayload(); checkins.save(row);
        }
        for (PhotoReview row : reviews.findContainingStudent(studentId)) {
            em.refresh(row, LockModeType.PESSIMISTIC_WRITE);
            changed |= row.encryptedResult!=null || row.encryptedDecision!=null;
            row.erasePayload(); row.expiresAt = Instant.now(); reviews.save(row);
        }
        return changed;
    }

    @Scheduled(fixedDelay = 60000)
    public void purge() {
        // Keep the original per-student transaction and student -> payload lock ordering.
        for (UUID id : profiles.findAll().stream().map(profile -> profile.studentId).toList()) {
            tx.executeWithoutResult(status -> {
                Student student = em.find(Student.class, id, LockModeType.PESSIMISTIC_WRITE);
                if (student == null) throw new ResponseStatusException(NOT_FOUND, "Student not found.");
                em.refresh(student);
                FaceProfile profile = profiles.findById(id).orElse(null);
                if (profile == null) return;
                if (profile.encryptedTemplates != null
                        && (!profile.active() || policy.enrollmentPermissionEnded(id, profile.noticeVersion))) {
                    profile.eraseTemplate(); profile.revision = UUID.randomUUID(); profiles.save(profile);
                    invalidateRows(profile.studentId);
                }
            });
        }
        tx.executeWithoutResult(status -> {
            for (PhotoReview row : reviews.findByExpiresAtBefore(Instant.now()).stream()
                    .sorted(Comparator.comparing(review -> review.id)).toList()) {
                em.refresh(row, LockModeType.PESSIMISTIC_WRITE);
                if (row.expiresAt.isAfter(Instant.now())) continue;
                if (row.createdAt.isBefore(Instant.now().minus(90, ChronoUnit.DAYS))) reviews.delete(row);
                else { row.erasePayload(); reviews.save(row); }
            }
        });
    }
}
