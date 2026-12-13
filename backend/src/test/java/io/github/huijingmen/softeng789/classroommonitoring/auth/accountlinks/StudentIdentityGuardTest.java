package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.dto.*;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest(properties={
    "app.vision.minor-face-enabled=false",
    "spring.datasource.url=jdbc:h2:mem:identity-guard;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver","spring.datasource.username=sa",
    "spring.datasource.password=","spring.jpa.hibernate.ddl-auto=create-drop"})
@ActiveProfiles("postgres")
class StudentIdentityGuardTest {
    @Autowired AuthService auth;
    @Autowired StudentRepository students;
    @Autowired StudentGuardianRepository guardians;
    static final LocalDate BIRTH=LocalDate.now().minusYears(12);
    StudentProfileInput.GuardianInput contact(String email,String phone) {
        return new StudentProfileInput.GuardianInput("Guardian","Parent",email,phone);
    }
    RegisterStudentRequest request(String name,LocalDate birth,List<StudentProfileInput.GuardianInput> contacts) {
        return new RegisterStudentRequest(UUID.randomUUID()+"@student.test",name,"",null,"testing-password",
                false,null,"MANUAL",false,null,null,
                new StudentProfileInput(birth,"","","","",contacts),true,"registration-guardian-contact-v1","terms-v1","privacy-v1");
    }
    UUID signup(RegisterStudentRequest r) { return auth.registerStudent(r,null,List.of()).id(); }
    String rejected(RegisterStudentRequest r) {
        var error=catchThrowableOfType(() -> signup(r),ResponseStatusException.class);
        assertThat(error).isNotNull();assertThat(error.getStatusCode().value()).isEqualTo(409);
        return error.getReason();
    }
    Student saved(String name,LocalDate birth,String status,List<StudentProfileInput.GuardianInput> contacts) {
        var s=new Student();s.setUniversityEmail(UUID.randomUUID()+"@existing.test");s.setFirstName(name);s.setLastName("");
        s.setCourse("");s.setSeat("A1");s.setProgramme("");s.setDateOfBirth(birth);s.setApprovalStatus(status);
        s=students.saveAndFlush(s);
        for(int i=0;i<contacts.size();i++) {
            var c=contacts.get(i);var g=new StudentGuardian(s.getId(),i+1);
            g.replace(c.name(),c.relationship(),c.email(),c.phone());guardians.saveAndFlush(g);
        }
        return s;
    }
    @Test void concurrentMatchingSignupsCommitOnlyOneAccount() throws Exception {
        String name="Concurrent "+UUID.randomUUID(), email=UUID.randomUUID()+"@parent.test";
        var contacts=List.of(contact(email,"0211234567"));
        var a=request(name,BIRTH,contacts);var b=request(name,BIRTH,contacts);var start=new CountDownLatch(1);
        try(var executor=Executors.newFixedThreadPool(2)) {
            var one=executor.submit(() -> attempt(a,start));var two=executor.submit(() -> attempt(b,start));start.countDown();
            assertThat(List.of(one.get(30,TimeUnit.SECONDS),two.get(30,TimeUnit.SECONDS))).containsExactlyInAnyOrder(201,409);
        }
    }
    int attempt(RegisterStudentRequest r,CountDownLatch start) throws Exception {
        start.await();try {signup(r);return 201;}catch(ResponseStatusException e){return e.getStatusCode().value();}
    }
    @Test void nfkcWhitespaceAndCaseMatchAndSiblingsWithDifferentNamesRemainAllowed() {
        String suffix=UUID.randomUUID().toString(),mail=suffix+"@parent.test";
        signup(request("Ａｌｅｘ   Smith "+suffix,BIRTH,List.of(contact(mail,"021 123 4567"))));
        assertThat(rejected(request("alex\tSMITH "+suffix,BIRTH,List.of(contact(" "+mail.toUpperCase(Locale.ROOT)+" ","099999999")))))
                .isEqualTo("Unable to create this signup. Contact the school for help.");
        assertThatCode(() -> signup(request("Sibling "+suffix,BIRTH,List.of(contact(mail,"0211234567"))))).doesNotThrowAnyException();
    }
    @Test void everyIncomingGuardianIsComparedToEverySavedGuardianWithUniformRefusal() {
        String name="Guardians "+UUID.randomUUID(),mail=UUID.randomUUID()+"@parent.test";
        saved(name,BIRTH,"APPROVED",List.of(contact("first@different.test","029999991"),
                contact("second@different.test","029999992"),contact(mail,"+64 (21) 123-4567")));
        var incoming=List.of(contact("other@different.test","029999993"),
                contact("next@different.test","029999994"),contact(mail.toUpperCase(Locale.ROOT),"029999995"));
        String emailReason=rejected(request(name,BIRTH,incoming));
        String phoneReason=rejected(request(name,BIRTH,List.of(contact("none@different.test","64211234567"))));
        assertThat(emailReason).isEqualTo(phoneReason);
    }
    @Test void rejectedRowsAndRecordsWithoutBirthOrGuardiansCannotMatch() {
        String name="Missing "+UUID.randomUUID();var contacts=List.of(contact("shared@parent.test","0211234567"));
        saved(name,BIRTH,"REJECTED",contacts);saved(name,null,"APPROVED",contacts);saved(name,BIRTH,"APPROVED",List.of());
        assertThatCode(() -> signup(request(name,BIRTH,contacts))).doesNotThrowAnyException();
    }
    @Test void rejectingStalePendingRecordAllowsTheNewSignupWithoutMergingRecords() {
        String name="Resolve "+UUID.randomUUID();var contacts=List.of(contact("shared@parent.test","0211234567"));
        UUID old=signup(request(name,BIRTH,contacts));rejected(request(name,BIRTH,contacts));
        var stale=students.findById(old).orElseThrow();stale.setApprovalStatus("REJECTED");students.saveAndFlush(stale);
        UUID next=signup(request(name,BIRTH,contacts));assertThat(next).isNotEqualTo(old);assertThat(students.existsById(old)).isTrue();
    }
    @Test void blankContactsNeverMatchAndNormalizationIsUnicodeAware() {
        var g=new StudentGuardian(UUID.randomUUID(),1);g.replace("G","Parent"," ","");
        assertThat(StudentIdentityGuard.contactMatches(contact("","--"),g)).isFalse();
        assertThat(StudentIdentityGuard.normalizedName("  ＡLEX\u00a0 Smith  ")).isEqualTo("alex smith");
    }
}
