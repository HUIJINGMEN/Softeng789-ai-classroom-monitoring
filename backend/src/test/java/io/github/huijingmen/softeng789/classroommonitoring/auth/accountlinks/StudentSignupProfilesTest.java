package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.dto.*;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import jakarta.persistence.EntityManager;
import java.time.*;
import java.util.UUID;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest(properties={
    "spring.datasource.url=jdbc:h2:mem:signup-profile-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver","spring.datasource.username=sa",
    "spring.datasource.password=","spring.jpa.hibernate.ddl-auto=create-drop"})
@ActiveProfiles("postgres") @Import(AccountLinkTestInbox.class) @Transactional
class StudentSignupProfilesTest {
    @Autowired StudentRepository students;
    @Autowired StudentGuardianRepository guardians;
    @Autowired StudentSignupProfiles profiles;
    @Autowired StudentContactVerification contacts;
    @Autowired AccountLinkProofs proofs;
    @Autowired AccountLinkRepository links;
    @Autowired AccountLinkWorker worker;
    @Autowired AccountLinkTestInbox.Inbox inbox;
    @Autowired EntityManager em;
    @Autowired io.github.huijingmen.softeng789.classroommonitoring.service.StudentService studentService;
    @Autowired io.github.huijingmen.softeng789.classroommonitoring.service.AuthService authService;
    @Autowired io.github.huijingmen.softeng789.classroommonitoring.repository.TeacherRepository teachers;

