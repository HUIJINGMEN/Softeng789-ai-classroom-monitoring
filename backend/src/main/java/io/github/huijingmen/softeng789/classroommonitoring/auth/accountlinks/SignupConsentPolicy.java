package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentGuardian;
import io.github.huijingmen.softeng789.classroommonitoring.vision.VisionGateway;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

@Component
public class SignupConsentPolicy {
    public static final String TERMS="terms-v1";
    public static final String PRIVACY="privacy-v1";
    private final SignupConsentRepository rows;
    private final GuardianFacePolicy face;
    private final jakarta.persistence.EntityManager em;
    private final VisionGateway gateway;
    public SignupConsentPolicy(SignupConsentRepository rows, GuardianFacePolicy face, jakarta.persistence.EntityManager em,
            VisionGateway gateway) {
        this.rows=rows; this.face=face; this.em=em; this.gateway=gateway;
    }
    public boolean offered(UUID id) {
        // A configuration change hides the choice without revoking any recorded consent.
        return gateway.enabled() && currentMinor(id) && !em.createQuery(
                "select r.studentId from RegistrationFace r where r.studentId=:id and r.attendanceMode='FACE_LATER' and r.state='PENDING'",UUID.class)
                .setParameter("id",id).getResultList().isEmpty();
    }
    // The caller holds the student lock. Read the outgoing revision before replace() clears evidence.
    // Even a closed grant counts as a guardian action. Never fetch the encrypted photo payload here.
    boolean canKeepDeferredConsent(StudentGuardian main) {
        if (main.getEmailVerifiedAt()!=null || main.getSignupConsentedAt()!=null) return false;
        return !em.createQuery("""
                select a.studentId from SignupConsent a, RegistrationFace r
                where a.studentId=:id and a.faceConsentedAt is not null and a.faceWithdrawnAt is null
                  and r.studentId=a.studentId and r.attendanceMode='FACE_LATER'
                  and r.state='PENDING' and r.encryptedPayload is null
                  and (a.guardianRevision is null or a.guardianRevision<>:revision
                       or (a.guardianAttestedAt is null and a.guardianAcceptedAt is null))
                  and not exists (select c.id from GuardianFaceConsent c
                                  where c.studentId=a.studentId and c.guardianRevision=:revision
                                    and c.grantedAt is not null)
                """, UUID.class)
                .setParameter("id",main.getStudentId()).setParameter("revision",main.getRevision())
                .getResultList().isEmpty();
    }

    // Claims may retain a verified main guardian, but never inherit a signup face grant.
    public boolean needsFaceVisit(UUID id) {
        return offered(id) && !captureConsented(id);
    }
    private boolean currentMinor(UUID id) {
        return face.minorsEnabled() && face.minor(id) && !em.createQuery(
                "select a.studentId from SignupConsent a, Student s where a.studentId=:id and s.id=a.studentId "
                +"and s.approvalStatus='PENDING' and s.status='ACTIVE' and a.faceConsentedAt is not null "
                +"and a.faceWithdrawnAt is null and a.faceNoticeVersion=:notice",UUID.class)
                .setParameter("id",id).setParameter("notice",face.minorNotice()).getResultList().isEmpty();
    }
    // Capture precedes relationship confirmation. Only the main guardian can authorize it.
    public boolean captureConsented(UUID id) {
        return currentMinor(id) && !em.createQuery(
                "select c.id from GuardianFaceConsent c, StudentGuardian g, SignupConsent a "
                +"where g.studentId=:id and g.position=1 and g.emailVerifiedAt is not null and g.signupConsentedAt is not null "
                +"and a.studentId=g.studentId and a.guardianRevision=g.revision "
                +"and a.guardianAttestedAt is not null and a.guardianAcceptedAt is not null "
                +"and c.studentId=g.studentId and c.guardianRevision=g.revision and c.grantedAt is not null "
                +"and c.withdrawnAt is null and c.noticeVersion=:notice",UUID.class)
                .setParameter("id",id).setParameter("notice",face.guardianNotice()).getResultList().isEmpty();
    }
    public static void requireVersions(String terms,String privacy) {
        if(!TERMS.equals(terms) || !PRIVACY.equals(privacy))
            throw new ResponseStatusException(BAD_REQUEST,"Accept the current terms and privacy notice.");
    }
    public boolean ownFace(UUID id) { return rows.findById(id).map(SignupConsent::ownFaceActive).orElse(false); }
    public boolean attested(UUID id,UUID revision) { return rows.findById(id).map(c -> c.attested(revision)).orElse(false); }
    public void register(UUID id,String minorNotice) {
        var row=rows.findById(id).orElseGet(() -> SignupConsent.empty(id));
        if (minorNotice!=null && row.getFaceConsentedAt()!=null && !row.ownFaceActive())
            throw new ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
                    "Signup face consent was withdrawn. Choose manual attendance and opt in after approval.");
        row.accept(minorNotice);
        rows.save(row);
    }
    public void attest(UUID id,UUID revision) {
        var row=rows.findById(id).orElseGet(() -> SignupConsent.empty(id));
        row.attest(revision); rows.save(row);
    }
}
