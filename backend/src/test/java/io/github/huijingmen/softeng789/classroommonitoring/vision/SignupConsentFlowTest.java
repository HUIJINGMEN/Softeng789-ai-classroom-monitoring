package io.github.huijingmen.softeng789.classroommonitoring.vision;

import tools.jackson.databind.ObjectMapper;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.*;
import java.util.concurrent.*;
import org.springframework.transaction.support.TransactionTemplate;
import io.github.huijingmen.softeng789.classroommonitoring.dto.*;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.AssistedAccountActivation;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupApproval;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:signup-consent-flow-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop",
    "app.vision.minor-face-enabled=true", "cv.provider=local",
    "cv.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
})

@ActiveProfiles("postgres")
@AutoConfigureMockMvc
@org.springframework.context.annotation.Import(AccountLinkTestInbox.class)
class SignupConsentFlowTest {
    @DynamicPropertySource static void optionalPostgres(DynamicPropertyRegistry registry) {
        String url = System.getenv("CV_TEST_DATABASE_URL");
        if (url != null && !url.isBlank()) {
            registry.add("spring.datasource.url", () -> url);
            registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
            registry.add("spring.datasource.username", () -> System.getenv().getOrDefault("CV_TEST_DATABASE_USER", "cv_test"));
            registry.add("spring.datasource.password", () -> System.getenv().getOrDefault("CV_TEST_DATABASE_PASSWORD", ""));
            registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        }
    }
    @Autowired AuthService registration;
    @Autowired AssistedAccountActivation activation;
    @Autowired StudentService studentsService;
    @Autowired RegistrationFaceService faces;
    @Autowired RegistrationFaceRepository rows;
    @Autowired FaceProfileRepository profiles;
    @Autowired StudentRepository students;
    @Autowired TeacherRepository teachers;
    @Autowired CourseRepository courses;
    @Autowired CourseOfferingRepository offerings;
    @Autowired CourseEnrollmentRepository enrollments;
    @Autowired ClassroomSessionRepository sessions;
    @Autowired AttendanceRecordRepository attendance;
    @Autowired StudentCheckInService checkins;
    @Autowired SessionAuthService auth;
    @Autowired VisionService vision;
    @Autowired ObjectMapper json;
    @Autowired MockMvc mvc;
    @MockitoBean VisionGateway gateway;
    CourseOffering offering;
    Teacher admin;
    String adminToken;
    String teacherToken;
    final byte[] image = Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
    final List<String> poses = List.of("front", "slight_left", "left", "slight_right", "right", "chin_up", "chin_down");