    Student student() {
        var s=new Student();
        s.setStudentNumber("TEST-"+UUID.randomUUID());
        s.setUniversityEmail(UUID.randomUUID()+"@example.test");
        s.setFirstName("Sample"); s.setLastName("Student"); s.setCourse("TEST");
        s.setSeat("Unassigned"); s.setProgramme(""); s.setApprovalStatus("PENDING");
        s.setPasswordHash("test-hash"); return students.saveAndFlush(s);
    }
    StudentProfileInput input(boolean minor, String email) {
        return new StudentProfileInput(LocalDate.now(ZoneId.of("Pacific/Auckland")).minusYears(minor?12:25),
                "Sample School","Sample address","020000000","",
                List.of(new StudentProfileInput.GuardianInput("Sample Guardian","Parent",email==null?"parent@example.test":email,"021000000")));
    }
    String deliver(Student s, AccountLinkPurpose purpose, String email) {
        contacts.request(s.getId(),purpose); worker.deliverNext(); return inbox.take(email);
    }
    @Test void profilePreservesExistingStudentNumbers() {
        var one=student(); var two=student();
        assertThat(one.getStudentNumber()).isNotEqualTo(two.getStudentNumber());
        assertThat(students.findById(one.getId()).orElseThrow().getStudentNumber()).isEqualTo(one.getStudentNumber());
    }
    @Test void guardianMailboxIsNotRelationshipVerificationOrBiometricConsent() {
        var s=student(); String email=UUID.randomUUID()+"@guardian.test";
        profiles.register(s,input(true,email),false,true); em.flush();
        String token=deliver(s,AccountLinkPurpose.GUARDIAN_VERIFICATION,email);
        assertThat(proofs.inspect(token).studentName()).isEqualTo("Sample Student");
        assertThat(guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow().getEmailVerifiedAt()).isNull();
        contacts.confirm(token,true,StudentSignupProfiles.GUARDIAN_NOTICE); em.flush();
        var guardian=guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow();
        assertThat(guardian.getEmailVerifiedAt()).isNotNull();
        assertThat(guardian.getRelationshipConfirmedAt()).isNull();
        assertThat(s.isConsentGiven()).isFalse();
        assertThat(s.getApprovalStatus()).isEqualTo("PENDING");
        assertThatThrownBy(() -> profiles.requireApproval(s)).hasMessageContaining("independent relationship");
    }
    @Test void siblingsSharingMailboxHaveIndependentLinksAndConfirmation() {
        var one=student(); var two=student(); String email=UUID.randomUUID()+"@guardian.test";
        profiles.register(one,input(true,email),true,true); profiles.register(two,input(true,email),true,true); em.flush();
        String token=deliver(one,AccountLinkPurpose.GUARDIAN_VERIFICATION,email);
        contacts.confirm(token,true,StudentSignupProfiles.GUARDIAN_NOTICE); em.flush();
        assertThat(guardians.findByStudentIdAndPosition(one.getId(), (short) 1).orElseThrow().getEmailVerifiedAt()).isNotNull();
        assertThat(guardians.findByStudentIdAndPosition(two.getId(), (short) 1).orElseThrow().getEmailVerifiedAt()).isNull();
    }
    @Test void changedGuardianInvalidatesOldProofWithoutTransferringConsent() {
        var s=student(); String old=UUID.randomUUID()+"@guardian.test";
        profiles.register(s,input(true,old),true,true); em.flush();
        String token=deliver(s,AccountLinkPurpose.GUARDIAN_VERIFICATION,old);
        profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input(true,UUID.randomUUID()+"@guardian.test")));
        assertThatThrownBy(() -> proofs.inspect(token)).hasMessageContaining("invalid");
        assertThat(guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow().getEmailVerifiedAt()).isNull();
    }
    @Test void contactProofsDoNotAuthorizePasswordReset() {
        var s=student(); profiles.register(s,input(false,null),false,true); em.flush();
        String token=deliver(s,AccountLinkPurpose.STUDENT_EMAIL,s.getUniversityEmail());
        assertThatThrownBy(() -> proofs.consumePasswordReset(token)).hasMessageContaining("invalid");
    }
    @Test void staleProfileVersionCannotOverwriteContactData() {
        var s=student(); profiles.register(s,input(false,null),true,true); em.flush();
        long version=s.getVersion();
        var first=new StudentProfileInput(s.getDateOfBirth(),"Updated school","","","",input(false,null).guardians());
        profiles.update(s.getId(),new UpdateSelfProfileRequest(version,first));
        assertThatThrownBy(() -> profiles.update(s.getId(),new UpdateSelfProfileRequest(version,input(false,null))))
                .hasMessageContaining("changed");
        assertThat(profiles.read(s.getId()).schoolName()).isEqualTo("Updated school");
    }
    @Test void minorCannotUseGuardianPermissionToEnterAdultFacePilot() {
        assertThatThrownBy(() -> profiles.validateRegistration(input(true,"guardian@example.test"),"FACE",true))
                .hasMessageContaining("adult volunteer pilot");
        assertThatThrownBy(() -> profiles.validateRegistration(null,"MANUAL",false))
                .hasMessageContaining("date of birth");
    }
    @Test void legacySignupWithoutNewProfileKeepsApprovalContract() {
        var s=student(); s.setSignupChecksRequired(false); em.flush();
        assertThatCode(() -> profiles.requireApproval(s)).doesNotThrowAnyException();
    }

    @Test void existingStudentWithGuardianStillUsesExistingApprovalContract() {
        var s=student(); profiles.register(s,input(true,UUID.randomUUID()+"@guardian.test"),false,false); em.flush();
        studentService.approveStudent(s.getId());
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
    }
    @Test void adultSelfSignupWithoutGuardianCanStillBeApprovedWithoutEmailVerification() {
        var s=student(); profiles.register(s,input(false,null),false,true); em.flush();
        studentService.approveStudent(s.getId());
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
    }
    @Test void unverifiedGuardianBlocksApprovalWithBadRequest() {
        var s=student(); profiles.register(s,input(true,UUID.randomUUID()+"@guardian.test"),false,true); em.flush();
        assertThatThrownBy(() -> studentService.approveStudent(s.getId()))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                    error -> assertThat(error.getStatusCode().value()).isEqualTo(400));
    }
    @Test void sameStudentAndGuardianEmailIsRejectedCaseInsensitively() {
        var s=student();
        assertThatThrownBy(() -> profiles.register(s,input(true," "+s.getUniversityEmail().toUpperCase()+" "),false,true))
                .hasMessageContaining("must differ");
    }
    @Test void oldDateOfBirthCannotBeChangedToBypassGuardianRequirement() {
        var s=student(); profiles.register(s,input(true,UUID.randomUUID()+"@guardian.test"),false,true); em.flush();
        assertThatThrownBy(() -> profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input(false,null))))
                .hasMessageContaining("date of birth");
    }
    @Test void staleGuardianReviewCannotApproveReplacementContact() {
        var s=student(); profiles.register(s,input(true,UUID.randomUUID()+"@guardian.test"),false,true); em.flush();
        var old=guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow().getRevision();
        profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input(true,UUID.randomUUID()+"@guardian.test")));
        assertThatThrownBy(() -> profiles.confirmGuardian(s.getId(),UUID.randomUUID(),old,"ENROLMENT_RECORD"))
                .hasMessageContaining("changed");
    }
    @Test void studentIdIsNotALoginAlias() {
        var s=student();
        s.setPasswordHash(new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder().encode("correct-password"));
        students.saveAndFlush(s);
        assertThatThrownBy(() -> authService.login(new LoginRequest(s.getStudentNumber(),"correct-password"))).hasMessageContaining("Incorrect");
        assertThat(authService.login(new LoginRequest(s.getUniversityEmail(),"correct-password")).id()).isEqualTo(s.getId());
    }

    @Autowired io.github.huijingmen.softeng789.classroommonitoring.vision.RegistrationFaceService registrationFaces;

    void pendingFaceMetadata(Student s) {
        em.flush();
        // Metadata fixture only: never create a face capture or template in this regression.
        registrationFaces.save(s.getId(),
                new io.github.huijingmen.softeng789.classroommonitoring.vision.RegistrationFaceService.Prepared("FACE",null,Instant.now()));
        em.flush();
    }

    @Test void pendingFaceStudentCannotAddMinorDobAndProfileRemainsUnchanged() {
        var s=student(); pendingFaceMetadata(s);
        var oldVersion=s.getVersion();
        assertThatThrownBy(() -> profiles.update(s.getId(),
                new UpdateSelfProfileRequest(oldVersion,input(true,"guardian@example.test"))))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class, error -> {
                    assertThat(error.getStatusCode().value()).isEqualTo(400);
                    assertThat(error.getReason()).contains("Switch to manual attendance");
                });
        em.clear();
        assertThat(students.findById(s.getId()).orElseThrow().getDateOfBirth()).isNull();
        assertThat(guardians.findByStudentIdAndPosition(s.getId(), (short) 1)).isEmpty();
        assertThat(registrationFaces.summary(s.getId()).attendanceMode()).isEqualTo("FACE");
    }

    @Test void minorFaceApprovalIsBlockedEvenAfterAllGuardianChecks() {
        var s=student(); profiles.register(s,input(true,"guardian@example.test"),true,true);
        em.flush(); pendingFaceMetadata(s);
        var admin=new Teacher(); admin.setStaffNumber("A-"+UUID.randomUUID());
        admin.setEmail(UUID.randomUUID()+"@admin.test"); admin.setName("Admin"); admin.setRole("ADMIN");
        admin=teachers.saveAndFlush(admin);
        var g=guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow();
        g.verify(StudentSignupProfiles.GUARDIAN_NOTICE);
        g.confirmRelationship(admin.getId(),"IN_PERSON"); em.flush();
        UUID adminId=admin.getId();
        assertThatThrownBy(() -> studentService.approveStudent(s.getId(),adminId,true))
                .hasMessageContaining("Switch to manual attendance");
        em.clear();
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
        assertThat(registrationFaces.summary(s.getId()).faceReviewState()).isEqualTo("PENDING");
    }

    @Test void switchingToManualAllowsAddingMinorDobWithoutGrantingFaceConsent() {
        var s=student(); pendingFaceMetadata(s);
        registrationFaces.useManual(s.getId()); em.flush();
        var result=profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input(true,"guardian@example.test")));
        assertThat(result.dateOfBirth()).isEqualTo(input(true,null).dateOfBirth());
        assertThat(result.guardians().getFirst().emailVerifiedAt()).isNull();
        assertThat(students.findById(s.getId()).orElseThrow().isConsentGiven()).isFalse();
        assertThat(registrationFaces.summary(s.getId()).attendanceMode()).isEqualTo("MANUAL");
    }

    @Test void adultDobCanStillBeAddedToPendingFaceRegistration() {
        var s=student(); pendingFaceMetadata(s);
        var result=profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input(false,null)));
        assertThat(result.dateOfBirth()).isEqualTo(input(false,null).dateOfBirth());
        assertThat(registrationFaces.summary(s.getId()).attendanceMode()).isEqualTo("FACE");
    }

    @Test void legacyFaceConsentAlsoBlocksAddingMinorDobWithoutARegistrationFaceRow() {
        var s=student(); s.setConsentGiven(true); students.saveAndFlush(s);
        assertThatThrownBy(() -> profiles.update(s.getId(),
                new UpdateSelfProfileRequest(s.getVersion(),input(true,"guardian@example.test"))))
                .hasMessageContaining("Switch to manual attendance");
        assertThat(s.getDateOfBirth()).isNull();
    }

    StudentProfileInput withGuardians(StudentProfileInput profile, List<StudentProfileInput.GuardianInput> list) {
        return new StudentProfileInput(profile.dateOfBirth(),profile.schoolName(),profile.address(),profile.phone(),profile.contactEmail(),list);
    }
    @Test void oneToThreeCompleteGuardiansAndDistinctStudentEmailAreRequired() {
        var base=input(false,"main@example.test");var valid=base.guardians().getFirst();
        for(var list:List.of(List.<StudentProfileInput.GuardianInput>of(),java.util.Collections.nCopies(4,valid)))
            assertThatThrownBy(() -> profiles.validateContacts(withGuardians(base,list),"student@example.test"))
                    .hasMessageContaining("one and three");
        for(var bad:List.of(new StudentProfileInput.GuardianInput("","Parent","g@example.test","021000000"),
                new StudentProfileInput.GuardianInput("Name","","g@example.test","021000000"),
                new StudentProfileInput.GuardianInput("Name","Parent","g@example.test","123"),
                new StudentProfileInput.GuardianInput("Name","Parent","g@example.test","1234567890123456"),
                new StudentProfileInput.GuardianInput("Name","Parent","bad-email","021000000")))
            assertThatThrownBy(() -> profiles.validateContacts(withGuardians(base,List.of(valid,bad)),"student@example.test"))
                    .hasMessageContaining("Each guardian");
        var contact=new StudentProfileInput(base.dateOfBirth(),"","","","MAIN@example.test",base.guardians());
        assertThatThrownBy(() -> profiles.validateContacts(contact,"student@example.test")).hasMessageContaining("must differ");
        assertThatCode(() -> profiles.validateContacts(withGuardians(base,java.util.Collections.nCopies(3,valid)),"student@example.test"))
                .doesNotThrowAnyException();
    }
    @Test void secondaryEditsPreserveMainProofWhileEachMainFieldChangeRotatesRevision() {
        var s=student();var base=input(true,"main@example.test");var main=base.guardians().getFirst();
        var second=new StudentProfileInput.GuardianInput("Other","Aunt","other@example.test","021111111");
        profiles.register(s,withGuardians(base,List.of(main,second)),false,true);em.flush();
        var row=guardians.findByStudentIdAndPosition(s.getId(),(short)1).orElseThrow();row.verify(StudentSignupProfiles.GUARDIAN_NOTICE);em.flush();
        var revision=row.getRevision();
        var changed=new StudentProfileInput.GuardianInput("Other New","Aunt","other@example.test","021111111");
        var response=profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),withGuardians(base,List.of(main,changed))));
        assertThat(response.guardians().getFirst().revision()).isEqualTo(revision);
        assertThat(response.guardians().getFirst().emailVerifiedAt()).isNotNull();
        assertThat(response.guardians().get(1).revision()).isNull();
        for(var next:List.of(new StudentProfileInput.GuardianInput("New Name","Parent","main@example.test","021000000"),
                new StudentProfileInput.GuardianInput("New Name","Guardian","main@example.test","021000000"),
                new StudentProfileInput.GuardianInput("New Name","Guardian","new@example.test","021000000"),
                new StudentProfileInput.GuardianInput("New Name","Guardian","new@example.test","021999999"))) {
            response=profiles.update(s.getId(),new UpdateSelfProfileRequest(response.version(),withGuardians(base,List.of(next,changed))));
            assertThat(response.guardians().getFirst().revision()).isNotEqualTo(revision);
            assertThat(response.guardians().getFirst().emailVerifiedAt()).isNull();revision=response.guardians().getFirst().revision();
        }
    }
    @Test void approvedStudentCanOnlyCompleteMissingGuardianNamesAndRelationships() {
        var s=student();s.setApprovalStatus("APPROVED");s.setDateOfBirth(input(false,null).dateOfBirth());students.saveAndFlush(s);
        var g=new StudentGuardian(s.getId(),1);g.replace(null,null,"parent@example.test","021000000");guardians.saveAndFlush(g);
        assertThat(profiles.read(s.getId()).guardians().getFirst().needsCompletion()).isTrue();
        var saved=profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input(false,null)));
        assertThat(saved.guardians().getFirst().needsCompletion()).isFalse();
        assertThatThrownBy(() -> profiles.update(s.getId(),new UpdateSelfProfileRequest(saved.version(),input(false,"different@example.test"))))
                .hasMessageContaining("Contact an administrator to change your guardian details.");
    }
    @Test void adultApprovalNeverRequiresAnyGuardianIncludingWhenNoneIsRecorded() {
        var adult=student();adult.setSignupChecksRequired(true);adult.setDateOfBirth(LocalDate.now(ZoneId.of("Pacific/Auckland")).minusYears(18));
        students.saveAndFlush(adult);
        assertThatCode(() -> profiles.requireApproval(adult)).doesNotThrowAnyException();
        profiles.register(adult,input(false,"unverified@example.test"),false,true);em.flush();
        assertThatCode(() -> profiles.requireApproval(adult)).doesNotThrowAnyException();
    }
    @Test void missingFutureDobAndMinorFaceConsentAreRejected() {
        var base=input(true,null);
        assertThatThrownBy(() -> profiles.validateRegistration(new StudentProfileInput(null,"","","","",base.guardians()),"MANUAL",false))
                .hasMessageContaining("date of birth");
        assertThatThrownBy(() -> profiles.validateRegistration(new StudentProfileInput(LocalDate.now().plusDays(2),"","","","",base.guardians()),"MANUAL",false))
                .hasMessageContaining("date of birth");
        assertThatThrownBy(() -> profiles.validateRegistration(base,"MANUAL",true)).hasMessageContaining("adult volunteer");
        assertThatThrownBy(() -> profiles.validateRegistration(base,null,false)).hasMessageContaining("adult volunteer");
    }
}
