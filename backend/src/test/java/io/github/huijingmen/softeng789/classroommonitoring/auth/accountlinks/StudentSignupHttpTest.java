package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.dto.*;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import jakarta.servlet.http.Cookie;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.*;
import tools.jackson.databind.ObjectMapper;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={
    "app.vision.minor-face-enabled=false",
    "spring.datasource.url=jdbc:h2:mem:signup-http-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver","spring.datasource.username=sa",
    "spring.datasource.password=","spring.jpa.hibernate.ddl-auto=create-drop"})
@ActiveProfiles("postgres") @AutoConfigureMockMvc @Import(AccountLinkTestInbox.class)
class StudentSignupHttpTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired StudentRepository students;
    @Autowired StudentGuardianRepository guardians;
    @Autowired TeacherRepository teachers;
    @Autowired AccountLinkRepository links;
    @Autowired StudentSignupProfiles profiles;
    @Autowired StudentContactVerification contacts;
    @Autowired AccountLinkWorker worker;
    @Autowired AccountLinkTestInbox.Inbox inbox;
    @Autowired SessionAuthService sessions;
    @Autowired io.github.huijingmen.softeng789.classroommonitoring.service.AuthService registration;
    @Autowired io.github.huijingmen.softeng789.classroommonitoring.service.StudentService studentService;
    @Autowired CourseRepository courses;
    @Autowired CourseOfferingRepository offerings;
    @Autowired AccountLinkRequests mailRequests;
    private record Csrf(Cookie cookie, String token) {}
    Csrf csrf() throws Exception {
        var result=mvc.perform(get("/api/auth/csrf")).andExpect(status().isOk()).andReturn();
        String header=result.getResponse().getHeaders("Set-Cookie").stream().filter(s -> s.startsWith("classlens-csrf=")).findFirst().orElseThrow();
        return new Csrf(new Cookie("classlens-csrf",header.substring(15,header.indexOf(';'))),
                json.readTree(result.getResponse().getContentAsString()).get("token").asText());
    }
    Student student() {
        var s=new Student(); String unique=UUID.randomUUID().toString();
        s.setStudentNumber("TEST-"+unique); s.setUniversityEmail(unique+"@student.test");
        s.setFirstName("Sample"); s.setLastName("Student"); s.setCourse("Test");
        s.setSeat("A1"); s.setProgramme(""); s.setPasswordHash("hash"); s.setApprovalStatus("PENDING");
        s.setSignupChecksRequired(true); s=students.saveAndFlush(s);
        var input=new StudentProfileInput(LocalDate.of(2015,1,1),"School","","","",
                List.of(new StudentProfileInput.GuardianInput("Sample Guardian","Parent",unique+"@guardian.test","020000000")));
        profiles.update(s.getId(),new UpdateSelfProfileRequest(s.getVersion(),input,true,"registration-guardian-contact-v1"));
        return students.findById(s.getId()).orElseThrow();
    }
    String guardianToken(Student s) {
        contacts.request(s.getId(),AccountLinkPurpose.GUARDIAN_VERIFICATION); worker.deliverNext();
        return inbox.take(guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow().getEmail());
    }
    MvcResult confirm(String token, boolean permission) throws Exception {
        var proof=csrf();
        var body=new HashMap<String,Object>(); body.put("token",token); body.put("signupPermission",permission);
        body.put("guardianAttested",true); body.put("termsVersion","terms-v1"); body.put("privacyVersion","privacy-v1"); body.put("noticeVersion",StudentSignupProfiles.GUARDIAN_NOTICE);
        return mvc.perform(post("/api/auth/account-links/confirm-contact").cookie(proof.cookie())
                .header("X-CSRF-TOKEN",proof.token()).contentType("application/json").content(json.writeValueAsString(body))).andReturn();
    }
    @Test void guardianCanInspectAndConfirmWithoutLoginAndSeesOnlyMinimumInformation() throws Exception {
        var s=student(); String token=guardianToken(s); var proof=csrf();
        var result=mvc.perform(post("/api/auth/account-links/inspect").cookie(proof.cookie()).header("X-CSRF-TOKEN",proof.token())
                .contentType("application/json").content(json.writeValueAsString(Map.of("token",token))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.studentName").value("Sample Student"))
                .andExpect(jsonPath("$.email").doesNotExist()).andReturn();
        String body=result.getResponse().getContentAsString();
        assertThat(body).doesNotContain(s.getUniversityEmail(),s.getStudentNumber(),"guardian.test","020000000",s.getId().toString());
        assertThat(confirm(token,true).getResponse().getStatus()).isEqualTo(204);
        var g=guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow();
        assertThat(g.getEmailVerifiedAt()).isNotNull();
        assertThat(g.getSignupConsentedAt()).isNotNull();
        assertThat(g.getRelationshipConfirmedAt()).isNull();
        assertThat(students.findById(s.getId()).orElseThrow().isConsentGiven()).isFalse();
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
    }
    @Test void unknownExpiredUsedAndMissingProofsHaveSameErrorAndConsentIsExplicit() throws Exception {
        var s=student(); String token=guardianToken(s);
        assertThat(confirm(token,false).getResponse().getStatus()).isEqualTo(400);
        assertThat(guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow().getEmailVerifiedAt()).isNull();
        assertThat(confirm(token,true).getResponse().getStatus()).isEqualTo(204);
        var used=confirm(token,true);
        var unknown=confirm("x".repeat(43),true);
        var missing=confirm(null,true);
        var other=student(); String expired=guardianToken(other);
        var link=links.findByCredentialDigest(AccountLinkSecrets.digest(expired)).orElseThrow();
        link.dispatch(link.getCredentialDigest(),link.getAccountId(),link.getAccountRole(),link.getPasswordFingerprint(),Instant.now().minusSeconds(3600));
        links.saveAndFlush(link);
        var expiredResult=confirm(expired,true);
        String expected=json.readTree(used.getResponse().getContentAsString()).path("detail").asText();
        assertThat(expected).contains("invalid, expired or already used");
        for (var result:List.of(used,unknown,missing,expiredResult)) {
            assertThat(result.getResponse().getStatus()).isEqualTo(400);
            assertThat(json.readTree(result.getResponse().getContentAsString()).path("detail").asText()).isEqualTo(expected);
        }
    }
    @Test void contactConfirmationRequiresCsrfAndOtherNewRoutesRequireLogin() throws Exception {
        mvc.perform(post("/api/auth/account-links/confirm-contact").contentType("application/json").content("{}")).andExpect(status().isForbidden());
        mvc.perform(get("/api/auth/signup/profile")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/students/"+UUID.randomUUID()+"/signup-profile")).andExpect(status().isUnauthorized());
        var proof=csrf();
        mvc.perform(put("/api/auth/signup/profile").cookie(proof.cookie()).header("X-CSRF-TOKEN",proof.token())
                .contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/signup/verification").cookie(proof.cookie()).header("X-CSRF-TOKEN",proof.token())
                .contentType("application/json").content("{\"purpose\":\"GUARDIAN_VERIFICATION\"}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/students/"+UUID.randomUUID()+"/guardian-confirmation").cookie(proof.cookie())
                .header("X-CSRF-TOKEN",proof.token()).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
    }
    Cookie session(Student s) {
        return new Cookie("classlens-session",sessions.issueToken("STUDENT",s.getId(),s.getFullName(),s.getUniversityEmail(),s.getApprovalStatus()).token());
    }
    @Test void pendingStudentCanEditOnlyOwnContactProfileAndCannotReadPortalOrApproveGuardian() throws Exception {
        var one=student(); var two=student(); var cookie=session(one);
        mvc.perform(get("/api/auth/signup/profile").cookie(cookie)).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(one.getId().toString()));
        mvc.perform(get("/api/students/"+two.getId()+"/signup-profile").cookie(cookie)).andExpect(status().isForbidden());
        mvc.perform(get("/api/students/"+one.getId()).cookie(cookie)).andExpect(status().isForbidden());
        var proof=csrf();
        mvc.perform(post("/api/students/"+one.getId()+"/guardian-confirmation").cookie(cookie,proof.cookie())
                .header("X-CSRF-TOKEN",proof.token()).contentType("application/json")
                .content(json.writeValueAsString(Map.of("revision",guardians.findByStudentIdAndPosition(one.getId(), (short) 1).orElseThrow().getRevision(),
                        "method","ENROLMENT_RECORD","relationshipConfirmed",true)))).andExpect(status().isForbidden());
    }
    @Test void teacherCannotUseSelfProfileOrAdminGuardianEndpoints() throws Exception {
        var t=new Teacher(); String unique=UUID.randomUUID().toString();
        t.setStaffNumber(unique);t.setEmail(unique+"@staff.test");t.setName("Test Teacher");t.setRole("TEACHER");t=teachers.saveAndFlush(t);
        var cookie=new Cookie("classlens-session",sessions.issueToken("TEACHER",t.getId(),t.getName(),t.getEmail(),"APPROVED").token());
        mvc.perform(get("/api/auth/signup/profile").cookie(cookie)).andExpect(status().isForbidden());
        mvc.perform(get("/api/students/"+student().getId()+"/signup-profile").cookie(cookie)).andExpect(status().isForbidden());
    }

    CourseOffering offering() {
        String unique=UUID.randomUUID().toString();
        var course=new Course(); course.setCode(unique); course.setName("Signup test"); course=courses.saveAndFlush(course);
        var offering=new CourseOffering(); offering.setCourse(course); offering.setOfferingCode(unique);
        offering.setAcademicTerm("2026"); return offerings.saveAndFlush(offering);
    }
    RegisterStudentRequest registrationRequest(String number, String email, String proof, CourseOffering offering) {
        return new RegisterStudentRequest(email,
                "Sample Student "+email,
                offering.getCourse().getCode(),
                null,
                "correct-password",
                false,
                null,
                "MANUAL",
                false,
                null,
                proof,
                new StudentProfileInput(LocalDate.of(2015,1,1),"School","Address","020000000","",
                    List.of(new StudentProfileInput.GuardianInput("Sample Guardian","Parent",UUID.randomUUID()+"@guardian.test","021000000"))),
                true,
                "registration-guardian-contact-v1","terms-v1","privacy-v1");
    }
    SignupApproval decision(CourseOffering offering) {
        return new SignupApproval(true,StudentLevel.LEVEL_2,List.of(offering.getId()),"IN_PERSON",false);
    }
    @Test void realMinorSignupRetainsProfileThroughFaceFlowAndNeedsIndependentAdminConfirmation() throws Exception {
        var offering=offering();
        var request=registrationRequest("TEST-"+UUID.randomUUID(),UUID.randomUUID()+"@student.test",null,offering());
        var auth=registration.registerStudent(request,null,List.of());
        var s=students.findById(auth.id()).orElseThrow();
        assertThat(s.getDateOfBirth()).isEqualTo(LocalDate.of(2015,1,1));
        assertThat(s.isSignupChecksRequired()).isTrue();
        assertThatThrownBy(() -> profiles.requireApproval(s)).hasMessageContaining("Guardian");
        String token=guardianToken(s);
        assertThat(confirm(token,true).getResponse().getStatus()).isEqualTo(204);
        assertThatThrownBy(() -> profiles.requireApproval(s)).hasMessageContaining("independent relationship");

        var admin=new Teacher(); String unique=UUID.randomUUID().toString();
        admin.setStaffNumber(unique); admin.setEmail(unique+"@admin.test"); admin.setName("Test Admin"); admin.setRole("ADMIN");
        admin=teachers.saveAndFlush(admin);
        var cookie=new Cookie("classlens-session",sessions.issueToken("ADMIN",admin.getId(),admin.getName(),admin.getEmail(),"APPROVED").token());
        var csrf=csrf();
        mvc.perform(post("/api/students/"+s.getId()+"/guardian-confirmation").cookie(cookie,csrf.cookie())
                .header("X-CSRF-TOKEN",csrf.token()).contentType("application/json")
                .content(json.writeValueAsString(Map.of("revision",guardians.findByStudentIdAndPosition(s.getId(), (short) 1).orElseThrow().getRevision(),
                        "method","ENROLMENT_RECORD","relationshipConfirmed",true))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.guardians[0].relationshipConfirmedAt").isNotEmpty());
        studentService.approveStudent(s.getId(),admin.getId(),decision(offering));
        assertThat(students.findById(s.getId()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
        assertThat(students.findById(s.getId()).orElseThrow().isConsentGiven()).isFalse();
    }
    @Test void minorClaimRequiresBoundProofAndAllGuardianChecksBeforeApproval() throws Exception {
        var admin=staff("ADMIN");var offering=offering();
        var created=staffRegistration.create(staffRequest(offering),null,List.of(),admin.getId());
        var s=students.findById(created.studentId()).orElseThrow();
        assertThat(s.isSignupChecksRequired()).isFalse();
        var id=s.getId();
        var noProof=registrationRequest(s.getStudentNumber(),s.getUniversityEmail(),null,offering);
        assertThatThrownBy(() -> registration.registerStudent(noProof,null,List.of())).hasMessageContaining("activate");
        mailRequests.request(s.getUniversityEmail(),AccountLinkPurpose.STUDENT_REGISTRATION);worker.deliverNext();
        var request=registrationRequest(s.getStudentNumber(),s.getUniversityEmail(),inbox.take(s.getUniversityEmail()),offering);
        var auth=registration.registerStudent(request,null,List.of());
        assertThat(auth.id()).isEqualTo(id);
        assertThat(auth.approvalStatus()).isEqualTo("PENDING");
        var claimed=students.findById(id).orElseThrow();
        assertThat(claimed.getStudentNumber()).isEqualTo(created.studentNumber());
        assertThat(claimed.isSignupChecksRequired()).isTrue();
        assertThat(claimed.getEmailVerifiedAt()).isNotNull();
        mvc.perform(get("/api/auth/signup/profile").cookie(session(claimed)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.signupChecksRequired").value(true));
        assertClaimApprovalBlocked(id,admin.getId());

        String token=guardianToken(claimed);
        assertThat(confirm(token,false).getResponse().getStatus()).isEqualTo(400);
        var unverified=guardians.findByStudentIdAndPosition(id,(short)1).orElseThrow();
        assertThat(unverified.getEmailVerifiedAt()).isNull();
        assertThat(unverified.getSignupConsentedAt()).isNull();
        assertClaimApprovalBlocked(id,admin.getId());

        assertThat(confirm(token,true).getResponse().getStatus()).isEqualTo(204);
        var verified=guardians.findByStudentIdAndPosition(id,(short)1).orElseThrow();
        assertThat(verified.getEmailVerifiedAt()).isNotNull();
        assertThat(verified.getSignupConsentedAt()).isNotNull();
        assertThat(verified.getRelationshipConfirmedAt()).isNull();
        profiles.confirmGuardian(id,admin.getId(),verified.getRevision(),"IN_PERSON");
        var approved=studentService.approveStudent(id,admin.getId(),decision(offering));
        assertThat(students.findById(approved.id()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
        assertThat(approved.studentNumber()).isEqualTo(created.studentNumber());
    }
    void assertClaimApprovalBlocked(UUID studentId, UUID adminId) {
        assertThatThrownBy(() -> studentService.approveStudent(studentId,adminId,decision(offering())))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                        error -> assertThat(error.getStatusCode().value()).isEqualTo(409));
        assertThat(students.findById(studentId).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
    }
    RegisterStudentRequest claimWithBirth(RegisterStudentRequest request, LocalDate birth) {
        var profile=new StudentProfileInput(birth,null,null,null,null,request.profile().guardians());
        return new RegisterStudentRequest(request.universityEmail(),request.fullName(),request.course(),request.classOfferingIds(),
                request.password(),request.consentGiven(),request.level(),request.attendanceMode(),request.adultConfirmed(),
                request.noticeVersion(),request.emailProof(),profile,true,"registration-guardian-contact-v1","terms-v1","privacy-v1");
    }
    @Test void adultClaimRequiresDobButApprovesWithoutAnyGuardianChecks() {
        var admin=staff("ADMIN");var offering=offering();
        var created=staffRegistration.create(staffRequest(offering),null,List.of(),admin.getId());
        var s=students.findById(created.studentId()).orElseThrow();
        mailRequests.request(s.getUniversityEmail(),AccountLinkPurpose.STUDENT_REGISTRATION);worker.deliverNext();
        var request=registrationRequest(s.getStudentNumber(),s.getUniversityEmail(),inbox.take(s.getUniversityEmail()),offering);
        assertThatThrownBy(() -> registration.registerStudent(claimWithBirth(request,null),null,List.of()))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,error -> {
                    assertThat(error.getStatusCode().value()).isEqualTo(400);
                    assertThat(error.getReason()).contains("date of birth");
                });
        assertThat(students.findById(s.getId()).orElseThrow().getPasswordHash()).isNull();
        var auth=registration.registerStudent(claimWithBirth(request,LocalDate.of(2000,1,1)),null,List.of());
        assertThat(auth.approvalStatus()).isEqualTo("PENDING");
        assertThat(students.findById(s.getId()).orElseThrow().isSignupChecksRequired()).isTrue();
        var main=guardians.findByStudentIdAndPosition(s.getId(),(short)1).orElseThrow();
        assertThat(main.getEmailVerifiedAt()).isNull();assertThat(main.getSignupConsentedAt()).isNull();
        assertThat(main.getRelationshipConfirmedAt()).isNull();
        var approved=studentService.approveStudent(s.getId(),admin.getId(),decision(offering));
        assertThat(students.findById(approved.id()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
        assertThat(approved.studentNumber()).isEqualTo(created.studentNumber());
    }
    @Autowired io.github.huijingmen.softeng789.classroommonitoring.service.StaffStudentRegistrationService staffRegistration;
    @Autowired CourseEnrollmentRepository enrollments;
    Teacher staff(String role) {
        var t=new Teacher();String unique=UUID.randomUUID().toString();
        t.setStaffNumber(unique);t.setEmail(unique+"@staff.test");t.setName("Test Staff");t.setRole(role);
        return teachers.saveAndFlush(t);
    }
    Cookie session(Teacher t) {
        return new Cookie("classlens-session",sessions.issueToken(t.getRole(),t.getId(),t.getName(),t.getEmail(),"APPROVED").token());
    }
    StaffCreateStudentRequest staffRequest(CourseOffering offering) {
        return new StaffCreateStudentRequest(UUID.randomUUID()+"@student.test","Staff","Created","",List.of(offering.getId()),false,StudentLevel.LEVEL_1,
                List.of(new StudentProfileInput.GuardianInput("Staff Guardian","Parent","staff-guardian@example.test","021000000")));
    }
    @Test void staffCreationRequiresAdminAndReturnsIssuedIdWithActiveEnrollments() throws Exception {
        var offering=offering();var request=staffRequest(offering);var csrf=csrf();
        var teacher=staff("TEACHER");var admin=staff("ADMIN");
        mvc.perform(multipart("/api/staff/students")
                .file(new org.springframework.mock.web.MockMultipartFile("registration","","application/json",json.writeValueAsBytes(request)))
                .cookie(session(teacher),csrf.cookie()).header("X-CSRF-TOKEN",csrf.token())).andExpect(status().isForbidden());
        assertThatThrownBy(() -> staffRegistration.create(request,null,List.of(),teacher.getId())).hasMessageContaining("Administrator");
        var result=mvc.perform(multipart("/api/staff/students")
                .file(new org.springframework.mock.web.MockMultipartFile("registration","","application/json",json.writeValueAsBytes(request)))
                .cookie(session(admin),csrf.cookie()).header("X-CSRF-TOKEN",csrf.token()))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.approvalStatus").value("APPROVED"))
                .andExpect(jsonPath("$.studentNumber").isString()).andExpect(jsonPath("$.reviewRequired").doesNotExist()).andReturn();
        var body=json.readTree(result.getResponse().getContentAsString());
        var id=UUID.fromString(body.get("studentId").asText());
        assertThat(body.get("studentNumber").asText()).matches("[0-9]{9}");
        assertThat(enrollments.findByStudent_IdAndStatus(id,CourseEnrollment.EnrollmentStatus.ACTIVE)).hasSize(1);
        assertThatThrownBy(() -> staffRegistration.create(request,null,List.of(),admin.getId()))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        offering.setStatus("INACTIVE");offerings.saveAndFlush(offering);
        assertThatThrownBy(() -> staffRegistration.create(staffRequest(offering),null,List.of(),admin.getId()))
                .hasMessageContaining("unavailable");
    }
    @Test void removedReservationEndpointReturns404() throws Exception {
        var csrf=csrf();
        mvc.perform(post("/api/auth/student-number-reservations").cookie(csrf.cookie()).header("X-CSRF-TOKEN",csrf.token()))
                .andExpect(status().isNotFound());
    }
    @Test void concurrentApprovalsAndCreationsIssueDistinctNumbersAndPreserveExistingIds() throws Exception {
        var admin=staff("ADMIN");var offering=offering();
        var pending=new ArrayList<Student>();
        for(int i=0;i<6;i++) {
            var s=student();s.setStudentNumber(null);s.setDateOfBirth(LocalDate.of(2000,1,1));pending.add(students.saveAndFlush(s));
        }
        var start=new java.util.concurrent.CountDownLatch(1);
        try(var executor=java.util.concurrent.Executors.newFixedThreadPool(12)) {
            var results=new ArrayList<java.util.concurrent.Future<String>>();
            for(var s:pending) results.add(executor.submit(() -> {start.await();return studentService.approveStudent(s.getId(),admin.getId(),decision(offering)).studentNumber();}));
            for(int i=0;i<6;i++) results.add(executor.submit(() -> {start.await();return staffRegistration.create(staffRequest(offering),null,List.of(),admin.getId()).studentNumber();}));
            start.countDown();var numbers=new HashSet<String>();
            for(var result:results) numbers.add(result.get(40,java.util.concurrent.TimeUnit.SECONDS));
            assertThat(numbers).hasSize(12).allMatch(number -> number.matches("[0-9]{9}"));
        }
        var existing=student();existing.setSignupChecksRequired(false);students.saveAndFlush(existing);
        assertThat(studentService.approveStudent(existing.getId(),admin.getId(),decision(offering)).studentNumber()).isEqualTo(existing.getStudentNumber());
    }
    @Test void disabledMinorFaceRejectsDeferredSignupAndBiometricConsent() {
        var r=registrationRequest("unused",UUID.randomUUID()+"@student.test",null,offering());
        for (String mode:List.of("FACE_LATER","MANUAL")) {
            var invalid=new RegisterStudentRequest(r.universityEmail(),r.fullName(),r.course(),null,r.password(),true,null,
                    mode,false,GuardianFacePolicy.MINOR_LOCAL,null,r.profile(),true,r.contactPolicyVersion(),r.termsVersion(),r.privacyVersion());
            assertThatThrownBy(() -> registration.registerStudent(invalid,null,List.of()))
                    .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
    }
    @Test void minorPhotosAreRejectedBeforeRegistrationAndNewPendingProfileHasNoId() throws Exception {
        var request=registrationRequest("unused",UUID.randomUUID()+"@student.test",null,offering());
        assertThatThrownBy(() -> registration.registerStudent(request,null,List.of(new org.springframework.mock.web.MockMultipartFile("images",new byte[]{1}))))
                .hasMessageContaining("cannot submit photos");
        var auth=registration.registerStudent(request,null,List.of());
        assertThat(students.findById(auth.id()).orElseThrow().getStudentNumber()).isNull();
        var pending=students.findById(auth.id()).orElseThrow();
        mvc.perform(get("/api/auth/signup/profile").cookie(session(pending))).andExpect(status().isOk())
                .andExpect(jsonPath("$.studentNumber").isEmpty()).andExpect(jsonPath("$.guardians[0].position").value(1));
        var login=registration.login(new LoginRequest(request.universityEmail(),request.password()));
        assertThat(login.id()).isEqualTo(auth.id());assertThat(login.approvalStatus()).isEqualTo("PENDING");
    }
    @Test void approvedNullDobAndPolicyErrorsAreEnforcedAtHttpBoundary() throws Exception {
        var s=student();s.setDateOfBirth(null);s.setApprovalStatus("APPROVED");s=students.saveAndFlush(s);
        var proof=csrf();var input=new StudentProfileInput(null,"Updated school",null,null,null,
                List.of(new StudentProfileInput.GuardianInput("Guardian","Parent","new-"+UUID.randomUUID()+"@example.test","021000000")));
        var denied=new UpdateSelfProfileRequest(s.getVersion(),input);
        mvc.perform(put("/api/auth/signup/profile").cookie(session(s),proof.cookie()).header("X-CSRF-TOKEN",proof.token())
                .contentType("application/json").content(json.writeValueAsString(denied)))
                .andExpect(status().isBadRequest()).andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andExpect(jsonPath("$.detail").value("Read and accept the current contact information policy."));
        mvc.perform(put("/api/auth/signup/profile").cookie(session(s),proof.cookie()).header("X-CSRF-TOKEN",proof.token())
                .contentType("application/json").content(json.writeValueAsString(
                        new UpdateSelfProfileRequest(s.getVersion(),input,true,"registration-guardian-contact-v1"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.dateOfBirth").isEmpty())
                .andExpect(jsonPath("$.schoolName").value("Updated school"));
        mvc.perform(put("/api/auth/signup/profile").cookie(session(s),proof.cookie()).header("X-CSRF-TOKEN",proof.token())
                .contentType("application/json").content(json.writeValueAsString(denied)))
                .andExpect(status().isConflict());
    }
    @Test void staffGuardianValidationRejectsMissingIncompleteSameEmailAndOverLimit() throws Exception {
        var base=staffRequest(offering());var admin=staff("ADMIN");var proof=csrf();
        var invalid=new ArrayList<List<StudentProfileInput.GuardianInput>>();
        invalid.add(null);invalid.add(List.of());
        invalid.add(Collections.nCopies(4,base.guardians().getFirst()));
        invalid.add(List.of(new StudentProfileInput.GuardianInput("","Parent","g@example.test","021000000")));
        invalid.add(List.of(new StudentProfileInput.GuardianInput("Guardian","Parent","g@example.test","123")));
        invalid.add(List.of(new StudentProfileInput.GuardianInput("Guardian","Parent",base.universityEmail().toUpperCase(),"021000000")));
        for(var contacts:invalid) {
            var request=new StaffCreateStudentRequest(base.universityEmail(),base.firstName(),base.lastName(),base.programme(),
                    base.classOfferingIds(),false,base.level(),contacts);
            mvc.perform(multipart("/api/staff/students")
                    .file(new org.springframework.mock.web.MockMultipartFile("registration","","application/json",json.writeValueAsBytes(request)))
                    .cookie(session(admin),proof.cookie()).header("X-CSRF-TOKEN",proof.token())).andExpect(status().isBadRequest());
        }
        assertThat(students.findByUniversityEmailIgnoreCase(base.universityEmail())).isEmpty();
        var request=new StaffCreateStudentRequest(base.universityEmail(),base.firstName(),base.lastName(),base.programme(),
                base.classOfferingIds(),false,base.level(),Collections.nCopies(3,base.guardians().getFirst()));
        var created=staffRegistration.create(request,null,List.of(),admin.getId());
        assertThat(students.findById(created.studentId()).orElseThrow().isSignupChecksRequired()).isFalse();
        assertThat(guardians.findByStudentIdOrderByPosition(created.studentId())).hasSize(3).allSatisfy(row -> {
            assertThat(row.getEmailVerifiedAt()).isNull();assertThat(row.getSignupConsentedAt()).isNull();
            assertThat(row.getRelationshipConfirmedAt()).isNull();assertThat(row.getNoticeVersion()).isNull();
        });
    }
    @Test void claimReplacesStaffGuardiansAndUnchangedMainKeepsItsState() {
        for(boolean unchanged:List.of(false,true)) {
            var offering=offering();var admin=staff("ADMIN");var initial=staffRequest(offering);
            var created=staffRegistration.create(initial,null,List.of(),admin.getId());
            var s=students.findById(created.studentId()).orElseThrow();
            var main=guardians.findByStudentIdAndPosition(s.getId(),(short)1).orElseThrow();
            main.verify(StudentSignupProfiles.GUARDIAN_NOTICE);main.confirmRelationship(admin.getId(),"IN_PERSON");
            guardians.saveAndFlush(main);var revision=main.getRevision();
            mailRequests.request(s.getUniversityEmail(),AccountLinkPurpose.STUDENT_REGISTRATION);worker.deliverNext();
            var request=registrationRequest(s.getStudentNumber(),s.getUniversityEmail(),inbox.take(s.getUniversityEmail()),offering);
            var incoming=unchanged?initial.guardians():request.profile().guardians();
            var profile=new StudentProfileInput(request.profile().dateOfBirth(),null,null,null,null,incoming);
            var amended=new RegisterStudentRequest(request.universityEmail(),request.fullName(),request.course(),request.classOfferingIds(),
                    request.password(),request.consentGiven(),request.level(),request.attendanceMode(),request.adultConfirmed(),
                    request.noticeVersion(),request.emailProof(),profile,true,"registration-guardian-contact-v1","terms-v1","privacy-v1");
            var auth=registration.registerStudent(amended,null,List.of());
            assertThat(auth.approvalStatus()).isEqualTo("PENDING");
            assertThat(students.findById(s.getId()).orElseThrow().isSignupChecksRequired()).isTrue();
            var saved=guardians.findByStudentIdAndPosition(s.getId(),(short)1).orElseThrow();
            assertThat(saved.getEmail()).isEqualTo(incoming.getFirst().email());
            if(unchanged) {
                assertThat(saved.getRevision()).isEqualTo(revision);assertThat(saved.getEmailVerifiedAt()).isNotNull();
                assertThat(saved.getSignupConsentedAt()).isNotNull();assertThat(saved.getRelationshipConfirmedAt()).isNotNull();
                var approved=studentService.approveStudent(s.getId(),admin.getId(),decision(offering));
                assertThat(students.findById(approved.id()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
                assertThat(approved.studentNumber()).isEqualTo(created.studentNumber());
            } else {
                assertThat(saved.getRevision()).isNotEqualTo(revision);assertThat(saved.getEmailVerifiedAt()).isNull();
                assertThat(saved.getSignupConsentedAt()).isNull();assertThat(saved.getRelationshipConfirmedAt()).isNull();
                assertClaimApprovalBlocked(s.getId(),admin.getId());
            }
            assertThat(students.findById(s.getId()).orElseThrow().getStudentNumber()).isEqualTo(created.studentNumber());
        }
    }
    @Test void guardianMailCapIsPerStudentAcrossChangingRecipientsAndReturnsProblem429() throws Exception {
        var s=student();var proof=csrf();var birth=s.getDateOfBirth();
        try {
            for(int i=0;i<4;i++) {
                var current=profiles.read(s.getId());
                var input=new StudentProfileInput(birth,null,null,null,null,List.of(
                        new StudentProfileInput.GuardianInput("Guardian","Parent",UUID.randomUUID()+"@cap.test","021000000")));
                profiles.update(s.getId(),new UpdateSelfProfileRequest(current.version(),input,true,"registration-guardian-contact-v1"));
                var call=mvc.perform(post("/api/auth/signup/verification").cookie(session(s),proof.cookie())
                        .header("X-CSRF-TOKEN",proof.token()).contentType("application/json")
                        .content("{\"purpose\":\"GUARDIAN_VERIFICATION\"}"));
                if(i<3) call.andExpect(status().isAccepted());
                else call.andExpect(status().isTooManyRequests())
                        .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                        .andExpect(jsonPath("$.detail").value("Too many guardian verification requests. Please wait one hour and try again."));
            }
            // The separate student's budget and the student's own verification remain available.
            var other=student();contacts.request(other.getId(),AccountLinkPurpose.GUARDIAN_VERIFICATION);
            contacts.request(s.getId(),AccountLinkPurpose.STUDENT_EMAIL);
        } finally { links.deleteAll(); }
    }
    @Test void approvedFaceAccountCannotSaveFirstMinorDobThroughProfilePut() throws Exception {
        var s=student();s.setDateOfBirth(null);s.setApprovalStatus("APPROVED");s.setConsentGiven(true);
        s=students.saveAndFlush(s);var before=profiles.read(s.getId());var proof=csrf();
        var g=before.guardians().getFirst();
        var input=new StudentProfileInput(LocalDate.of(2012,1,1),"Changed school",null,null,null,
                List.of(new StudentProfileInput.GuardianInput(g.name(),g.relationship(),g.email(),g.phone())));
        mvc.perform(put("/api/auth/signup/profile").cookie(session(s),proof.cookie()).header("X-CSRF-TOKEN",proof.token())
                .contentType("application/json").content(json.writeValueAsString(new UpdateSelfProfileRequest(before.version(),input))))
                .andExpect(status().isBadRequest()).andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andExpect(jsonPath("$.detail").value("In Profile, choose 'Use manual attendance and withdraw face-data consent' before saving this date of birth."));
        var after=profiles.read(s.getId());
        assertThat(after.dateOfBirth()).isNull();assertThat(after.version()).isEqualTo(before.version());
        assertThat(after.schoolName()).isEqualTo(before.schoolName());
        assertThat(after.guardians()).isEqualTo(before.guardians());
        assertThat(students.findById(s.getId()).orElseThrow().isConsentGiven()).isTrue();
    }

    @Test void adminResolutionCanCreateAndClaimDespiteAnOtherwiseMatchingStudent() {
        var admin=staff("ADMIN");var offering=offering();var contacts=staffRequest(offering).guardians();
        String first="Resolve",last=UUID.randomUUID().toString();
        var original=staffRegistration.create(new StaffCreateStudentRequest(UUID.randomUUID()+"@student.test",
                first,last,"",List.of(offering.getId()),false,StudentLevel.LEVEL_1,contacts),null,List.of(),admin.getId());
        var existing=students.findById(original.studentId()).orElseThrow();
        existing.setDateOfBirth(LocalDate.of(2015,1,1));students.saveAndFlush(existing);
        var created=staffRegistration.create(new StaffCreateStudentRequest(UUID.randomUUID()+"@student.test",
                first,last,"",List.of(offering.getId()),false,StudentLevel.LEVEL_1,contacts),null,List.of(),admin.getId());
        var target=students.findById(created.studentId()).orElseThrow();
        mailRequests.request(target.getUniversityEmail(),AccountLinkPurpose.STUDENT_REGISTRATION);worker.deliverNext();
        var profile=new StudentProfileInput(existing.getDateOfBirth(),"","","","",contacts);
        var claim=new RegisterStudentRequest(target.getUniversityEmail(),existing.getFullName(),"",null,
                "testing-password",false,null,"MANUAL",false,null,inbox.take(target.getUniversityEmail()),
                profile,true,"registration-guardian-contact-v1","terms-v1","privacy-v1");
        var claimed=registration.registerStudent(claim,null,List.of());
        assertThat(claimed.id()).isEqualTo(target.getId());assertThat(claimed.approvalStatus()).isEqualTo("PENDING");
        assertThat(students.findById(target.getId()).orElseThrow().getStudentNumber()).isEqualTo(created.studentNumber());
        assertThat(students.findById(target.getId()).orElseThrow().isSignupChecksRequired()).isTrue();
        assertThat(students.existsById(existing.getId())).isTrue();
    }
}
