package io.github.huijingmen.softeng789.classroommonitoring.dto;

import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import jakarta.validation.constraints.Email;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

public record RegisterStudentRequest(
        @NotBlank String studentNumber,
        @NotBlank @Email String universityEmail,
        @NotBlank String fullName,
        // Accepted for older clients; assignments are made by staff, never by self-registration.
        String course,
        List<UUID> classOfferingIds,
        @NotBlank @Size(min = 8, max = 72) String password,
        boolean consentGiven,
        StudentLevel level,
        String attendanceMode,
        Boolean adultConfirmed,
        String noticeVersion,
        @Pattern(regexp = "[A-Za-z0-9_-]{43}") String emailProof,
        @NotEmpty(message = "Add at least one parent or guardian contact.") @Size(max = 10)
        List<@NotNull @Valid ParentContactRequest> parentContacts,
        @AssertTrue(message = "Accept the contact information policy.") boolean contactPolicyAccepted,
        @NotBlank @Pattern(regexp = "registration-parent-contact-v1") String contactPolicyVersion,
        // Proves the school student ID was reserved for this form (see StudentNumberService).
        @Pattern(regexp = "[A-Za-z0-9_-]{43}") String studentNumberReservation
) {
    @Override public String toString() { return "RegisterStudentRequest[redacted]"; }
}
