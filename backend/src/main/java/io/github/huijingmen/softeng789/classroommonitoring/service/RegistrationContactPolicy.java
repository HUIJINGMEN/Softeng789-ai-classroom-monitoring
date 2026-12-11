package io.github.huijingmen.softeng789.classroommonitoring.service;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import java.time.Instant;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;
public final class RegistrationContactPolicy {
    public static final String VERSION = "registration-guardian-contact-v1";
    private RegistrationContactPolicy() {}
    static void require(RegisterStudentRequest request) {
        require(request.contactPolicyAccepted(), request.contactPolicyVersion());
    }
    public static void require(boolean accepted, String version) {
        if (!accepted || !VERSION.equals(version))
            throw new ResponseStatusException(BAD_REQUEST, "Read and accept the current contact information policy.");
    }
    static void record(Student student, RegisterStudentRequest request) {
        record(student);
    }
    public static void record(Student student) {
        student.setRegistrationContactPolicyVersion(VERSION);
        student.setRegistrationContactPolicyAcceptedAt(Instant.now());
    }
}
