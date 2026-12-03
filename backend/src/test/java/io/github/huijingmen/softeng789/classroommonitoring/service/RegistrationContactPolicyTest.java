package io.github.huijingmen.softeng789.classroommonitoring.service;

import io.github.huijingmen.softeng789.classroommonitoring.dto.ParentContactRequest;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

class RegistrationContactPolicyTest {
    private RegisterStudentRequest request(List<ParentContactRequest> contacts, boolean accepted, String version) {
        return new RegisterStudentRequest("REG-1", "student@example.test", "New Student", null, null,
                "registration-password", true, null, "FACE", true, "face-notice", null, contacts, accepted, version, null);
    }
    private ParentContactRequest contact(String phone, String email) { return new ParentContactRequest(phone, email); }

    @Test void everyAddedContactMustBeCompleteAndHaveBoundedPhoneAndEmail() {
        var valid = contact("+64 21 123 4567", "parent@example.test");
        for (var invalid : List.of(contact("", ""), contact("123", "parent@example.test"),
                contact("+64 21 123 4567", ""), contact("not-a-phone", "parent@example.test"),
                contact("1234567890123456", "parent@example.test"), contact("+64 21 123 4567", "a@@example.test"))) {
            assertThatThrownBy(() -> RegistrationContactPolicy.require(request(List.of(valid, invalid), true,
                    RegistrationContactPolicy.VERSION))).isInstanceOf(ResponseStatusException.class);
        }
        assertThatThrownBy(() -> RegistrationContactPolicy.require(request(List.of(), true,
                RegistrationContactPolicy.VERSION))).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> RegistrationContactPolicy.require(request(java.util.Collections.nCopies(11, valid), true,
                RegistrationContactPolicy.VERSION))).isInstanceOf(ResponseStatusException.class);
    }

    @Test void currentPolicyMustBeExplicitlyAcceptedAndAuditIsStoredWithTrimmedContacts() {
        var contacts = List.of(contact(" +64 21 123 4567 ", " parent@example.test "), contact("+64 22 765 4321", "guardian@example.test"));
        for (var invalid : List.of(request(contacts, false, RegistrationContactPolicy.VERSION), request(contacts, true, "old-policy"))) {
            assertThatThrownBy(() -> RegistrationContactPolicy.require(invalid)).isInstanceOf(ResponseStatusException.class);
        }
        var request = request(contacts, true, RegistrationContactPolicy.VERSION);
        RegistrationContactPolicy.require(request);
        var student = new Student();
        RegistrationContactPolicy.record(student, request);
        assertThat(student.getParentContacts()).hasSize(2);
        assertThat(student.getParentContacts().getFirst().getPhone()).isEqualTo("+64 21 123 4567");
        assertThat(student.getParentContacts().getFirst().getEmail()).isEqualTo("parent@example.test");
        assertThat(student.getRegistrationContactPolicyAcceptedAt()).isNotNull();
        assertThat(student.getRegistrationContactPolicyVersion()).isEqualTo(RegistrationContactPolicy.VERSION);
        assertThat(request.toString()).doesNotContain("parent@example.test", "password", "123 4567");
    }
}
