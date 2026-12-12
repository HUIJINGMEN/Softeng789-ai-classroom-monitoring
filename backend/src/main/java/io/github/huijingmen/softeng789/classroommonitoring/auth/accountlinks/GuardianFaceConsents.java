package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.vision.VisionService;
import jakarta.persistence.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
@Service
public class GuardianFaceConsents {
    private final GuardianFacePolicy policy;
    private final GuardianFaceConsentRepository consents;
    private final StudentGuardianRepository guardians;
    private final StudentRepository students;
    private final AccountLinkRequests requests;
    private final AccountLinkProofs proofs;
    private final VisionService vision;
    private final EntityManager em;
    private final TransactionTemplate tx;
    public GuardianFaceConsents(GuardianFacePolicy policy,GuardianFaceConsentRepository consents,
            StudentGuardianRepository guardians,StudentRepository students,AccountLinkRequests requests,
            AccountLinkProofs proofs,VisionService vision,EntityManager em,PlatformTransactionManager manager) {
        this.policy=policy;this.consents=consents;this.guardians=guardians;this.students=students;
        this.requests=requests;this.proofs=proofs;this.vision=vision;this.em=em;this.tx=new TransactionTemplate(manager);
    }
    public void request(UUID id) {
        String email=requests.admitGuardianFace(verifiedGuardian(id).getEmail(),id);
        // Reserve outside the transaction: concurrent requests cannot exhaust the pool
        // while holding student locks and waiting for the independent quota transaction.
        tx.executeWithoutResult(s -> {
            lock(id);
            var g=verifiedGuardian(id);
            if (!email.equalsIgnoreCase(g.getEmail()))
                throw new ResponseStatusException(CONFLICT,"Guardian details changed. Reload before requesting a link.");
            requests.enqueueGuardianFace(email,id,policy.binding(id,g.getRevision()));
        });
    }
    private StudentGuardian verifiedGuardian(UUID id) {
        var student=students.findById(id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND,"Student not found."));
        var g=policy.mainGuardian(id);
        if(!policy.minorsEnabled() || !policy.minor(id))
            throw new ResponseStatusException(BAD_REQUEST,"Guardian face consent is available only for minors when minor face processing is enabled.");
        if(!"ACTIVE".equals(student.getStatus()) || !"APPROVED".equals(student.getApprovalStatus()))
            throw new ResponseStatusException(CONFLICT,"Only approved, active students can request guardian face consent.");
        if(g==null || g.getRevision()==null || g.getEmailVerifiedAt()==null)
            throw new ResponseStatusException(CONFLICT,"Verify the main guardian email in Profile before requesting face consent.");
        if(g.getRelationshipConfirmedAt()==null)
            throw new ResponseStatusException(CONFLICT,"Wait for the school's relationship confirmation before requesting face consent.");
        return g;
    }
    @Transactional
    public void confirm(String token,boolean faceConsent,boolean withdrawalConfirmed,String notice) {
        var inspected=proofs.faceLink(token);
        var purpose=inspected.getPurpose();
        if(!(purpose==AccountLinkPurpose.GUARDIAN_FACE_CONSENT ? faceConsent && policy.guardianNotice().equals(notice)
                : withdrawalConfirmed && GuardianFacePolicy.WITHDRAWAL_NOTICE.equals(notice)))
            throw new ResponseStatusException(BAD_REQUEST,"Read the current face notice and explicitly confirm your choice.");
        if(purpose==AccountLinkPurpose.GUARDIAN_FACE_CONSENT) {
            UUID id=inspected.getSubjectId(); lock(id); em.refresh(inspected);
            proofs.consumeFace(token); // Rechecks guardian revision, notice, flag and student revision under lock.
            var g=guardians.findByStudentIdAndPosition(id,(short)1).orElseThrow();
            // Each affirmative grant is appended; older rows are never repurposed as new consent.
            consents.save(GuardianFaceConsent.grant(id,g.getRevision(),notice));
        } else {
            var targets=policy.mailbox(inspected.getEmail());
            for(var id:targets) lock(id); // Stable order, shared with enrollment/review/withdrawal.
            em.refresh(inspected);
            proofs.consumeFace(token);
            for(var id:targets) vision.withdrawFace(id,"GUARDIAN_LINK",null);
        }
    }
    private void lock(UUID id) {
        var student=em.find(Student.class,id,LockModeType.PESSIMISTIC_WRITE);
        if(student==null) throw AccountLinkProofs.invalid();
        em.refresh(student);
        guardians.findByStudentIdAndPosition(id,(short)1).ifPresent(em::refresh);
    }
    @Transactional
    public void adminWithdraw(UUID id,String method,UUID admin) {
        if(!Set.of("IN_PERSON","PHONE","EMAIL").contains(method==null?"":method))
            throw new ResponseStatusException(BAD_REQUEST,"Choose how the guardian requested withdrawal.");
        lock(id); vision.withdrawFace(id,"ADMIN_"+method,admin);
    }
}
