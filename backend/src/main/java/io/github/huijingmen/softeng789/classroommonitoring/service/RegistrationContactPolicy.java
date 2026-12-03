package io.github.huijingmen.softeng789.classroommonitoring.service;

import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentParentContact;
import java.time.Instant;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

/** Registration validation also applies to direct service callers, before any AI or account writes. */
final class RegistrationContactPolicy {
    static final String VERSION = "registration-parent-contact-v1";
    private RegistrationContactPolicy() {}

    static void require(RegisterStudentRequest request) {
        if (!request.contactPolicyAccepted() || !VERSION.equals(request.contactPolicyVersion())) {
            throw new ResponseStatusException(BAD_REQUEST, "Read and accept the current contact information policy.");
        }
        var contacts = request.parentContacts();
        if (contacts == null || contacts.isEmpty() || contacts.size() > 10) {
            throw new ResponseStatusException(BAD_REQUEST, "Provide between one and ten parent or guardian contacts.");
        }
        for (var contact : contacts) {
            if (contact == null || contact.phone() == null || contact.email() == null) throw invalid();
            String phone = contact.phone().trim(), email = contact.email().trim();
            int digits = phone.replaceAll("[^0-9]", "").length();
            if (!phone.matches("\\+?[0-9 () .-]+") || phone.length() > 32 || digits < 7 || digits > 15
                    || email.length() > 254 || !email.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")) throw invalid();
        }
    }

    static void record(Student student, RegisterStudentRequest request) {
        student.getParentContacts().clear();
        request.parentContacts().forEach(contact -> student.getParentContacts().add(
                new StudentParentContact(contact.phone().trim(), contact.email().trim())));
        student.setRegistrationContactPolicyVersion(VERSION);
        student.setRegistrationContactPolicyAcceptedAt(Instant.now());
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(BAD_REQUEST, "Each parent or guardian needs a valid phone number and email address.");
    }
}
