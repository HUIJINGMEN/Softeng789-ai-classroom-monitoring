package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import jakarta.validation.constraints.*;
import java.util.List;
import java.util.UUID;
public record SignupApproval(@AssertTrue boolean identityConfirmed, @NotNull StudentLevel level,
        @NotEmpty List<@NotNull UUID> classOfferingIds, String guardianConfirmation, @NotNull Boolean facePhotosApproved, String photoRevision) {
    /** Requests without a photo revision can only approve manual attendance. */
    public SignupApproval(boolean identityConfirmed, StudentLevel level, List<UUID> classOfferingIds,
            String guardianConfirmation, Boolean facePhotosApproved) {
        this(identityConfirmed, level, classOfferingIds, guardianConfirmation, facePhotosApproved, null);
    }
}
