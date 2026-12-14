package io.github.huijingmen.softeng789.classroommonitoring.dto;

import io.github.huijingmen.softeng789.classroommonitoring.entity.FaceEnrollmentStatus;
import java.time.Instant;
import java.util.UUID;

public record PendingStudentResponse(
        UUID id,
        String studentNumber,
        String universityEmail,
        String fullName,
        FaceEnrollmentStatus faceEnrollmentStatus,
        boolean consentGiven,
        Instant createdAt,
        String attendanceMode,
        String faceReviewState,
        String faceSetup,
        GuardianCheck guardianCheck
) {
    public record GuardianCheck(boolean required,String currentStep) {}
}
