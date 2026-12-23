package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
/** Each grant is a new row; withdrawal only closes it once. Withdrawal-only rows retain the audit. */
@Entity @Table(name="guardian_face_consents")
public class GuardianFaceConsent {
    @Id private UUID id;
    @Column(nullable=false) private UUID studentId;
    private UUID guardianRevision;
    @Column(nullable=false,length=80) private String noticeVersion;
    private Instant grantedAt;
    @Column(length=40) private String grantMethod;
    private Instant withdrawnAt;
    @Column(length=40) private String withdrawalMethod;
    private UUID withdrawnBy;
    @Version private Long version;
    protected GuardianFaceConsent() {}
    public static GuardianFaceConsent grant(UUID student, UUID revision, String notice) {
        var row=new GuardianFaceConsent(); row.id=UUID.randomUUID(); row.studentId=student;
        row.guardianRevision=revision; row.noticeVersion=notice;
        row.grantedAt=Instant.now(); row.grantMethod="GUARDIAN_LINK"; return row;
    }
    public static GuardianFaceConsent signupGrant(UUID student, UUID revision, String notice) {
        var row=grant(student,revision,notice);
        row.grantMethod="GUARDIAN_VERIFICATION_LINK";
        return row;
    }
    public static GuardianFaceConsent withdrawal(UUID student, UUID revision, String notice, String method, UUID actor) {
        var row=new GuardianFaceConsent(); row.id=UUID.randomUUID(); row.studentId=student;
        row.guardianRevision=revision; row.noticeVersion=notice;
        row.withdraw(method,actor); return row;
    }
    public void withdraw(String method, UUID actor) {
        if (withdrawnAt==null) { withdrawnAt=Instant.now(); withdrawalMethod=method; withdrawnBy=actor; }
    }
    public UUID getId() { return id; }
    public UUID getStudentId() { return studentId; }
    public UUID getGuardianRevision() { return guardianRevision; }
    public Instant getGrantedAt() { return grantedAt; }
    public Instant getWithdrawnAt() { return withdrawnAt; }
    public String getWithdrawalMethod() { return withdrawalMethod; }
    public UUID getWithdrawnBy() { return withdrawnBy; }
    @Override public String toString() { return "GuardianFaceConsent[redacted]"; }
}
