package io.github.huijingmen.softeng789.classroommonitoring.service;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupTestProfiles;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
class RegistrationContactPolicyTest {
    private RegisterStudentRequest request(boolean accepted, String version) {
        return new RegisterStudentRequest("student@example.test","New Student",null,null,"registration-password",
                false,null,"MANUAL",false,null,null,SignupTestProfiles.adult(),accepted,version,"terms-v1","privacy-v1");
    }
    @Test void policyMustBeExplicitlyAcceptedAndAudited() {
        for (var invalid : java.util.List.of(request(false,RegistrationContactPolicy.VERSION),request(true,"old-policy")))
            assertThatThrownBy(() -> RegistrationContactPolicy.require(invalid)).isInstanceOf(ResponseStatusException.class);
        var request=request(true,RegistrationContactPolicy.VERSION);
        RegistrationContactPolicy.require(request);
        var student=new Student(); RegistrationContactPolicy.record(student,request);
        assertThat(student.getRegistrationContactPolicyAcceptedAt()).isNotNull();
        assertThat(student.getRegistrationContactPolicyVersion()).isEqualTo("registration-guardian-contact-v1");
        assertThat(request.toString()).doesNotContain("parent@example.test","password");
    }
}
