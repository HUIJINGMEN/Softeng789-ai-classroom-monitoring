package io.github.huijingmen.softeng789.classroommonitoring.service;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import java.time.Instant;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;
final class RegistrationContactPolicy {
    static final String VERSION = "registration-guardian-contact-v1";
    private RegistrationContactPolicy() {}
    static void require(RegisterStudentRequest request) {
        if (!request.contactPolicyAccepted() || !VERSION.equals(request.contactPolicyVersion()))
            throw new ResponseStatusException(BAD_REQUEST, "Read and accept the current contact information policy.");
    }
    static void record(Student student, RegisterStudentRequest request) {
        student.setRegistrationContactPolicyVersion(VERSION);
        student.setRegistrationContactPolicyAcceptedAt(Instant.now());
    }
}
