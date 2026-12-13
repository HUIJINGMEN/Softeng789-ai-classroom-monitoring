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
    "app.vision.minor-face-enabled=false",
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

    SignupApproval decision() {
        String code=UUID.randomUUID().toString();
        var course=new Course(); course.setCode(code); course.setName("Sample"); em.persist(course);
        var offering=new CourseOffering(); offering.setCourse(course); offering.setOfferingCode(code);
        offering.setAcademicTerm("2026"); em.persist(offering); em.flush();
        return new SignupApproval(true,StudentLevel.LEVEL_1,List.of(offering.getId()),"PHONE",false);
    }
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
        contacts.confirm(new StudentSignupController.Confirmation(token,true,StudentSignupProfiles.GUARDIAN_NOTICE,null,false,true,"terms-v1","privacy-v1",null)); em.flush();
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
        contacts.confirm(new StudentSignupController.Confirmation(token,true,StudentSignupProfiles.GUARDIAN_NOTICE,null,false,true,"terms-v1","privacy-v1",null)); em.flush();
        assertThat(guardians.findByStudentIdAndPosition(one.getId(), (short) 1).orElseThrow().getEmailVerifiedAt()).isNotNull();
        assertThat(guardians.findByStudentIdAndPosition(two.getId(), (short) 1).orElseThrow().getEmailVerifiedAt()).isNull();
    }
    @Test void changedGuardianInvalidatesOldProofWithoutTransferringConsent() {
        var s=student(); String old=UUID.randomUUID()+"@guardian.test";
        profiles.register(s,input(true,old),true,true); em.flush();
        String token=deliver(s,AccountLinkPurpose.GUARDIAN_VERIFICATION,old);
        profiles.update(s.getId(),acceptedUpdate(s.getVersion(),input(true,UUID.randomUUID()+"@guardian.test")));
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
        profiles.update(s.getId(),acceptedUpdate(version,first));
        assertThatThrownBy(() -> profiles.update(s.getId(),acceptedUpdate(version,input(false,null))))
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
        studentService.approveStudent(s.getId(),UUID.randomUUID(),decision());
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
    }
    @Test void adultSelfSignupWithoutGuardianCanStillBeApprovedWithoutEmailVerification() {
        var s=student(); profiles.register(s,input(false,null),false,true); em.flush();
        studentService.approveStudent(s.getId(),UUID.randomUUID(),decision());
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
    }
    @Test void unverifiedGuardianBlocksApprovalWithConflict() {
        var s=student(); profiles.register(s,input(true,UUID.randomUUID()+"@guardian.test"),false,true); em.flush();
        assertThatThrownBy(() -> studentService.approveStudent(s.getId(),UUID.randomUUID(),decision()))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                    error -> assertThat(error.getStatusCode().value()).isEqualTo(409));
    }
    @Test void sameStudentAndGuardianEmailIsRejectedCaseInsensitively() {
        var s=student();
        assertThatThrownBy(() -> profiles.register(s,input(true," "+s.getUniversityEmail().toUpperCase()+" "),false,true))
                .hasMessageContaining("must differ");
    }
    @Test void oldDateOfBirthCannotBeChangedToBypassGuardianRequirement() {
        var s=student(); profiles.register(s,input(true,UUID.randomUUID()+"@guardian.test"),false,true); em.flush();
        assertThatThrownBy(() -> profiles.update(s.getId(),acceptedUpdate(s.getVersion(),input(false,null))))
                .hasMessageContaining("date of birth");
    }
    @Test void staleGuardianReviewCannotApproveReplacementContact() {
        var s=student(); profiles.register(s,input(true,UUID.randomUUID()+"@guardian.test"),false,true); em.flush();
        var old=guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow().getRevision();
        profiles.update(s.getId(),acceptedUpdate(s.getVersion(),input(true,UUID.randomUUID()+"@guardian.test")));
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
                acceptedUpdate(oldVersion,input(true,"guardian@example.test"))))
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
        assertThatThrownBy(() -> profiles.requireApproval(s))
                .hasMessageContaining("Switch to manual attendance");
        em.clear();
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
        assertThat(registrationFaces.summary(s.getId()).faceReviewState()).isEqualTo("PENDING");
    }

    @Test void switchingToManualAllowsAddingMinorDobWithoutGrantingFaceConsent() {
        var s=student(); pendingFaceMetadata(s);
        registrationFaces.useManual(s.getId()); em.flush();
        var result=profiles.update(s.getId(),acceptedUpdate(s.getVersion(),input(true,"guardian@example.test")));
        assertThat(result.dateOfBirth()).isEqualTo(input(true,null).dateOfBirth());
        assertThat(result.guardians().getFirst().emailVerifiedAt()).isNull();
        assertThat(students.findById(s.getId()).orElseThrow().isConsentGiven()).isFalse();
        assertThat(registrationFaces.summary(s.getId()).attendanceMode()).isEqualTo("MANUAL");
    }

    @Test void adultDobCanStillBeAddedToPendingFaceRegistration() {
        var s=student(); pendingFaceMetadata(s);
        var result=profiles.update(s.getId(),acceptedUpdate(s.getVersion(),input(false,null)));
        assertThat(result.dateOfBirth()).isEqualTo(input(false,null).dateOfBirth());
        assertThat(registrationFaces.summary(s.getId()).attendanceMode()).isEqualTo("FACE");
    }

    @Test void legacyFaceConsentAlsoBlocksAddingMinorDobWithoutARegistrationFaceRow() {
        var s=student(); s.setConsentGiven(true); students.saveAndFlush(s);
        assertThatThrownBy(() -> profiles.update(s.getId(),
                acceptedUpdate(s.getVersion(),input(true,"guardian@example.test"))))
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
    UpdateSelfProfileRequest acceptedUpdate(Long version, StudentProfileInput input) {
        return new UpdateSelfProfileRequest(version,input,true,"registration-guardian-contact-v1");
    }
    StudentProfileInput approvedInput(LocalDate birth, List<StudentProfileInput.GuardianInput> contacts) {
        return new StudentProfileInput(birth,"Updated school",null,null,null,contacts);
    }
    Student approved() {
        var s=student(); s.setApprovalStatus("APPROVED"); return students.saveAndFlush(s);
    }
    @Test void approvedWithoutDobOrGuardiansCanAddMainAndSaveWithNullDob() {
        var s=approved();var contacts=input(false,null).guardians();
        var result=profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(null,contacts)));
        assertThat(result.dateOfBirth()).isNull();
        assertThat(result.schoolName()).isEqualTo("Updated school");
        assertThat(result.guardians()).hasSize(1);
        assertThat(s.getRegistrationContactPolicyVersion()).isEqualTo("registration-guardian-contact-v1");
        assertThat(s.getRegistrationContactPolicyAcceptedAt()).isNotNull();
        result=profiles.update(s.getId(),new UpdateSelfProfileRequest(result.version(),approvedInput(null,contacts)));
        assertThat(result.dateOfBirth()).isNull();
    }
    @Test void approvedCanSetDobOnceButCannotChangeOrClearIt() {
        var s=approved();var contacts=input(false,null).guardians();var birth=LocalDate.of(2000,1,1);
        var result=profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(birth,contacts)));
        assertThat(result.dateOfBirth()).isEqualTo(birth);
        for(var next:java.util.Arrays.asList(null,birth.plusDays(1)))
            assertThatThrownBy(() -> profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(next,contacts))))
                    .hasMessageContaining("correct your date of birth");
    }
    @Test void approvedCanRepairMigratedGuardianSharingLoginEmail() {
        var s=approved();insertMigratedGuardian(s,1,s.getUniversityEmail());
        var result=profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(null,input(false,null).guardians())));
        assertThat(result.guardians().getFirst().email()).isEqualTo("parent@example.test");
        assertThat(result.guardians().getFirst().needsCompletion()).isFalse();
    }
    @Test void mainEmailClearsAllButRecordedIdentityChangeClearsOnlyRelationship() {
        for(var status:List.of("APPROVED","PENDING")) {
            var s=student();profiles.register(s,input(true,null),true,true);s.setApprovalStatus(status);em.flush();
            var row=guardians.findByStudentIdAndPosition(s.getId(),(short)1).orElseThrow();
            row.verify(StudentSignupProfiles.GUARDIAN_NOTICE);row.confirmRelationship(UUID.randomUUID(),"IN_PERSON");em.flush();em.refresh(row);
            var revision=row.getRevision();var verified=row.getEmailVerifiedAt();var permission=row.getSignupConsentedAt();
            for(var next:List.of(
                    new StudentProfileInput.GuardianInput("New name","Parent","parent@example.test","021000000"),
                    new StudentProfileInput.GuardianInput("New name","Aunt","parent@example.test","021000000"))) {
                var result=profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),withGuardians(input(true,null),List.of(next))));
                assertThat(row.getRevision()).isNotEqualTo(revision);revision=row.getRevision();
                assertThat(row.getEmailVerifiedAt()).isEqualTo(verified);
                assertThat(row.getSignupConsentedAt()).isEqualTo(permission);
                assertThat(row.getNoticeVersion()).isEqualTo(StudentSignupProfiles.GUARDIAN_NOTICE);
                assertThat(row.getRelationshipConfirmedAt()).isNull();
                assertThat(row.getRelationshipConfirmedBy()).isNull();
                assertThat(row.getVerificationMethod()).isNull();
                row.confirmRelationship(UUID.randomUUID(),"IN_PERSON");em.flush();em.refresh(row);
            }
            profiles.update(s.getId(),acceptedUpdate(s.getVersion(),input(true,"new@example.test")));
            assertThat(row.getRevision()).isNotEqualTo(revision);
            assertThat(row.getEmailVerifiedAt()).isNull();assertThat(row.getSignupConsentedAt()).isNull();
            assertThat(row.getNoticeVersion()).isNull();assertThat(row.getRelationshipConfirmedAt()).isNull();
            assertThat(row.getRelationshipConfirmedBy()).isNull();assertThat(row.getVerificationMethod()).isNull();
        }
    }
    @Test void blankCompletionAndPhoneEditPreserveAllMainStatesAndRevision() {
        var s=approved();var row=new StudentGuardian(s.getId(),1);
        row.replace(null,null,"parent@example.test","021000000");row.verify(StudentSignupProfiles.GUARDIAN_NOTICE);
        var admin=UUID.randomUUID();row.confirmRelationship(admin,"IN_PERSON");guardians.saveAndFlush(row);em.refresh(row);
        var revision=row.getRevision();var verified=row.getEmailVerifiedAt();var permission=row.getSignupConsentedAt();
        var confirmed=row.getRelationshipConfirmedAt();
        profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),approvedInput(null,input(false,null).guardians())));
        var next=new StudentProfileInput.GuardianInput("Sample Guardian","Parent","PARENT@example.test","022000000");
        profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),approvedInput(null,List.of(next))));
        assertThat(row.getRevision()).isEqualTo(revision);assertThat(row.getEmailVerifiedAt()).isEqualTo(verified);
        assertThat(row.getSignupConsentedAt()).isEqualTo(permission);assertThat(row.getRelationshipConfirmedAt()).isEqualTo(confirmed);
        assertThat(row.getRelationshipConfirmedBy()).isEqualTo(admin);assertThat(row.getVerificationMethod()).isEqualTo("IN_PERSON");
    }
    @Test void secondaryAddEditRemovalAndShiftNeverTouchMainState() {
        var s=approved();var main=input(false,null).guardians().getFirst();
        profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(null,List.of(main))));
        var row=guardians.findByStudentIdAndPosition(s.getId(),(short)1).orElseThrow();
        row.verify(StudentSignupProfiles.GUARDIAN_NOTICE);row.confirmRelationship(UUID.randomUUID(),"IN_PERSON");em.flush();em.refresh(row);
        var revision=row.getRevision();var verified=row.getEmailVerifiedAt();var confirmed=row.getRelationshipConfirmedAt();
        var second=new StudentProfileInput.GuardianInput("Other","Aunt","second@example.test","021111111");
        var third=new StudentProfileInput.GuardianInput("Third","Uncle","third@example.test","021111112");
        profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(null,List.of(main,second,third))));
        var edited=new StudentProfileInput.GuardianInput("Edited","Family","changed@example.test","021111113");
        profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(null,List.of(main,edited,third))));
        profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),approvedInput(null,List.of(main,third))));
        assertThat(profiles.read(s.getId()).guardians().get(1).email()).isEqualTo(third.email());
        profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),approvedInput(null,List.of(main))));
        assertThat(row.getRevision()).isEqualTo(revision);assertThat(row.getEmailVerifiedAt()).isEqualTo(verified);
        assertThat(row.getRelationshipConfirmedAt()).isEqualTo(confirmed);
        assertThat(row.getSignupConsentedAt()).isNotNull();
    }
    @Test void cannotRemoveMainGuardianOrSaveIncompleteOne() {
        var s=approved();profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(null,input(false,null).guardians())));
        assertThatThrownBy(() -> profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),approvedInput(null,List.of()))))
                .hasMessageContaining("one and three");
        assertThatThrownBy(() -> profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),
                approvedInput(null,List.of(new StudentProfileInput.GuardianInput("","","",""))))))
                .hasMessageContaining("Each guardian");
        assertThat(profiles.read(s.getId()).guardians()).hasSize(1);
    }
    @Test void addingOrChangingEmailRequiresCurrentPolicyForBothStatuses() {
        for(var status:List.of("APPROVED","PENDING")) {
            var s=student();s.setApprovalStatus(status);em.flush();var value=input(true,null);
            for(var request:List.of(new UpdateSelfProfileRequest(s.getVersion(),value),
                    new UpdateSelfProfileRequest(s.getVersion(),value,true,"old-version")))
                assertThatThrownBy(() -> profiles.update(s.getId(),request)).hasMessageContaining("accept the current contact");
            profiles.update(s.getId(),acceptedUpdate(s.getVersion(),value));
            assertThatThrownBy(() -> profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input(true,"changed@example.test"))))
                    .hasMessageContaining("accept the current contact");
            var second=new StudentProfileInput.GuardianInput("Second","Aunt","second@example.test","021000000");
            assertThatThrownBy(() -> profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),
                    withGuardians(value,List.of(value.guardians().getFirst(),second))))).hasMessageContaining("accept the current contact");
        }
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
    @Test void approvedFirstMinorDobIsBlockedByEitherFaceMetadataOrExistingFaceConsent() {
        for(boolean consentOnly:List.of(false,true)) {
            var s=approved();
            if(consentOnly) { s.setConsentGiven(true);students.saveAndFlush(s); }
            else pendingFaceMetadata(s);
            var version=s.getVersion();var id=s.getId();
            assertThatThrownBy(() -> profiles.update(id,acceptedUpdate(version,input(true,"guardian@example.test"))))
                    .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,error -> {
                        assertThat(error.getStatusCode().value()).isEqualTo(400);
                        assertThat(error.getReason()).contains("Use manual attendance and withdraw face-data consent");
                    });
            em.clear();
            var stored=students.findById(id).orElseThrow();
            assertThat(stored.getDateOfBirth()).isNull();
            assertThat(stored.getVersion()).isEqualTo(version);
            assertThat(stored.getApprovalStatus()).isEqualTo("APPROVED");
            assertThat(stored.isConsentGiven()).isEqualTo(consentOnly);
            assertThat(stored.getRegistrationContactPolicyAcceptedAt()).isNull();
            assertThat(guardians.findByStudentIdOrderByPosition(id)).isEmpty();
            if(!consentOnly) assertThat(registrationFaces.summary(id).attendanceMode()).isEqualTo("FACE");
        }
    }
    @Test void approvedFaceStudentMayLeaveUnknownDobNullOrSetAdultDob() {
        var s=approved();pendingFaceMetadata(s);
        // AuthService applies request consent after saving registration metadata.
        s.setConsentGiven(true);students.saveAndFlush(s);
        var contacts=input(false,null).guardians();
        var result=profiles.update(s.getId(),acceptedUpdate(s.getVersion(),approvedInput(null,contacts)));
        assertThat(result.dateOfBirth()).isNull();
        result=profiles.update(s.getId(),new UpdateSelfProfileRequest(result.version(),input(false,null)));
        assertThat(result.dateOfBirth()).isEqualTo(input(false,null).dateOfBirth());
        assertThat(s.isConsentGiven()).isTrue();
        assertThat(registrationFaces.summary(s.getId()).attendanceMode()).isEqualTo("FACE");
    }
    @Test void approvedManualStudentMaySetFirstMinorDobWithoutFaceConsent() {
        var s=approved(); // A staff-created manual account has no registration-face row or face consent.
        var result=profiles.update(s.getId(),acceptedUpdate(s.getVersion(),input(true,"guardian@example.test")));
        assertThat(result.dateOfBirth()).isEqualTo(input(true,null).dateOfBirth());
        assertThat(s.getApprovalStatus()).isEqualTo("APPROVED");
        assertThat(s.isConsentGiven()).isFalse();
        assertThat(registrationFaces.summary(s.getId()).attendanceMode()).isEqualTo("MANUAL");
    }
    void insertMigratedGuardian(Student student, int position, String email) {
        em.flush();
        // The exact V13 copy shape: omitted name, relationship and revision are NULL.
        // Do not call replace() to construct this fixture.
        em.createNativeQuery("insert into student_guardians (id,student_id,position,email,phone,version) values (?1,?2,?3,?4,?5,0)")
                .setParameter(1,UUID.randomUUID()).setParameter(2,student.getId()).setParameter(3,position)
                .setParameter(4,email).setParameter(5,"021000000").executeUpdate();
        em.clear();
    }
    Teacher guardianAdmin() {
        var admin=new Teacher();var unique=UUID.randomUUID().toString();
        admin.setStaffNumber(unique);admin.setEmail(unique+"@admin.test");admin.setName("Test Admin");admin.setRole("ADMIN");
        return teachers.saveAndFlush(admin);
    }
    @Test void completingV13MainGuardianWithSameEmailEnablesVerificationAndConfirmation() {
        for(var status:List.of("PENDING","APPROVED")) {
            var s=student();s.setApprovalStatus(status);s.setSignupChecksRequired(true);students.saveAndFlush(s);
            String email=UUID.randomUUID()+"@guardian.test";
            insertMigratedGuardian(s,1,email);
            insertMigratedGuardian(s,2,UUID.randomUUID()+"@guardian.test");
            var rows=guardians.findByStudentIdOrderByPosition(s.getId());
            assertThat(rows).allSatisfy(row -> {
                assertThat(row.getName()).isNull();assertThat(row.getRelationship()).isNull();
                assertThat(row.getRevision()).isNull();assertThat(row.needsCompletion()).isTrue();
            });
            var main=input(true,email).guardians().getFirst();
            var second=new StudentProfileInput.GuardianInput("Second Guardian","Aunt",rows.get(1).getEmail(),"021000000");
            var value=withGuardians(input(true,email),List.of(main,second));
            var saved=profiles.update(s.getId(),new UpdateSelfProfileRequest(profiles.read(s.getId()).version(),value));
            assertThat(saved.guardians().getFirst().needsCompletion()).isFalse();
            assertThat(saved.guardians().getFirst().revision()).isNotNull();
            assertThat(saved.guardians().get(1).revision()).isNull();
            var revision=saved.guardians().getFirst().revision();
            String token=deliver(s,AccountLinkPurpose.GUARDIAN_VERIFICATION,email);
            assertThat(proofs.inspect(token).studentName()).isEqualTo("Sample Student");
            contacts.confirm(new StudentSignupController.Confirmation(token,true,StudentSignupProfiles.GUARDIAN_NOTICE,null,false,true,"terms-v1","privacy-v1",null));em.flush();
            var admin=guardianAdmin();
            profiles.confirmGuardian(s.getId(),admin.getId(),revision,"IN_PERSON");
            // Compare persisted audit timestamps at the database's precision.
            var confirmed=profiles.read(s.getId());
            var guardian=confirmed.guardians().getFirst();
            assertThat(guardian.emailVerifiedAt()).isNotNull();
            assertThat(guardian.signupConsentedAt()).isNotNull();
            assertThat(guardian.relationshipConfirmedAt()).isNotNull();
            assertThat(guardian.revision()).isEqualTo(revision);
            assertThatCode(() -> profiles.requireApproval(students.findById(s.getId()).orElseThrow())).doesNotThrowAnyException();
            var again=profiles.update(s.getId(),new UpdateSelfProfileRequest(confirmed.version(),value));
            assertThat(again.guardians().getFirst().revision()).isEqualTo(revision);
            assertThat(again.guardians().getFirst().relationshipConfirmedAt()).isEqualTo(guardian.relationshipConfirmedAt());
        }
    }
    @Test void initializingMissingRevisionPreservesChecksForBlankAndAlreadyCompletedRows() {
        for(boolean alreadyComplete:List.of(false,true)) {
            var s=approved();String email=UUID.randomUUID()+"@guardian.test";
            insertMigratedGuardian(s,1,email);
            if(alreadyComplete) {
                em.createNativeQuery("update student_guardians set name='Sample Guardian',relationship='Parent' where student_id=?1")
                        .setParameter(1,s.getId()).executeUpdate();
                em.clear();
            }
            var row=guardians.findByStudentIdAndPosition(s.getId(),(short)1).orElseThrow();
            assertThat(row.getRevision()).isNull();
            var admin=guardianAdmin();row.verify(StudentSignupProfiles.GUARDIAN_NOTICE);row.confirmRelationship(admin.getId(),"IN_PERSON");
            guardians.saveAndFlush(row);em.refresh(row);
            var verified=row.getEmailVerifiedAt();var permitted=row.getSignupConsentedAt();var confirmed=row.getRelationshipConfirmedAt();
            var value=approvedInput(null,input(false,email).guardians());
            var saved=profiles.update(s.getId(),new UpdateSelfProfileRequest(profiles.read(s.getId()).version(),value));
            assertThat(saved.guardians().getFirst().revision()).isNotNull();
            assertThat(row.getEmailVerifiedAt()).isEqualTo(verified);assertThat(row.getSignupConsentedAt()).isEqualTo(permitted);
            assertThat(row.getRelationshipConfirmedAt()).isEqualTo(confirmed);
            assertThat(row.getNoticeVersion()).isEqualTo(StudentSignupProfiles.GUARDIAN_NOTICE);
            assertThat(row.getRelationshipConfirmedBy()).isEqualTo(admin.getId());
            assertThat(row.getVerificationMethod()).isEqualTo("IN_PERSON");
        }
    }
}
