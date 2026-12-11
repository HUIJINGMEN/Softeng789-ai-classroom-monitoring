package io.github.huijingmen.softeng789.classroommonitoring.entity;
import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
/** Ordered guardian contacts; only position one carries verification and signup permission. */
@Entity @Table(name="student_guardians", uniqueConstraints=@UniqueConstraint(columnNames={"student_id","position"}))
public class StudentGuardian {
    @Id @GeneratedValue(strategy=GenerationType.UUID) private UUID id;
    @Column(name="student_id", nullable=false) private UUID studentId;
    @Column(nullable=false) private short position;
    @Column(length=160) private String name;
    @Column(length=80) private String relationship;
    @Column(nullable=false, length=254) private String email;
    @Column(nullable=false, length=32) private String phone;
    private UUID revision;
    private Instant emailVerifiedAt;
    private Instant signupConsentedAt;
    @Column(length=80) private String noticeVersion;
    private Instant relationshipConfirmedAt;
    private UUID relationshipConfirmedBy;
    @Column(length=32) private String verificationMethod;
    @Version private Long version;
    protected StudentGuardian() {}
    public StudentGuardian(UUID studentId, int position) { this.studentId = studentId; this.position=(short) position; }
    public short getPosition() { return position; }
    public boolean needsCompletion() { return name==null || name.isBlank() || relationship==null || relationship.isBlank(); }
    public void replace(String name, String relationship, String email, String phone) {
        boolean emailChanged=this.email==null || !this.email.equalsIgnoreCase(email);
        boolean identityChanged=recordedChange(this.name,name) || recordedChange(this.relationship,relationship);
        if (position==1 && (emailChanged || identityChanged)) {
            revision=UUID.randomUUID();
            clearRelationship();
            if (emailChanged) {
                emailVerifiedAt=null; signupConsentedAt=null; noticeVersion=null;
            }
        }
        // V13 legacy contacts have no revision. Initializing it must not clear recorded checks.
        if (position==1 && revision==null) revision=UUID.randomUUID();
        this.name=name; this.relationship=relationship; this.email=email; this.phone=phone;
    }
    private boolean recordedChange(String old, String next) {
        return old!=null && !old.isBlank() && !old.equals(next);
    }
    private void clearRelationship() {
        relationshipConfirmedAt=null; relationshipConfirmedBy=null; verificationMethod=null;
    }
    public String getNoticeVersion() { return noticeVersion; }
    public UUID getRelationshipConfirmedBy() { return relationshipConfirmedBy; }
    public String getVerificationMethod() { return verificationMethod; }
    public void verify(String notice) {
        emailVerifiedAt=Instant.now(); signupConsentedAt=emailVerifiedAt; noticeVersion=notice;
    }
    public void confirmRelationship(UUID admin, String method) {
        verificationMethod=method; relationshipConfirmedBy=admin; relationshipConfirmedAt=Instant.now();
    }
    public UUID getStudentId() { return studentId; }
    public String getName() { return name; }
    public String getRelationship() { return relationship; }
    public String getEmail() { return email; }
    public String getPhone() { return phone; }
    public UUID getRevision() { return revision; }
    public Instant getEmailVerifiedAt() { return emailVerifiedAt; }
    public Instant getSignupConsentedAt() { return signupConsentedAt; }
    public Instant getRelationshipConfirmedAt() { return relationshipConfirmedAt; }
    @Override public String toString() { return "StudentGuardian[redacted]"; }
}