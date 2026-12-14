package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import java.time.Instant;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
@Service
public class StudentContactVerification {
    private final StudentRepository students;
    private final StudentGuardianRepository guardians;
    private final StudentSignupProfiles profiles;
    private final AccountLinkRequests requests;
    private final AccountLinkProofs proofs;
    private final SignupConsentPolicy signup;
    private final GuardianFacePolicy face;
    private final GuardianFaceConsentRepository grants;
    private final io.github.huijingmen.softeng789.classroommonitoring.vision.VisionService vision;
    public StudentContactVerification(StudentRepository students, StudentGuardianRepository guardians,
            StudentSignupProfiles profiles, AccountLinkRequests requests, AccountLinkProofs proofs,
            SignupConsentPolicy signup, GuardianFacePolicy face, GuardianFaceConsentRepository grants,
            io.github.huijingmen.softeng789.classroommonitoring.vision.VisionService vision) {
        this.signup=signup; this.face=face; this.grants=grants; this.vision=vision;
        this.students=students; this.guardians=guardians; this.profiles=profiles; this.requests=requests; this.proofs=proofs;
    }
    // Admission/queue commit has no outer transaction; SMTP runs in the existing worker.
    public void request(UUID id, AccountLinkPurpose purpose) {
        var student=students.findById(id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND,"Student not found."));
        if (!"ACTIVE".equals(student.getStatus()) || "REJECTED".equals(student.getApprovalStatus()))
            throw new ResponseStatusException(FORBIDDEN,"This registration is unavailable.");
        if (purpose==AccountLinkPurpose.STUDENT_EMAIL) {
            if (student.getEmailVerifiedAt()!=null) throw new ResponseStatusException(CONFLICT,"This email is already verified.");
            requests.requestSubject(student.getUniversityEmail(),purpose,id,
                    AccountLinkSecrets.digest(student.getUniversityEmail().toLowerCase(Locale.ROOT)));
        } else if (purpose==AccountLinkPurpose.GUARDIAN_VERIFICATION) {
            var guardian=guardians.findByStudentIdAndPosition(id, (short) 1).orElseThrow(() -> new ResponseStatusException(BAD_REQUEST,"Add guardian details first."));
            if (guardian.needsCompletion() || guardian.getRevision()==null) throw new ResponseStatusException(BAD_REQUEST,"Complete the main guardian details first.");
            if (guardian.getEmailVerifiedAt()!=null && !signup.needsFaceVisit(id)) throw new ResponseStatusException(CONFLICT,"This guardian email is already verified.");
            requests.requestSubject(guardian.getEmail(),purpose,id,guardian.getRevision().toString());
        } else throw new ResponseStatusException(BAD_REQUEST,"Unsupported verification request.");
    }
    @Transactional
    public void confirm(StudentSignupController.Confirmation request) {
        String token=request.token();
        UUID id=proofs.contactSubject(token);
        var student=profiles.lock(id);
        var row=proofs.consumeContact(token);
        if (row.getPurpose()==AccountLinkPurpose.GUARDIAN_VERIFICATION) {
            if (!request.signupPermission() || !StudentSignupProfiles.GUARDIAN_NOTICE.equals(request.noticeVersion()))
                throw new ResponseStatusException(BAD_REQUEST,"Read the current guardian notice and confirm signup permission.");
            if (!request.guardianAttested())
                throw new ResponseStatusException(BAD_REQUEST,"Confirm that you are the parent or legal guardian.");
            SignupConsentPolicy.requireVersions(request.termsVersion(),request.privacyVersion());
            boolean offered=signup.offered(id);
            if (offered!=(request.faceConsent()!=null)
                    || Boolean.TRUE.equals(request.faceConsent()) && !face.guardianNotice().equals(request.faceNoticeVersion()))
                throw new ResponseStatusException(BAD_REQUEST,"Check the current face consent choice and notice.");
            var guardian=guardians.findByStudentIdAndPosition(id,(short)1).orElseThrow(AccountLinkProofs::invalid);
            guardian.verify(request.noticeVersion());
            signup.attest(id,guardian.getRevision());
            if (Boolean.TRUE.equals(request.faceConsent()))
                grants.save(GuardianFaceConsent.signupGrant(id,guardian.getRevision(),face.guardianNotice()));
            else if (offered) vision.withdrawFace(id,"GUARDIAN_LINK",null);
        } else {
            if (request.faceConsent()!=null) throw new ResponseStatusException(BAD_REQUEST,"Face consent is not offered.");
            student.setEmailVerifiedAt(Instant.now());
        }
        student.touchProfile();
    }
}