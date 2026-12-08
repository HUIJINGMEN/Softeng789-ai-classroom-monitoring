package io.github.huijingmen.softeng789.classroommonitoring.dto;

import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput.GuardianInput;
import java.util.UUID;

public record StaffCreateStudentRequest(
        @NotBlank @Email String universityEmail,
        @NotBlank String firstName,
        @NotBlank String lastName,
        String programme,
        @NotEmpty List<UUID> classOfferingIds,
        boolean consentGiven,
        @NotNull StudentLevel level,
        @NotNull @Size(min=1, max=3)
        List<@NotNull @Valid GuardianInput> guardians
) {
}
