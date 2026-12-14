package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** Current signup acceptance; guardian evidence is bound to the current relationship revision. */
@Entity @Table(name="signup_consents")
public class SignupConsent {
    @Id private UUID studentId;
    @Version private Long version;
    @Column(length=80) private String termsVersion;
    @Column(length=80) private String privacyVersion;
    private Instant acceptedAt;
    private Instant faceConsentedAt;
    @Column(length=80) private String faceNoticeVersion;
    private Instant faceWithdrawnAt;
    private UUID guardianRevision;
    private Instant guardianAttestedAt;
    @Column(length=80) private String guardianTermsVersion;
    @Column(length=80) private String guardianPrivacyVersion;
    private Instant guardianAcceptedAt;
    protected SignupConsent() {}
    private SignupConsent(UUID id) { studentId=id; }
    public void accept(String minorNotice) {
        termsVersion=SignupConsentPolicy.TERMS; privacyVersion=SignupConsentPolicy.PRIVACY;
        acceptedAt=Instant.now();
        if (minorNotice!=null && faceConsentedAt==null) { faceConsentedAt=acceptedAt; faceNoticeVersion=minorNotice; }
    }
    public static SignupConsent empty(UUID id) { return new SignupConsent(id); }
    public boolean ownFaceActive() { return faceConsentedAt!=null && faceWithdrawnAt==null; }
    public boolean attested(UUID revision) { return revision!=null && revision.equals(guardianRevision) && guardianAttestedAt!=null && guardianAcceptedAt!=null; }
    public void attest(UUID revision) {
        guardianRevision=revision; guardianAttestedAt=Instant.now(); guardianAcceptedAt=guardianAttestedAt;
        guardianTermsVersion=SignupConsentPolicy.TERMS; guardianPrivacyVersion=SignupConsentPolicy.PRIVACY;
    }
    public boolean withdraw() {
        if(!ownFaceActive()) return false;
        faceWithdrawnAt=Instant.now(); return true;
    }
    public UUID getStudentId() { return studentId; }
    public String getFaceNoticeVersion() { return faceNoticeVersion; }
    public Instant getFaceConsentedAt() { return faceConsentedAt; }
    public Instant getAcceptedAt() { return acceptedAt; }
    public Instant getGuardianAttestedAt() { return guardianAttestedAt; }
    @Override public String toString() { return "SignupConsent[redacted]"; }
}
