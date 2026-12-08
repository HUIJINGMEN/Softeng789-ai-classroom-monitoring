package io.github.huijingmen.softeng789.classroommonitoring.dto;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
public record UpdateSelfProfileRequest(@NotNull Long version, @NotNull @Valid StudentProfileInput profile,
        boolean contactPolicyAccepted, String contactPolicyVersion) {
    public UpdateSelfProfileRequest(Long version, StudentProfileInput profile) {
        this(version, profile, false, null);
    }
    @Override public String toString() { return "UpdateSelfProfileRequest[redacted]"; }
}