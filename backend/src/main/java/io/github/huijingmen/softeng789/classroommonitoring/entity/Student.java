package io.github.huijingmen.softeng789.classroommonitoring.entity;

import jakarta.persistence.Column;
import jakarta.persistence.CollectionTable;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.OrderColumn;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Table(name = "students")
public class Student {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(nullable = false, unique = true)
    private String studentNumber;

    @Column(nullable = false, unique = true)
    private String universityEmail;

    @Column(nullable = false)
    private String firstName;

    @Column(nullable = false)
    private String lastName;

    @Column(nullable = false)
    private String course;

    @Column(nullable = false)
    private String seat;

    @Column(nullable = false)
    private String programme;

    @Column(nullable = false)
    private boolean consentGiven;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private FaceEnrollmentStatus faceEnrollmentStatus = FaceEnrollmentStatus.NOT_ENROLLED;

    // A student attribute, independent of room or class — the same room hosts different levels at
    // different times, just like it already hosts different courses (see Campus/Room instead).
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private StudentLevel level = StudentLevel.UNSET;

    @ElementCollection
    @CollectionTable(name = "student_parent_contacts", joinColumns = @JoinColumn(name = "student_id"))
    @OrderColumn(name = "contact_order")
    private List<StudentParentContact> parentContacts = new ArrayList<>();

    @Column(name = "registration_contact_policy_version", length = 64)
    private String registrationContactPolicyVersion;

    @Column(name = "registration_contact_policy_accepted_at")
    private Instant registrationContactPolicyAcceptedAt;

    // "PENDING" or "APPROVED" — plain string to match Teacher.role/CourseOffering.status's style.
    // Only a brand-new self-registration starts PENDING; staff-created and pre-existing accounts
    // default to APPROVED since someone already vouched for them.
    @Column(name = "approval_status", nullable = false, length = 20)
    private String approvalStatus = "APPROVED";

    // "ACTIVE" or "WITHDRAWN" — same soft-terminal idea as Teacher.status's ACTIVE/DEACTIVATED and
    // CourseEnrollment's WITHDRAWN: a withdrawn student keeps every historical record (attendance,
    // past enrolments, face enrolment) untouched, they just can't log in or be enrolled in
    // anything new until reactivated.
    @Column(nullable = false, length = 20)
    private String status = "ACTIVE";

    @Column(name = "password_hash", length = 255)
    private String passwordHash;

    // Lets two concurrent registration requests racing to claim the same passwordless record be
    // told apart safely — see AuthService's registerStudent/registerTeacher claim logic.
    @Version
    private Long version;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    @PrePersist
    void prePersist() {
        Instant now = Instant.now();
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    void preUpdate() {
        updatedAt = Instant.now();
    }

    public UUID getId() {
        return id;
    }

    public String getStudentNumber() {
        return studentNumber;
    }

    public void setStudentNumber(String studentNumber) {
        this.studentNumber = studentNumber;
    }

    public String getUniversityEmail() {
        return universityEmail;
    }

    public void setUniversityEmail(String universityEmail) {
        this.universityEmail = universityEmail;
    }

    public String getFirstName() {
        return firstName;
    }

    public void setFirstName(String firstName) {
        this.firstName = firstName;
    }

    public String getLastName() {
        return lastName;
    }

    public void setLastName(String lastName) {
        this.lastName = lastName;
    }

    public String getFullName() {
        return firstName + " " + lastName;
    }

    public String getCourse() {
        return course;
    }

    public void setCourse(String course) {
        this.course = course;
    }

    public String getSeat() {
        return seat;
    }

    public void setSeat(String seat) {
        this.seat = seat;
    }

    public String getProgramme() {
        return programme;
    }

    public void setProgramme(String programme) {
        this.programme = programme;
    }

    public boolean isConsentGiven() {
        return consentGiven;
    }

    public void setConsentGiven(boolean consentGiven) {
        this.consentGiven = consentGiven;
    }

    public FaceEnrollmentStatus getFaceEnrollmentStatus() {
        return faceEnrollmentStatus;
    }

    public void setFaceEnrollmentStatus(FaceEnrollmentStatus faceEnrollmentStatus) {
        this.faceEnrollmentStatus = faceEnrollmentStatus;
    }

    public StudentLevel getLevel() {
        return level;
    }

    public void setLevel(StudentLevel level) {
        this.level = level;
    }

    public List<StudentParentContact> getParentContacts() { return parentContacts; }
    public String getRegistrationContactPolicyVersion() { return registrationContactPolicyVersion; }
    public void setRegistrationContactPolicyVersion(String value) { registrationContactPolicyVersion = value; }
    public Instant getRegistrationContactPolicyAcceptedAt() { return registrationContactPolicyAcceptedAt; }
    public void setRegistrationContactPolicyAcceptedAt(Instant value) { registrationContactPolicyAcceptedAt = value; }

    public String getApprovalStatus() {
        return approvalStatus;
    }

    public void setApprovalStatus(String approvalStatus) {
        this.approvalStatus = approvalStatus;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public String getPasswordHash() {
        return passwordHash;
    }

    public void setPasswordHash(String passwordHash) {
        this.passwordHash = passwordHash;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
