package io.github.huijingmen.softeng789.classroommonitoring.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record ParentContactRequest(
        @NotBlank @Size(max = 32) @Pattern(regexp = "\\+?[0-9 () .-]+") String phone,
        @NotBlank @Email @Size(max = 254) String email
) {
    @Override public String toString() { return "ParentContactRequest[redacted]"; }
}