    @BeforeEach void setup() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        admin = new Teacher(); admin.setStaffNumber(suffix); admin.setName("Registration Admin");
        admin.setEmail(suffix + "@admin.test"); admin.setRole("ADMIN"); admin = teachers.save(admin);
        adminToken = "Bearer " + auth.issueToken("ADMIN", admin.getId(), admin.getName(), admin.getEmail(), "APPROVED").token();
        var teacher = new Teacher(); teacher.setStaffNumber("t-" + suffix); teacher.setName("Other teacher");
        teacher.setEmail(suffix + "@teacher.test"); teacher = teachers.save(teacher);
        teacherToken = "Bearer " + auth.issueToken("TEACHER", teacher.getId(), teacher.getName(), teacher.getEmail(), "APPROVED").token();
        Course course = new Course(); course.setCode(suffix); course.setName("Registration Class"); course = courses.save(course);
        offering = new CourseOffering(); offering.setCourse(course); offering.setOfferingCode(suffix);
        offering.setAcademicTerm("2026"); offering = offerings.save(offering);
        when(gateway.enabled()).thenReturn(true);
        doAnswer(call -> { if (!gateway.enabled()) throw new ResponseStatusException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "Disabled"); return null; }).when(gateway).requireEnabled();
        var response = json.createObjectNode().put("qualityPassed", true).put("modelVersion", "test-model");
        var templates = response.putArray("templates");
        for (int i = 0; i < 7; i++) { var vector = templates.addArray(); for (int j = 0; j < 128; j++) vector.add(j == 0 ? 1.0 : 0.0); }
        when(gateway.enroll(anyList())).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            return response;
        });
    }
    @Autowired SignupConsentRepository signupConsents;
    @Autowired StudentGuardianRepository guardians;
    @Autowired GuardianFaceConsentRepository grants;
    @Autowired StudentContactVerification contacts;
    @Autowired AccountLinkProofs proofs;
    @Autowired AccountLinkRequests requests;
    @Autowired AccountLinkWorker worker;
    @Autowired AccountLinkTestInbox.Inbox inbox;
    @Autowired GuardianFaceConsents guardianFaces;
    @Autowired StudentSignupProfiles signupProfiles;
    @Autowired org.springframework.transaction.PlatformTransactionManager manager;
    @Autowired jakarta.persistence.EntityManager em;
    @Autowired CaptureCheckLimiter limiter;

    RegisterStudentRequest request(boolean minor,boolean face) {
        String suffix=UUID.randomUUID().toString().replace("-","");
        return new RegisterStudentRequest(suffix+"@student.test","Signup "+suffix,null,null,"testing-password",
            face,null,face?(minor?"FACE_LATER":"FACE"):"MANUAL",!minor&&face,face?(minor?GuardianFacePolicy.MINOR_LOCAL:RegistrationFaceService.NOTICE):null,null,
            new StudentProfileInput(LocalDate.now(ZoneId.of("Pacific/Auckland")).minusYears(minor?12:22),"School","","","",
                List.of(new StudentProfileInput.GuardianInput("Guardian","Parent",suffix+"@guardian.test",
                    "0211234567"))),true,"registration-guardian-contact-v1","terms-v1","privacy-v1");
    }
    AuthResponse signup() { return registration.registerStudent(request(true,true),null,List.of()); }
    String metadata() { return "["+String.join(",",poses.stream().map(p -> "{\"pose\":\""+p+"\"}").toList())+"]"; }
    List<MultipartFile> captures() { return poses.stream().map(p -> (MultipartFile)new MockMultipartFile("images",p+".png","image/png",image)).toList(); }
    String token(UUID id) {
        contacts.request(id,AccountLinkPurpose.GUARDIAN_VERIFICATION);worker.deliverNext();
        return inbox.take(guardians.findByStudentIdAndPosition(id,(short)1).orElseThrow().getEmail());
    }
    StudentSignupController.Confirmation confirmation(String token,boolean face) {
        return new StudentSignupController.Confirmation(token,true,StudentSignupProfiles.GUARDIAN_NOTICE,
            face,false,true,"terms-v1","privacy-v1",face?GuardianFacePolicy.GUARDIAN_LOCAL:null);
    }
    void guardian(UUID id) { contacts.confirm(confirmation(token(id),true)); }
    RegistrationFaceService.Summary capture(UUID id) {
        return faces.submitCaptures(id,true,GuardianFacePolicy.MINOR_LOCAL,false,metadata(),captures());
    }
    SignupApproval decision(UUID id,boolean photos) {
        return new SignupApproval(true,StudentLevel.LEVEL_3,List.of(offering.getId()),"EMAIL_ATTESTATION",photos,
                photos?faces.review(id).photoRevision():null);
    }
    void fails(int expected,Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode().value()).isEqualTo(expected));
    }
    String path(UUID id,String endpoint) { return "/api/auth/students/"+id+"/"+endpoint; }
    String bearer(AuthResponse s) { return "Bearer "+s.token(); }

    @Test void optionsAndSelfSignupStoreAcceptanceWithoutClassesOrPhotos() throws Exception {
        mvc.perform(get("/api/auth/registration-options")).andExpect(status().isOk())
            .andExpect(jsonPath("$.termsVersion").value("terms-v1")).andExpect(jsonPath("$.privacyVersion").value("privacy-v1"))
            .andExpect(jsonPath("$.minorNoticeVersion").value("minor-face-local-v1")).andExpect(jsonPath("$.minorFaceEnabled").value(true));
        var s=signup(); var row=students.findById(s.id()).orElseThrow();
        assertThat(row.getLevel()).isEqualTo(StudentLevel.UNSET);
        assertThat(row.getApprovalStatus()).isEqualTo("PENDING");
        assertThat(enrollments.findByStudent_IdAndStatus(s.id(),CourseEnrollment.EnrollmentStatus.PENDING)).isEmpty();
        assertThat(signupConsents.findById(s.id()).orElseThrow().getAcceptedAt()).isNotNull();
        assertThat(signupConsents.findById(s.id()).orElseThrow().ownFaceActive()).isTrue();
        assertThat(faces.summary(s.id())).isEqualTo(new RegistrationFaceService.Summary("FACE_LATER","PENDING",false,"AWAITING_GUARDIAN"));
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
        assertThat(profiles.findById(s.id())).isEmpty(); verify(gateway,never()).enroll(anyList());
        var queued=studentsService.listPendingStudents().stream().filter(p -> p.id().equals(s.id())).findFirst().orElseThrow();
        assertThat(queued.faceSetup()).isEqualTo("AWAITING_GUARDIAN");
        assertThat(queued.guardianCheck().currentStep()).isEqualTo("EMAIL_PENDING");
        assertThat(queued.requestedClasses()).isEmpty();
        assertThat(json.writeValueAsString(queued)).contains("\"requestedClasses\":[]").doesNotContain("\"level\"");
    }

    @Test void pendingQueuePreservesExistingCourseRequestsAsCourseCodes() {
        var id = registration.registerStudent(request(false, false), null, List.of()).id();
        var enrollment = new CourseEnrollment();
        enrollment.setStudent(students.findById(id).orElseThrow());
        enrollment.setCourseOffering(offering);
        enrollment.setStatus(CourseEnrollment.EnrollmentStatus.PENDING);
        enrollments.saveAndFlush(enrollment);

        var queued = studentsService.listPendingStudents().stream()
                .filter(student -> id.equals(student.id())).findFirst().orElseThrow();
        assertThat(queued.requestedClasses()).containsExactly(offering.getCourse().getCode());
    }

    @Test void multipartSignupAcceptsOmittedFieldsAndMinorImagesAreNeverAnalyzed() throws Exception {
        var request=request(true,true);
        mvc.perform(multipart("/api/auth/register/student")
            .file(new MockMultipartFile("registration","","application/json",json.writeValueAsBytes(request))).with(csrf()))
            .andExpect(status().isCreated());
        var other=request(true,true);
        fails(400,() -> registration.registerStudent(other,metadata(),captures()));
        verify(gateway,never()).enroll(anyList());
    }

    @Test void verifiedClaimNeedsItsOwnGuardianFaceVisitAndReplacesTheActiveClassList() {
        var input=request(true,true);
        var student=new Student();
        student.setFirstName("Claim"); student.setLastName("Student"); student.setUniversityEmail(input.universityEmail());
        student.setSeat("A1"); student.setProgramme(""); student.setCourse("OLD"); student.setLevel(StudentLevel.LEVEL_2);
        student.setStudentNumber("ID-"+UUID.randomUUID()); student=students.saveAndFlush(student);
        var id=student.getId();
        var main=new StudentGuardian(id,1);
        var contact=input.profile().guardians().getFirst();
        main.replace(contact.name(),contact.relationship(),contact.email(),contact.phone());
        main.verify(StudentSignupProfiles.GUARDIAN_NOTICE); guardians.saveAndFlush(main);
        var old=new CourseEnrollment();old.setStudent(student);old.setCourseOffering(offering);
        old.setStatus(CourseEnrollment.EnrollmentStatus.ACTIVE); enrollments.saveAndFlush(old);
        var proof=activation.issue(admin.getId(),AssistedAccountActivation.Kind.STUDENT,id).link().split("account-link=")[1];
        var claim=new RegisterStudentRequest(input.universityEmail(),input.fullName(),null,null,input.password(),true,null,
                "FACE_LATER",false,input.noticeVersion(),proof,input.profile(),true,input.contactPolicyVersion(),
                input.termsVersion(),input.privacyVersion());
        registration.registerStudent(claim,null,List.of());
        assertThat(studentsService.getStudent(id).courseOfferingIds()).containsExactly(offering.getId());
        assertThat(studentsService.getStudent(id).level()).isEqualTo(StudentLevel.LEVEL_2);
        fails(409,() -> studentsService.approveStudent(id,admin.getId(),decision(id,false)));
        guardian(id);
        assertThat(faces.summary(id).captureAllowed()).isTrue();
        fails(409,() -> contacts.request(id,AccountLinkPurpose.GUARDIAN_VERIFICATION));
        var next=new CourseOffering();next.setCourse(offering.getCourse());next.setOfferingCode(UUID.randomUUID().toString());
        next.setAcademicTerm("2027"); next=offerings.saveAndFlush(next);
        var result=studentsService.approveStudent(id,admin.getId(),new SignupApproval(true,StudentLevel.LEVEL_3,
                List.of(next.getId()),"EMAIL_ATTESTATION",false));
        assertThat(result.courseOfferingIds()).containsExactly(next.getId());
        assertThat(result.studentNumber()).isEqualTo(student.getStudentNumber());
        assertThat(enrollments.findById(old.getId()).orElseThrow().getStatus()).isEqualTo(CourseEnrollment.EnrollmentStatus.WITHDRAWN);
    }

    @Test void missingModeAndExplicitAssignmentsAreRejectedBeforeInference() throws Exception {
        for (String key:List.of("attendanceMode","level","classOfferingIds")) {
            var body=(tools.jackson.databind.node.ObjectNode)json.valueToTree(request(true,true));
            switch(key) {
                case "level" -> body.put(key,"LEVEL_2");
                case "classOfferingIds" -> body.putArray(key).add(offering.getId().toString());
                default -> body.remove(key);
            }
            mvc.perform(multipart("/api/auth/register/student")
                    .file(new MockMultipartFile("registration","","application/json",json.writeValueAsBytes(body))).with(csrf()))
                    .andExpect(status().isBadRequest());
        }
        verify(gateway,never()).enroll(anyList());
    }

    @Test void bothAgesMayChooseManualWithoutFaceConsentOrImages() {
        for (boolean minor : List.of(true, false)) {
            var manual = request(minor, false);
            var id = registration.registerStudent(manual, null, List.of()).id();
            assertThat(faces.summary(id).attendanceMode()).isEqualTo("MANUAL");
            assertThat(signupConsents.findById(id).orElseThrow().ownFaceActive()).isFalse();
            fails(400, () -> registration.registerStudent(request(minor, false), metadata(), captures()));
            var body = (tools.jackson.databind.node.ObjectNode)json.valueToTree(request(minor, false));
            body.put("consentGiven", true);
            var invalid = json.convertValue(body, RegisterStudentRequest.class);
            fails(400, () -> registration.registerStudent(invalid, null, List.of()));
        }
        verify(gateway,never()).enrollRegistration(anyList());
        verify(gateway,never()).enroll(anyList());
    }

    @Test void disabledGatewayBlocksDeferredSignupAndCaptureWithoutWithdrawingPermission() {
        var s = signup();
        guardian(s.id());
        when(gateway.enabled()).thenReturn(false);
        fails(400, this::signup);
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
        fails(409, () -> capture(s.id()));
        when(gateway.enabled()).thenReturn(true);
        assertThat(faces.summary(s.id()).captureAllowed()).isTrue();
        verify(gateway,never()).enroll(anyList());
    }

    @Test void pendingConsentIsBoundToTheProviderAndReleaseFlag() {
        var s=signup();
        guardian(s.id());
        assertThat(faces.summary(s.id()).captureAllowed()).isTrue();
        for (var provider : List.of(new VisionProviderPolicy("cares","none"),new VisionProviderPolicy("cares","local"),
                new VisionProviderPolicy("local"), new VisionProviderPolicy("openvino"))) {
            boolean enabled=!"local".equals(provider.provider());
            var policy=new GuardianFacePolicy(em,provider,enabled);
            var signupPolicy=new SignupConsentPolicy(signupConsents,policy,em,gateway);
            assertThat(signupPolicy.offered(s.id())).isFalse();
            assertThat(signupPolicy.captureConsented(s.id())).isFalse();
        }
    }

    @Test void expiredAdultCanRecaptureOnlyWithCurrentAdultConsent() {
        var s=registration.registerStudent(request(false,true),metadata(),captures());
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
        var row=rows.findById(s.id()).orElseThrow();
        row.expiresAt=Instant.now().minusSeconds(60); rows.saveAndFlush(row);
        faces.purge();
        assertThat(faces.summary(s.id()).captureAllowed()).isTrue();
        fails(400,() -> faces.submitCaptures(s.id(),true,faces.notice(),false,metadata(),captures()));
        fails(400,() -> faces.submitCaptures(s.id(),true,GuardianFacePolicy.MINOR_LOCAL,true,metadata(),captures()));
        var result=faces.submitCaptures(s.id(),true,faces.notice(),true,metadata(),captures());
        assertThat(result.captureAllowed()).isFalse();
        assertThat(result.faceSetup()).isEqualTo("PHOTOS_PENDING");
        studentsService.approveStudent(s.id(),admin.getId(),decision(s.id(),true));
        assertThat(vision.profile(s.id()).enrolled()).isTrue();
    }

    @Test void adultsCannotUseMinorPendingCaptureAndClosedClassesAreRefused() {
        var s=registration.registerStudent(request(false,true),metadata(),captures());
        fails(409,() -> capture(s.id()));
        offering.setStatus("ARCHIVED");offerings.saveAndFlush(offering);
        fails(409,() -> studentsService.approveStudent(s.id(),admin.getId(),decision(s.id(),false)));
        assertThat(students.findById(s.id()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
    }

    @Test void withdrawnSignupCanOnlyReconsentAfterApprovalThroughSeparate4cFlow() {
        var s=signup();guardian(s.id());faces.useManual(s.id());
        fails(409,() -> vision.consent(s.id(),new VisionService.Consent(true,false,GuardianFacePolicy.MINOR_LOCAL)));
        studentsService.approveStudent(s.id(),admin.getId(),decision(s.id(),false));
        vision.consent(s.id(),new VisionService.Consent(true,false,GuardianFacePolicy.MINOR_LOCAL));
        guardianFaces.request(s.id());worker.deliverNext();
        String email=guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow().getEmail();
        guardianFaces.confirm(inbox.take(email),true,false,GuardianFacePolicy.GUARDIAN_LOCAL);
        assertThat(vision.profile(s.id()).consentActive()).isTrue();
        assertThat(vision.profile(s.id()).enrolled()).isFalse();
        assertThat(signupConsents.findById(s.id()).orElseThrow().ownFaceActive()).isFalse();
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"level","classOfferingIds","attendanceMode"})
    void explicitlyPresentNullSignupFieldsAreRejected(String field) throws Exception {
        var body=json.valueToTree(request(true,true));
        ((tools.jackson.databind.node.ObjectNode)body).putNull(field);
        mvc.perform(multipart("/api/auth/register/student")
            .file(new MockMultipartFile("registration","","application/json",json.writeValueAsBytes(body))).with(csrf()))
            .andExpect(status().isBadRequest());
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"termsVersion","privacyVersion"})
    void missingOrStalePolicyAcceptanceIsRejected(String field) throws Exception {
        for(String value:List.of("","old-v0")) {
            var body=(tools.jackson.databind.node.ObjectNode)json.valueToTree(request(true,true));
            body.put(field,value);
            mvc.perform(multipart("/api/auth/register/student")
                .file(new MockMultipartFile("registration","","application/json",json.writeValueAsBytes(body))).with(csrf()))
                .andExpect(status().isBadRequest());
        }
    }

    @Test void combinedGuardianVisitRequiresExplicitAcceptanceAndKeepsFaceGrantSeparate() throws Exception {
        var s=signup(); String link=token(s.id());
        var info=proofs.inspect(link);
        assertThat(info.faceConsentOffered()).isTrue();assertThat(info.guardianFaceNoticeVersion()).isEqualTo(GuardianFacePolicy.GUARDIAN_LOCAL);
        assertThat(json.writeValueAsString(info)).doesNotContain("existingAccount","@student.test","@guardian.test",s.id().toString());
        fails(400,() -> contacts.confirm(new StudentSignupController.Confirmation(link,true,StudentSignupProfiles.GUARDIAN_NOTICE,
            true,false,false,"terms-v1","privacy-v1",GuardianFacePolicy.GUARDIAN_LOCAL)));
        fails(400,() -> contacts.confirm(new StudentSignupController.Confirmation(link,true,StudentSignupProfiles.GUARDIAN_NOTICE,
            true,false,true,"old","privacy-v1",GuardianFacePolicy.GUARDIAN_LOCAL)));
        fails(400,() -> contacts.confirm(new StudentSignupController.Confirmation(link,true,StudentSignupProfiles.GUARDIAN_NOTICE,
            true,false,true,"terms-v1","privacy-v1","old")));
        assertThat(guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow().getEmailVerifiedAt()).isNull();
        fails(400,() -> contacts.confirm(new StudentSignupController.Confirmation(link,true,StudentSignupProfiles.GUARDIAN_NOTICE,
                null,false,true,"terms-v1","privacy-v1",null)));
        mvc.perform(post("/api/auth/account-links/confirm-contact").with(csrf()).contentType("application/json")
                .content(json.writeValueAsBytes(confirmation(link,true)))).andExpect(status().isNoContent());
        var g=guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow();
        assertThat(g.getEmailVerifiedAt()).isNotNull();assertThat(g.getSignupConsentedAt()).isNotNull();
        assertThat(g.getRelationshipConfirmedAt()).isNull();
        assertThat(signupConsents.findById(s.id()).orElseThrow().attested(g.getRevision())).isTrue();
        assertThat(faces.summary(s.id()).captureAllowed()).isTrue();
        assertThat(faces.summary(s.id()).faceSetup()).isEqualTo("READY_TO_CAPTURE");
        assertThat(studentsService.listPendingStudents().stream().filter(p -> p.id().equals(s.id())).findFirst().orElseThrow()
            .guardianCheck().currentStep()).isEqualTo("READY");
        fails(400,() -> contacts.confirm(confirmation(link,true)));
        assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(s.id())).hasSize(1);
        assertThat(em.createQuery("select c.grantMethod from GuardianFaceConsent c where c.studentId=:id and c.grantedAt is not null",String.class)
                .setParameter("id",s.id()).getSingleResult()).isEqualTo("GUARDIAN_VERIFICATION_LINK");

        var other=signup();contacts.confirm(confirmation(token(other.id()),false));
        assertThat(faces.summary(other.id()).captureAllowed()).isFalse();
        assertThat(faces.summary(other.id()).attendanceMode()).isEqualTo("MANUAL");
        studentsService.approveStudent(other.id(),admin.getId(),decision(other.id(),false));
        assertThat(vision.profile(other.id()).enrolled()).isFalse();
        assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(other.id())).isEmpty();
    }

    @Test void disabledGatewayClosesGuardianFaceOfferButStillAllowsSignupPermission() throws Exception {
        var student = signup();
        String link = token(student.id());
        assertThat(proofs.inspect(link).faceConsentOffered()).isTrue();
        when(gateway.enabled()).thenReturn(false);
        mvc.perform(post("/api/auth/account-links/inspect").with(csrf()).contentType("application/json")
                .content(json.writeValueAsBytes(java.util.Map.of("token", link))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.faceConsentOffered").value(false));

        // An old page must not grant or decline face consent after configuration changes.
        for (boolean choice : List.of(true, false)) {
            mvc.perform(post("/api/auth/account-links/confirm-contact").with(csrf()).contentType("application/json")
                    .content(json.writeValueAsBytes(confirmation(link, choice))))
                .andExpect(status().isBadRequest());
        }
        var permission = (tools.jackson.databind.node.ObjectNode) json.valueToTree(confirmation(link, false));
        permission.remove("faceConsent");
        mvc.perform(post("/api/auth/account-links/confirm-contact").with(csrf()).contentType("application/json")
                .content(json.writeValueAsBytes(permission))).andExpect(status().isNoContent());
        assertThat(guardians.findByStudentIdAndPosition(student.id(), (short) 1).orElseThrow().getSignupConsentedAt()).isNotNull();
        assertThat(signupConsents.findById(student.id()).orElseThrow().ownFaceActive()).isTrue();
        assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(student.id())).isEmpty();
        assertThat(faces.summary(student.id()).captureAllowed()).isFalse();
        when(gateway.enabled()).thenReturn(true);
        assertThat(proofs.inspect(token(student.id())).faceConsentOffered()).isTrue();
    }

    @Test void manualSignupCannotBeGrantedFaceConsentThroughVerification() {
        var s=signup();faces.useManual(s.id());String link=token(s.id());
        assertThat(proofs.inspect(link).faceConsentOffered()).isFalse();
        fails(400,() -> contacts.confirm(confirmation(link,true)));
        fails(400,() -> contacts.confirm(confirmation(link,false)));
        contacts.confirm(new StudentSignupController.Confirmation(link,true,StudentSignupProfiles.GUARDIAN_NOTICE,
                null,false,true,"terms-v1","privacy-v1",null));
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
        assertThat(signupConsents.findById(s.id()).orElseThrow().ownFaceActive()).isFalse();
    }

    @Test void aNullFaceChoiceIsNotAnOmittedChoiceAndDoesNotConsumeTheLink() throws Exception {
        var s=signup(); faces.useManual(s.id());
        var link=token(s.id());
        var body=(tools.jackson.databind.node.ObjectNode)json.valueToTree(confirmation(link,false));
        body.putNull("faceConsent");
        mvc.perform(post("/api/auth/account-links/confirm-contact").with(csrf()).contentType("application/json")
                .content(json.writeValueAsBytes(body))).andExpect(status().isBadRequest());
        body.remove("faceConsent");
        mvc.perform(post("/api/auth/account-links/confirm-contact").with(csrf()).contentType("application/json")
                .content(json.writeValueAsBytes(body))).andExpect(status().isNoContent());
    }

    @Test void captureRoutesRequireSelfAndBothConsentsBeforeInference() throws Exception {
        var s=signup();var other=signup();
        var imagePart=new MockMultipartFile("image","capture.png","image/png",image);
        for(String endpoint:List.of("registration-capture-check","registration-captures")) {
            mvc.perform(multipart(path(s.id(),endpoint)).file(imagePart).with(csrf())).andExpect(status().isUnauthorized());
            mvc.perform(multipart(path(s.id(),endpoint)).file(imagePart).with(browserSession(bearer(other))))
                .andExpect(status().isForbidden());
        }
        mvc.perform(multipart(path(s.id(),"registration-capture-check")).file(imagePart).with(browserSession(bearer(s))))
            .andExpect(status().isConflict());
        fails(409,() -> capture(s.id()));verify(gateway,never()).enroll(anyList());verify(gateway,never()).checkCapture(any());
        guardian(s.id());
        // A quality check never saves images or activates a profile.
        var answer=json.createObjectNode().put("accepted",true);answer.putArray("reasons");when(gateway.checkCapture(any())).thenReturn(answer);
        mvc.perform(multipart(path(s.id(),"registration-capture-check")).file(imagePart)
            .param("expectedPose", "front").with(browserSession(bearer(s))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.accepted").value(true)).andExpect(header().string("Cache-Control","no-store"));
        assertThat(profiles.findById(s.id())).isEmpty();
        verify(gateway).checkCapture(any());
        verify(gateway, never()).checkRegistrationCapture(any(), any());
        for(int i=0;i<60;i++) limiter.acquire("192.0.2.123");
        mvc.perform(multipart(path(s.id(),"registration-capture-check")).file(imagePart)
            .with(r -> {r.setRemoteAddr("192.0.2.123");return r;}).with(browserSession(bearer(s))))
            .andExpect(status().isTooManyRequests())
            .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
            .andExpect(jsonPath("$.detail").value("Too many photo requests. Wait and try again."));
    }

    @Test void submissionHttpLimitsRejectBeforeConsentBindingAndIgnoreForwardedAddress() throws Exception {
        for(boolean byStudent:List.of(true,false)) {
            var s=signup(); // Without guardian consent, reaching captureBinding would give 409 instead.
            String address=byStudent?"192.0.2.77":"192.0.2.78";
            for(int i=0;i<(byStudent?10:30);i++)
                limiter.acquireSubmission(byStudent?s.id():UUID.randomUUID(),byStudent?"previous-"+i:address);
            mvc.perform(multipart(path(s.id(),"registration-captures"))
                .file(new MockMultipartFile("metadata","","text/plain",metadata().getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                .param("consentGiven","true").param("noticeVersion",GuardianFacePolicy.MINOR_LOCAL)
                .header("X-Forwarded-For","198.51.100.99").with(r -> {r.setRemoteAddr(address);return r;})
                .with(browserSession(bearer(s)))).andExpect(status().isTooManyRequests())
            .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
            .andExpect(jsonPath("$.detail").value("Too many photo requests. Wait and try again."));
        }
        verify(gateway,never()).enroll(anyList());
    }

    @Test void pendingCaptureRenewsExplicitConsentStoresEncryptedPhotosAndReplacesExpiredSubmission() throws Exception {
        var s=signup();guardian(s.id());
        fails(400,() -> faces.submitCaptures(s.id(),false,GuardianFacePolicy.MINOR_LOCAL,false,metadata(),captures()));
        fails(400,() -> faces.submitCaptures(s.id(),true,"old",false,metadata(),captures()));
        fails(400,() -> faces.submitCaptures(s.id(),true,GuardianFacePolicy.MINOR_LOCAL,false,metadata(),captures().subList(0,6)));
        var multipart=multipart(path(s.id(),"registration-captures"))
            .file(new MockMultipartFile("metadata","","text/plain",metadata().getBytes(java.nio.charset.StandardCharsets.UTF_8)))
            .param("consentGiven","true").param("noticeVersion",GuardianFacePolicy.MINOR_LOCAL).with(browserSession(bearer(s)));
        for(var file:captures()) multipart.file((MockMultipartFile)file);
        mvc.perform(multipart).andExpect(status().isOk()).andExpect(jsonPath("$.faceSetup").value("PHOTOS_PENDING"))
            .andExpect(jsonPath("$.captureAllowed").value(true));
        var stored=rows.findById(s.id()).orElseThrow();
        assertThat(stored.encryptedPayload).doesNotContain("templates","data:image");
        assertThat(stored.noticeVersion).isEqualTo(GuardianFacePolicy.MINOR_LOCAL);
        assertThat(stored.expiresAt).isEqualTo(stored.submittedAt.plusSeconds(7*86400));
        assertThat(faces.review(s.id()).photos()).hasSize(7);assertThat(profiles.findById(s.id())).isEmpty();
        Instant first=stored.submittedAt;stored.expiresAt=Instant.now().minusSeconds(1);rows.saveAndFlush(stored);
        assertThat(faces.summary(s.id()).faceSetup()).isEqualTo("PHOTOS_EXPIRED");assertThat(faces.summary(s.id()).captureAllowed()).isTrue();
        faces.purge();assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
        assertThat(faces.review(s.id()).photoRevision()).isNull();
        capture(s.id());
        var renewed=rows.findById(s.id()).orElseThrow();
        assertThat(renewed.submittedAt).isAfterOrEqualTo(first);
        assertThat(renewed.expiresAt).isEqualTo(renewed.submittedAt.plusSeconds(7*86400));
    }

    @Test void resubmissionOnDaySixPreservesFirstDeadlineAndUsesLatestConsentAt() {
        var s=signup();guardian(s.id());capture(s.id());
        var row=rows.findById(s.id()).orElseThrow();
        Instant first=Instant.now().minusSeconds(6*86400).truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        row.submittedAt=first;row.expiresAt=first.plusSeconds(7*86400);rows.saveAndFlush(row);
        String previous=faces.review(s.id()).photoRevision();
        capture(s.id());
        var replaced=rows.findById(s.id()).orElseThrow();
        assertThat(replaced.expiresAt).isEqualTo(first.plusSeconds(7*86400));
        assertThat(replaced.submittedAt).isAfter(first);
        assertThat(faces.review(s.id()).photoRevision()).isNotNull().isNotEqualTo(previous);
        studentsService.approveStudent(s.id(),admin.getId(),decision(s.id(),true));
        assertThat(profiles.findById(s.id()).orElseThrow().consentAt).isEqualTo(replaced.submittedAt);
    }

    @Test void staleReviewedPhotosRejectApprovalAndRollBackEveryDecision() throws Exception {
        var s=signup();guardian(s.id());capture(s.id());
        var review=mvc.perform(get("/api/admin/students/"+s.id()+"/registration-face").with(browserSession(adminToken)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.photoRevision").isString()).andReturn();
        String revision=json.readTree(review.getResponse().getContentAsString()).path("photoRevision").asText();
        capture(s.id());
        assertThat(faces.review(s.id()).photoRevision()).isNotEqualTo(revision);
        var stale=new SignupApproval(true,StudentLevel.LEVEL_3,List.of(offering.getId()),"EMAIL_ATTESTATION",true,revision);
        mvc.perform(post("/api/admin/students/"+s.id()+"/approve").with(browserSession(adminToken))
            .contentType("application/json").content(json.writeValueAsBytes(stale)))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.detail").value(
                "The face photos changed after they were loaded. Reload and review them again."));
        assertThat(students.findById(s.id()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
        assertThat(students.findById(s.id()).orElseThrow().getLevel()).isEqualTo(StudentLevel.UNSET);
        assertThat(profiles.findById(s.id())).isEmpty();
        assertThat(enrollments.findByStudent_IdAndStatus(s.id(),CourseEnrollment.EnrollmentStatus.ACTIVE)).isEmpty();
        assertThat(enrollments.findByStudent_IdAndStatus(s.id(),CourseEnrollment.EnrollmentStatus.PENDING)).isEmpty();
        assertThat(guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow().getRelationshipConfirmedAt()).isNull();
        assertThat(rows.findById(s.id()).orElseThrow().state).isEqualTo("PENDING");
        assertThat(rows.findById(s.id()).orElseThrow().reviewedAt).isNull();
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNotNull();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.NullAndEmptySource
    @org.junit.jupiter.params.provider.ValueSource(strings={"   "})
    void faceApprovalRequiresNonblankRevision(String revision) throws Exception {
        var s=signup();guardian(s.id());capture(s.id());
        var body=(tools.jackson.databind.node.ObjectNode)json.valueToTree(decision(s.id(),true));
        if(revision==null) body.remove("photoRevision"); else body.put("photoRevision",revision);
        mvc.perform(post("/api/admin/students/"+s.id()+"/approve").with(browserSession(adminToken))
            .contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isBadRequest());
        assertThat(students.findById(s.id()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
        assertThat(profiles.findById(s.id())).isEmpty();
        assertThat(guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow().getRelationshipConfirmedAt()).isNull();
    }

    @Test void invalidApprovalIsRejectedByRequestValidation() throws Exception {
        var s=signup();
        var incomplete=new SignupApproval(false,null,List.of(),null,null);
        var result=mvc.perform(post("/api/admin/students/"+s.id()+"/approve").with(browserSession(adminToken))
            .contentType("application/json").content(json.writeValueAsBytes(incomplete)))
            .andExpect(status().isBadRequest()).andReturn();
        assertThat(result.getResolvedException())
            .isInstanceOfSatisfying(org.springframework.web.bind.MethodArgumentNotValidException.class, error ->
                assertThat(error.getBindingResult().getFieldErrors())
                    .extracting(org.springframework.validation.FieldError::getField)
                    .contains("identityConfirmed","level","classOfferingIds","facePhotosApproved"));
        assertThat(students.findById(s.id()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
    }

    @Test void primaryCourseFollowsCourseCodeInsteadOfLockOrder() {
        var s=signup();guardian(s.id());
        var other=new CourseOffering();
        other.setCourse(offering.getCourse());
        other.setOfferingCode(UUID.randomUUID().toString());
        other.setAcademicTerm("2027");
        other=offerings.saveAndFlush(other);
        // Keep random hex digits out of the ordering decision: lowercase a-f sort after Z.
        var first = offering.getCourse();
        String suffix = first.getCode();
        first.setCode("A-" + suffix);
        courses.saveAndFlush(first);
        var last = new Course();
        last.setName("Second course");
        last.setCode("Z-" + suffix);

        // Put Z first in both the request and the UUID lock order.
        var byId = List.of(other, offering).stream().sorted(Comparator.comparing(CourseOffering::getId)).toList();
        byId.getFirst().setCourse(courses.save(last));
        offerings.saveAndFlush(byId.getFirst());
        var approval = new SignupApproval(true, StudentLevel.LEVEL_2, byId.stream().map(CourseOffering::getId).toList(),
            "EMAIL_ATTESTATION", false);
        var result = studentsService.approveStudent(s.id(), admin.getId(), approval);
        assertThat(result.course()).isEqualTo(first.getCode());
        assertThat(result.courses()).containsExactly(first.getCode(), last.getCode());
    }

    @Test void manualApprovalWithoutRevisionErasesPendingPhotos() throws Exception {
        var s=signup();guardian(s.id());capture(s.id());
        var body=(tools.jackson.databind.node.ObjectNode)json.valueToTree(decision(s.id(),false));
        body.remove("photoRevision");
        mvc.perform(post("/api/admin/students/"+s.id()+"/approve").with(browserSession(adminToken))
            .contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isOk());
        assertThat(students.findById(s.id()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
        assertThat(faces.summary(s.id()).attendanceMode()).isEqualTo("MANUAL");
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
        assertThat(profiles.findById(s.id())).isEmpty();
    }

    @Test void manualApprovalIgnoresUnrelatedPhotoRevision() {
        var s=signup();guardian(s.id());capture(s.id());
        studentsService.approveStudent(s.id(),admin.getId(),new SignupApproval(
            true,StudentLevel.LEVEL_3,List.of(offering.getId()),"EMAIL_ATTESTATION",false,"unrelated"));
        assertThat(students.findById(s.id()).orElseThrow().getApprovalStatus()).isEqualTo("APPROVED");
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
    }

    @Test void reviewWithoutPhotosAlwaysReturnsExplicitNullRevision() throws Exception {
        var s=signup();
        mvc.perform(get("/api/admin/students/"+s.id()+"/registration-face").with(browserSession(adminToken)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.photoRevision").value(org.hamcrest.Matchers.nullValue()));
        assertThat(json.readTree(json.writeValueAsString(faces.review(s.id()))).has("photoRevision")).isTrue();
        guardian(s.id());capture(s.id());
        assertThat(faces.review(s.id()).photoRevision()).isNotBlank();
        var row=rows.findById(s.id()).orElseThrow();
        row.expiresAt=Instant.now().minusSeconds(1);rows.saveAndFlush(row);
        assertThat(faces.review(s.id()).photoRevision()).isNull();
        faces.purge();
        assertThat(faces.review(s.id()).photoRevision()).isNull();
        faces.useManual(s.id());
        assertThat(faces.review(s.id()).photoRevision()).isNull();
        rows.deleteById(s.id());
        assertThat(faces.review(s.id()).photoRevision()).isNull();
    }

    @Test void invalidQualityAndOversizeAreBadRequestsWithoutSavingPhotos() {
        var s=signup();guardian(s.id());
        fails(400,() -> faces.submitCaptures(s.id(),true,GuardianFacePolicy.MINOR_LOCAL,false,metadata(),
            Collections.nCopies(7,new MockMultipartFile("images","large.png","image/png",new byte[1024*1024+1]))));
        when(gateway.enroll(anyList())).thenReturn(json.createObjectNode().put("qualityPassed",false));
        fails(400,() -> capture(s.id()));
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
    }

    @Test void approvalAssignsOnlyExplicitClassesAndMinorIsFaceReadyImmediately() {
        var s=signup();guardian(s.id());capture(s.id());
        Instant captured=rows.findById(s.id()).orElseThrow().submittedAt;
        assertThat(vision.faceReadyStudentIds(List.of(s.id()))).isEmpty();
        studentsService.approveStudent(s.id(),admin.getId(),decision(s.id(),true));
        var profile=profiles.findById(s.id()).orElseThrow();
        assertThat(profile.noticeVersion).isEqualTo(GuardianFacePolicy.MINOR_LOCAL);
        assertThat(profile.consentAt).isEqualTo(captured);assertThat(profile.expiresAt).isEqualTo(captured.plusSeconds(30*86400));
        assertThat(vision.faceReadyStudentIds(List.of(s.id()))).containsExactly(s.id());
        assertThat(vision.kioskProfileMatches(s.id(),profile.revision.toString())).isTrue();
        assertThat(students.findById(s.id()).orElseThrow().getLevel()).isEqualTo(StudentLevel.LEVEL_3);
        assertThat(enrollments.findByStudent_IdAndStatus(s.id(),CourseEnrollment.EnrollmentStatus.ACTIVE))
            .extracting(e -> e.getCourseOffering().getId()).containsExactly(offering.getId());
        assertThat(guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow().getRelationshipConfirmedAt()).isNotNull();
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
        fails(409,() -> capture(s.id()));
    }

    @Test void invalidApprovalAndExpiredPhotosRollBackAllDecisions() {
        var s=signup();
        fails(400,() -> studentsService.approveStudent(s.id(),admin.getId(),new SignupApproval(true,StudentLevel.LEVEL_2,List.of(),null,false)));
        fails(409,() -> studentsService.approveStudent(s.id(),admin.getId(),decision(s.id(),false)));
        guardian(s.id());capture(s.id());
        var reviewed=decision(s.id(),true);
        var r=rows.findById(s.id()).orElseThrow();r.expiresAt=Instant.now().minusSeconds(1);rows.saveAndFlush(r);
        fails(409,() -> studentsService.approveStudent(s.id(),admin.getId(),reviewed));
        assertThat(guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow().getRelationshipConfirmedAt()).isNull();
        assertThat(students.findById(s.id()).orElseThrow().getLevel()).isEqualTo(StudentLevel.UNSET);
        assertThat(students.findById(s.id()).orElseThrow().getApprovalStatus()).isEqualTo("PENDING");
        assertThat(enrollments.findByStudent_IdAndStatus(s.id(),CourseEnrollment.EnrollmentStatus.ACTIVE)).isEmpty();
        fails(409,() -> studentsService.approveStudent(s.id(),admin.getId(),new SignupApproval(true,StudentLevel.LEVEL_2,
            List.of(UUID.randomUUID()),"EMAIL_ATTESTATION",false)));
        studentsService.approveStudent(s.id(),admin.getId(),decision(s.id(),false));
        assertThat(faces.summary(s.id()).attendanceMode()).isEqualTo("MANUAL");
        assertThat(signupConsents.findById(s.id()).orElseThrow().ownFaceActive()).isFalse();
        assertThat(profiles.findById(s.id())).isEmpty();
    }

    private UpdateSelfProfileRequest changeGuardian(StudentProfileResponse before, String field) {
        var main=before.guardians().getFirst();
        var contacts=new ArrayList<StudentProfileInput.GuardianInput>();
        contacts.add(new StudentProfileInput.GuardianInput(
            "name".equals(field) ? "Corrected guardian" : main.name(),
            "relationship".equals(field) ? "Mother" : main.relationship(),
            "email".equals(field) ? UUID.randomUUID()+"@guardian.test" : main.email(),main.phone()));
        if ("secondary".equals(field))
            contacts.add(new StudentProfileInput.GuardianInput("Other guardian","Parent",
                UUID.randomUUID()+"@guardian.test","0211234568"));
        return new UpdateSelfProfileRequest(before.version(),new StudentProfileInput(before.dateOfBirth(),
            before.schoolName(),before.address(),before.phone(),before.contactEmail(),contacts),
            true,RegistrationContactPolicy.VERSION);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"email","name","relationship"})
    void beforeGuardianActionCorrectionKeepsStudentConsentButInvalidatesOldProof(String field) throws Exception {
        var id=signup().id();
        var old=token(id);
        var before=signupProfiles.read(id);
        var consent=signupConsents.findById(id).orElseThrow();
        var after=signupProfiles.update(id,changeGuardian(before,field));
        assertThat(after.guardians().getFirst().revision()).isNotEqualTo(before.guardians().getFirst().revision());
        var kept=signupConsents.findById(id).orElseThrow();
        assertThat(kept.ownFaceActive()).isTrue();
        assertThat(kept.getFaceConsentedAt()).isEqualTo(consent.getFaceConsentedAt());
        assertThat(kept.getFaceNoticeVersion()).isEqualTo(consent.getFaceNoticeVersion());
        assertThat(faces.summary(id)).isEqualTo(
            new RegistrationFaceService.Summary("FACE_LATER","PENDING",false,"AWAITING_GUARDIAN"));
        assertThat(grants.findByStudentId(id)).isEmpty();
        fails(400,() -> proofs.inspect(old));
        mvc.perform(post("/api/auth/account-links/confirm-contact").with(csrf()).contentType("application/json")
            .content(json.writeValueAsBytes(confirmation(old,true)))).andExpect(status().isBadRequest());
        fails(409,() -> capture(id));
        guardian(id);
        assertThat(faces.summary(id).faceSetup()).isEqualTo("READY_TO_CAPTURE");
        assertThat(grants.findByStudentId(id)).singleElement().satisfies(grant ->
            assertThat(grant.getGuardianRevision()).isEqualTo(after.guardians().getFirst().revision()));
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"verified","attested","grant","photos","confirmed","captured"})
    void anyCurrentGuardianEvidenceOrPendingPhotosPreventsException(String evidence) {
        var id=signup().id();
        var main=guardians.findByStudentIdAndPosition(id,(short)1).orElseThrow();
        switch (evidence) {
            case "verified" -> {
                main.verify(StudentSignupProfiles.GUARDIAN_NOTICE);
                guardians.saveAndFlush(main);
            }
            case "attested" -> {
                var consent=signupConsents.findById(id).orElseThrow();
                consent.attest(main.getRevision());
                signupConsents.saveAndFlush(consent);
            }
            case "grant" -> grants.saveAndFlush(GuardianFaceConsent.grant(id,main.getRevision(),GuardianFacePolicy.GUARDIAN_LOCAL));
            case "photos" -> {
                var row=rows.findById(id).orElseThrow();
                row.encryptedPayload="test-payload";
                rows.saveAndFlush(row);
            }
            case "confirmed" -> guardian(id);
            case "captured" -> { guardian(id); capture(id); }
            default -> throw new AssertionError();
        }
        signupProfiles.update(id,changeGuardian(signupProfiles.read(id),"email"));
        assertThat(signupConsents.findById(id).orElseThrow().ownFaceActive()).isFalse();
        assertThat(faces.summary(id).attendanceMode()).isEqualTo("MANUAL");
        assertThat(rows.findById(id).orElseThrow().encryptedPayload).isNull();
        assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(id)).isEmpty();
        assertThat(grants.findByStudentId(id)).filteredOn(g -> g.getGrantedAt()==null).hasSize(1);
        signupProfiles.update(id,changeGuardian(signupProfiles.read(id),"relationship"));
        assertThat(grants.findByStudentId(id)).filteredOn(g -> g.getGrantedAt()==null).hasSize(1);
        assertThat(signupConsents.findById(id).orElseThrow().ownFaceActive()).isFalse();
        assertThat(faces.summary(id).attendanceMode()).isEqualTo("MANUAL");
    }

    @Test void changingSecondaryGuardianKeepsMainRevisionGrantAndPhotos() {
        var id=signup().id();
        signupProfiles.update(id,changeGuardian(signupProfiles.read(id),"secondary"));
        guardian(id);
        capture(id);
        var before=signupProfiles.read(id);
        var revision=faces.review(id).photoRevision();
        var grant=grants.findByStudentId(id).getFirst().getId();
        var after=signupProfiles.update(id,changeGuardian(before,"secondary"));
        assertThat(after.guardians().get(1).email()).isNotEqualTo(before.guardians().get(1).email());
        assertThat(after.guardians().getFirst()).isEqualTo(before.guardians().getFirst());
        assertThat(faces.review(id).photoRevision()).isEqualTo(revision);
        assertThat(grants.findByStudentId(id)).extracting(GuardianFaceConsent::getId).containsExactly(grant);
        assertThat(signupConsents.findById(id).orElseThrow().ownFaceActive()).isTrue();
        assertThat(faces.summary(id).captureAllowed()).isTrue();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans={true,false})
    void correctionAndGuardianVisitRespectFirstCommit(boolean correctionFirst) throws Exception {
        var id=signup().id();
        var link=token(id);
        var before=signupProfiles.read(id);
        var edit=changeGuardian(before,"name");
        var tx=new TransactionTemplate(manager);
        var firstHasLock=new CountDownLatch(1);
        var secondReadOldRevision=new CountDownLatch(1);
        try (var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(() -> tx.executeWithoutResult(status -> {
                if (correctionFirst) signupProfiles.update(id,edit);
                else contacts.confirm(confirmation(link,true));
                em.flush();
                firstHasLock.countDown();
                await(secondReadOldRevision);
            }));
            var second=pool.submit(() -> {
                await(firstHasLock);
                fails(correctionFirst ? 400 : 409, () -> tx.executeWithoutResult(status -> {
                    // Both transactions see the original link before the first writer commits.
                    try { assertThat(proofs.inspect(link).faceConsentOffered()).isTrue(); }
                    finally { secondReadOldRevision.countDown(); }
                    if (correctionFirst) contacts.confirm(confirmation(link,true));
                    else signupProfiles.update(id,edit);
                }));
            });
            first.get(20,TimeUnit.SECONDS);
            second.get(20,TimeUnit.SECONDS);
        }
        var after=signupProfiles.read(id);
        assertThat(signupConsents.findById(id).orElseThrow().ownFaceActive()).isTrue();
        fails(400,() -> proofs.inspect(link));
        if (correctionFirst) {
            assertThat(after.guardians().getFirst().revision()).isNotEqualTo(before.guardians().getFirst().revision());
            assertThat(after.guardians().getFirst().emailVerifiedAt()).isNull();
            assertThat(grants.findByStudentId(id)).isEmpty();
            assertThat(faces.summary(id).faceSetup()).isEqualTo("AWAITING_GUARDIAN");
        } else {
            assertThat(after.guardians().getFirst().revision()).isEqualTo(before.guardians().getFirst().revision());
            assertThat(faces.summary(id).captureAllowed()).isTrue();
            // Reloading after the version conflict makes the edit a post-confirmation change.
            signupProfiles.update(id,changeGuardian(after,"name"));
            assertThat(faces.summary(id).attendanceMode()).isEqualTo("MANUAL");
            assertThat(signupConsents.findById(id).orElseThrow().ownFaceActive()).isFalse();
            assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(id)).isEmpty();
        }
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"GUARDIAN","ADMIN","STUDENT","MANUAL","GUARDIAN_CHANGED"})
    void everyWithdrawalPermanentlyInvalidatesSignupConsentAndRepeatedWithdrawalIsNoop(String method) {
        var s=signup();guardian(s.id());capture(s.id());
        switch(method) {
            case "GUARDIAN" -> {
                String email=guardians.findByStudentIdAndPosition(s.id(),(short)1).orElseThrow().getEmail();
                requests.request(email,AccountLinkPurpose.GUARDIAN_FACE_WITHDRAWAL);worker.deliverNext();
                guardianFaces.confirm(inbox.take(email),false,true,GuardianFacePolicy.WITHDRAWAL_NOTICE);
            }
            case "ADMIN" -> guardianFaces.adminWithdraw(s.id(),"PHONE",admin.getId());
            case "STUDENT" -> vision.consent(s.id(),new VisionService.Consent(false,false,null));
            case "MANUAL" -> faces.useManual(s.id());
            case "GUARDIAN_CHANGED" -> {
                var previous=signupProfiles.read(s.id());var g=previous.guardians().getFirst();
                signupProfiles.update(s.id(),new UpdateSelfProfileRequest(previous.version(),new StudentProfileInput(
                    previous.dateOfBirth(),previous.schoolName(),previous.address(),previous.phone(),previous.contactEmail(),
                    List.of(new StudentProfileInput.GuardianInput("New guardian",g.relationship(),g.email(),"021999999")))));
            }
            default -> throw new AssertionError();
        }
        assertThat(signupConsents.findById(s.id()).orElseThrow().ownFaceActive()).isFalse();
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
        assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(s.id())).isEmpty();
        long count=grants.count();faces.useManual(s.id());faces.useManual(s.id());assertThat(grants.count()).isEqualTo(count);
        fails(409,() -> capture(s.id()));
        // Forging deferred mode cannot resurrect the terminal signup consent.
        var r=rows.findById(s.id()).orElseThrow();r.attendanceMode="FACE_LATER";rows.saveAndFlush(r);
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();faces.useManual(s.id());
    }

    @Test void inflightCaptureCannotPublishAfterWithdrawal() throws Exception {
        var s=signup();guardian(s.id());
        var started=new CountDownLatch(1);var resume=new CountDownLatch(1);
        var response=gateway.enroll(List.of());clearInvocations(gateway);
        when(gateway.enroll(anyList())).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            started.countDown();assertThat(resume.await(10,TimeUnit.SECONDS)).isTrue();return response;
        });
        try(var pool=Executors.newSingleThreadExecutor()) {
            var future=pool.submit(() -> {fails(409,() -> capture(s.id()));});
            assertThat(started.await(10,TimeUnit.SECONDS)).isTrue();
            try {faces.useManual(s.id());} finally {resume.countDown();}
            future.get(15,TimeUnit.SECONDS);
        }
        assertThat(rows.findById(s.id()).orElseThrow().encryptedPayload).isNull();
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
    }

    void race(Runnable first,Runnable second) throws Exception {
        var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(() -> {await(start);first.run();});
            var b=pool.submit(() -> {await(start);second.run();});
            start.countDown();a.get(20,TimeUnit.SECONDS);b.get(20,TimeUnit.SECONDS);
        }
    }
    void await(CountDownLatch latch) {try {if(!latch.await(10,TimeUnit.SECONDS)) throw new AssertionError("Timed out");}
        catch(InterruptedException e) {Thread.currentThread().interrupt();throw new AssertionError(e);}}
    void allowConflict(Runnable action,int status) {
        try {action.run();} catch(ResponseStatusException e) {assertThat(e.getStatusCode().value()).isEqualTo(status);}
    }
    @RepeatedTest(3) void concurrentGuardianConfirmationAndManualSwitchNeverLeaveFaceConsentActive() throws Exception {
        var s=signup();String link=token(s.id());
        race(() -> allowConflict(() -> contacts.confirm(confirmation(link,true)),400),() -> faces.useManual(s.id()));
        assertThat(signupConsents.findById(s.id()).orElseThrow().ownFaceActive()).isFalse();
        assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(s.id())).isEmpty();
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
    }
    @RepeatedTest(3) void approvalRacingWithdrawalCannotLeaveFaceReady() throws Exception {
        var s=signup();guardian(s.id());capture(s.id());
        var reviewed=decision(s.id(),true);
        race(() -> allowConflict(() -> studentsService.approveStudent(s.id(),admin.getId(),reviewed),409),
            () -> guardianFaces.adminWithdraw(s.id(),"IN_PERSON",admin.getId()));
        assertThat(vision.faceReadyStudentIds(List.of(s.id()))).isEmpty();
        assertThat(faces.summary(s.id()).captureAllowed()).isFalse();
        assertThat(signupConsents.findById(s.id()).orElseThrow().ownFaceActive()).isFalse();
    }
    @RepeatedTest(5) void concurrentConfirmationConsumesExactlyOneGrant() throws Exception {
        var s=signup();String link=token(s.id());
        race(() -> allowConflict(() -> contacts.confirm(confirmation(link,true)),400),
            () -> allowConflict(() -> contacts.confirm(confirmation(link,true)),400));
        assertThat(grants.findByStudentIdAndWithdrawnAtIsNull(s.id())).hasSize(1);
    }
    @Test void submissionBudgetsLimitStudentAcrossIpsAndIpAcrossStudentsThenRecover() {
        var now=new java.util.concurrent.atomic.AtomicLong(100_000);
        var clock=mock(Clock.class);when(clock.millis()).thenAnswer(call -> now.get());
        var limiter=new CaptureCheckLimiter(clock);
        UUID student=UUID.randomUUID();
        for(int i=0;i<10;i++) limiter.acquireSubmission(student,"client-"+i);
        assert429(() -> limiter.acquireSubmission(student,"another-ip"));
        // The independent IP budget also prevents many accounts from sharing one address.
        for(int i=0;i<30;i++) limiter.acquireSubmission(UUID.randomUUID(),"shared");
        assert429(() -> limiter.acquireSubmission(UUID.randomUUID(),"shared"));
        limiter.acquireSubmission(UUID.randomUUID(),"independent");
        now.addAndGet(3_600_000);
        limiter.acquireSubmission(student,"shared");
    }

    @Test void pendingChecksUseStudentBudgetAcrossIpsAndSeparateAnonymousKeys() {
        var now=new java.util.concurrent.atomic.AtomicLong(100_000);
        var clock=mock(Clock.class);when(clock.millis()).thenAnswer(call -> now.get());
        var limiter=new CaptureCheckLimiter(clock);
        UUID student=UUID.randomUUID();
        for(int i=0;i<60;i++) limiter.acquirePending(student,"pending-"+i);
        assert429(() -> limiter.acquirePending(student,"new-ip"));
        limiter.acquirePending(UUID.randomUUID(),"independent");
        // A string equal to the student ID is only an IP key, never a student key.
        limiter.acquire(student.toString());
        now.addAndGet(60_000);
        limiter.acquirePending(student,"new-ip");
        var ipLimiter=new CaptureCheckLimiter(clock);
        for(int i=0;i<60;i++) ipLimiter.acquire("shared");
        assert429(() -> ipLimiter.acquirePending(UUID.randomUUID(),"shared"));
    }

    void assert429(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode().value()).isEqualTo(429));
    }

}
