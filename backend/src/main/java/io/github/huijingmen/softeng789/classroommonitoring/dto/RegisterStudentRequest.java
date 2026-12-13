package io.github.huijingmen.softeng789.classroommonitoring.dto;

import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import jakarta.validation.constraints.Email;
import com.fasterxml.jackson.annotation.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
public final class RegisterStudentRequest {
    @JsonProperty @NotBlank @Email private String universityEmail;
    @JsonProperty @NotBlank private String fullName;
    @JsonProperty private String course;
    @JsonProperty @JsonSetter(nulls=Nulls.FAIL) private List<UUID> classOfferingIds;
    @JsonProperty @NotBlank @Size(min = 8, max = 72) private String password;
    @JsonProperty private boolean consentGiven;
    @JsonProperty @JsonSetter(nulls=Nulls.FAIL) private StudentLevel level;
    @JsonProperty private String attendanceMode;
    @JsonProperty private Boolean adultConfirmed;
    @JsonProperty private String noticeVersion;
    @JsonProperty @Pattern(regexp = "[A-Za-z0-9_-]{43}") private String emailProof;
    @JsonProperty @NotNull @Valid private StudentProfileInput profile;
    @JsonProperty @AssertTrue(message = "Accept the contact information policy.") private boolean contactPolicyAccepted;
    @JsonProperty @NotBlank @Pattern(regexp = "registration-guardian-contact-v1") private String contactPolicyVersion;
    @JsonProperty @Size(max=80) private String termsVersion;
    @JsonProperty @Size(max=80) private String privacyVersion;
    @JsonCreator
    public RegisterStudentRequest() {}
    @JsonCreator(mode=JsonCreator.Mode.DISABLED)
    public RegisterStudentRequest(String universityEmail, String fullName, String course,
            List<UUID> classOfferingIds, String password, boolean consentGiven, StudentLevel level,
            String attendanceMode, Boolean adultConfirmed, String noticeVersion, String emailProof,
            StudentProfileInput profile, boolean contactPolicyAccepted, String contactPolicyVersion,
            String termsVersion, String privacyVersion) {
        this.universityEmail=universityEmail;
        this.fullName=fullName;
        this.course=course;
        this.classOfferingIds=classOfferingIds;
        this.password=password;
        this.consentGiven=consentGiven;
        this.level=level;
        this.attendanceMode=attendanceMode;
        this.adultConfirmed=adultConfirmed;
        this.noticeVersion=noticeVersion;
        this.emailProof=emailProof;
        this.profile=profile;
        this.contactPolicyAccepted=contactPolicyAccepted;
        this.contactPolicyVersion=contactPolicyVersion;
        this.termsVersion=termsVersion;
        this.privacyVersion=privacyVersion;
    }
    public String universityEmail() { return universityEmail; }
    public String fullName() { return fullName; }
    public String course() { return course; }
    public List<UUID> classOfferingIds() { return classOfferingIds; }
    public String password() { return password; }
    public boolean consentGiven() { return consentGiven; }
    public StudentLevel level() { return level; }
    public String attendanceMode() { return attendanceMode; }
    public Boolean adultConfirmed() { return adultConfirmed; }
    public String noticeVersion() { return noticeVersion; }
    public String emailProof() { return emailProof; }
    public StudentProfileInput profile() { return profile; }
    public boolean contactPolicyAccepted() { return contactPolicyAccepted; }
    public String contactPolicyVersion() { return contactPolicyVersion; }
    public String termsVersion() { return termsVersion; }
    public String privacyVersion() { return privacyVersion; }
    @Override public String toString() { return "RegisterStudentRequest[redacted]"; }
}
