package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.*;
import tools.jackson.databind.ObjectMapper;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.*;
import io.github.huijingmen.softeng789.classroommonitoring.dto.UpdateAttendanceRequest;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:guardian-face-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop",
    "app.vision.minor-face-enabled=true",
    "cv.provider=local",
    // This suite stubs the face provider after Spring starts and never runs pose inference.
    "cv.pose-provider=none",
    "cv.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
})
@ActiveProfiles("postgres")
@AutoConfigureMockMvc
@org.springframework.context.annotation.Import(AccountLinkTestInbox.class)
class GuardianFaceVisionTest {
    @DynamicPropertySource
    static void optionalPostgres(DynamicPropertyRegistry registry) {
        // Explicit, isolated test database only. The caller applies schema + migrations first.
        String url = System.getenv("CV_TEST_DATABASE_URL");
        if (url != null && !url.isBlank()) {
            registry.add("spring.datasource.url", () -> url);
            registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
            registry.add("spring.datasource.username", () -> System.getenv().getOrDefault("CV_TEST_DATABASE_USER", "cv_test"));
            registry.add("spring.datasource.password", () -> System.getenv().getOrDefault("CV_TEST_DATABASE_PASSWORD", ""));
            registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        }
    }
    @Autowired io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.GuardianFacePolicy facePolicy;
    @Autowired VisionService service;
    @Autowired StudentCheckInService checkins;
    @Autowired StudentCheckInRepository checkinRows;
    @Autowired FaceProfileRepository profiles;
    @Autowired PhotoReviewRepository reviews;
    @Autowired StudentRepository students;
    @Autowired TeacherRepository teachers;
    @Autowired CourseRepository courses;
    @Autowired CourseOfferingRepository offerings;
    @Autowired CourseEnrollmentRepository enrollments;
    @Autowired ClassroomSessionRepository sessions;
    @Autowired AttendanceRecordRepository attendance;
    @Autowired AttendanceService manual;
    @Autowired AttendanceReviewHistory history;
    @Autowired StudentService studentService;
    @Autowired VisionCrypto crypto;
    @Autowired ObjectMapper json;
    @Autowired SessionAuthService auth;
    @Autowired MockMvc mvc;
    @MockitoBean VisionGateway gateway;
    @MockitoBean VisionProviderPolicy provider;
    @Autowired StudentSignupProfiles signupProfiles;
    @Autowired RegistrationFaceRepository registrationRows;
    Student student; Teacher teacher; ClassroomSession session; CourseEnrollment enrollment;
    String teacherToken; String studentToken;
    final byte[] image = new byte[]{1, 2, 3}; // Fake image only at the mocked inference boundary.

    @BeforeEach void setup() {
        links.deleteAll();
        configureProvider("local","none");
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        teacher = new Teacher(); teacher.setStaffNumber(suffix); teacher.setEmail(suffix + "@staff.test");
        teacher.setName("Vision Teacher"); teacher.setRole("TEACHER"); teacher = teachers.save(teacher);
        student = new Student(); student.setStudentNumber(suffix); student.setUniversityEmail(suffix + "@student.test");
        student.setFirstName("Vision"); student.setLastName("Student"); student.setCourse("CV"); student.setSeat("A1"); student.setProgramme(""); student = students.save(student);
        Course course = new Course(); course.setCode(suffix); course.setName("Vision Class"); course = courses.save(course);
        CourseOffering offering = new CourseOffering(); offering.setCourse(course); offering.setOfferingCode(suffix);
        offering.setAcademicTerm("2026"); offering.getTeachers().add(teacher); offering = offerings.save(offering);
        enrollment = new CourseEnrollment(); enrollment.setStudent(student); enrollment.setCourseOffering(offering); enrollment = enrollments.save(enrollment);
        session = new ClassroomSession(); session.setCourse("CV"); session.setRoom("Test room"); session.setCourseOffering(offering); session.setTeacher(teacher);
        session.setDate(LocalDate.now()); session.setStartTime(Instant.now().minusSeconds(3600)); session.setEndTime(Instant.now().plusSeconds(3600)); session = sessions.save(session);
        teacherToken = "Bearer " + auth.issueToken("TEACHER", teacher.getId(), teacher.getName(), teacher.getEmail(), "APPROVED").token();
        studentToken = "Bearer " + auth.issueToken("STUDENT", student.getId(), student.getFullName(), student.getUniversityEmail(), "APPROVED").token();
        when(gateway.enabled()).thenReturn(true);
        var response = json.createObjectNode().put("qualityPassed", true).put("modelVersion", "test-model").put("padStatus", "NOT_PERFORMED");
        var templates = response.putArray("templates");
        for (int i = 0; i < 7; i++) { var vector = templates.addArray(); for (int j = 0; j < 128; j++) vector.add(j == 0 ? 1.0 : 0.0); }
        when(gateway.enroll(anyList())).thenReturn(response);
        when(gateway.recognize(any(), anyString())).thenAnswer(call -> {
            var result = json.createObjectNode().put("modelVersion", "test-model").put("thresholdVersion", "test:.5:.08");
            var faces = result.putArray("faces");
            for (int i = 1; i <= 2; i++) {
                var face = faces.addObject().put("faceId", "f" + i).put("decision", i == 1 ? "MATCH_CANDIDATE" : "UNKNOWN");
                face.putObject("box").put("x", .1 * i).put("y", .1).put("width", .2).put("height", .2);
                face.putArray("qualityReasons"); var candidates = face.putArray("candidates");
                if (i == 1) candidates.addObject().put("studentId", student.getId().toString()).put("similarity", .8);
            }
            return result;
        });
    }
    void enroll() {
        service.consent(student.getId(), new VisionService.Consent(true, true, VisionService.NOTICE));
        service.enroll(teacher.getId(), student.getId(), true, Collections.nCopies(7, image));
    }
    VisionService.ReviewResult photo() { return service.recognize(teacher.getId(), session.getId(), UUID.randomUUID(), image, true); }
    VisionService.ReviewRequest decision() { return new VisionService.ReviewRequest(true, List.of(
        new VisionService.Decision("f1", student.getId(), "PRESENT"), new VisionService.Decision("f2", null, "EXCLUDE"))); }


    @Autowired GuardianFaceConsents guardianFaces;
    @Autowired GuardianFaceConsentRepository grants;
    @Autowired StudentGuardianRepository guardians;
    @Autowired AccountLinkWorker worker;
    @Autowired AccountLinkRequests linkRequests;
    @Autowired AccountLinkProofs proofs;
    @Autowired StudentContactVerification contacts;
    @Autowired AccountLinkTestInbox.Inbox inbox;
    @Autowired AccountLinkRepository links;
    @Autowired RegistrationFaceService registrationFaces;
    @Autowired FaceEnrollmentService legacyFaces;
    @Autowired jakarta.persistence.EntityManager em;
    @Autowired org.springframework.transaction.PlatformTransactionManager manager;

    StudentGuardian minor() {
        student.setDateOfBirth(LocalDate.now(ZoneId.of("Pacific/Auckland")).minusYears(12));
        student=students.saveAndFlush(student);
        var g=new StudentGuardian(student.getId(),1);
        g.replace("Test Guardian","Parent",UUID.randomUUID()+"@guardian.test","020000000");
        g.verify(StudentSignupProfiles.GUARDIAN_NOTICE); g.confirmRelationship(teacher.getId(),"IN_PERSON"); return guardians.saveAndFlush(g);
    }
    String grantLink() {
        guardianFaces.request(student.getId()); worker.deliverNext();
        return inbox.take(guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow().getEmail());
    }
    void own() { service.consent(student.getId(),new VisionService.Consent(true,false,facePolicy.minorNotice())); }
    void grant() { guardianFaces.confirm(grantLink(),true,false,facePolicy.guardianNotice()); }
    void minorEnroll() { minor(); own(); grant(); service.enroll(teacher.getId(),student.getId(),true,Collections.nCopies(7,image)); }
    String withdrawalLink() {
        var email=guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow().getEmail();
        linkRequests.request(email,AccountLinkPurpose.GUARDIAN_FACE_WITHDRAWAL); worker.deliverNext(); return inbox.take(email);
    }
    void blocked() {
        assertThat(service.profile(student.getId()).consentActive()).isFalse();
        assertThat(service.faceReadyStudentIds(List.of(student.getId()))).isEmpty();
        assertThat(checkins.workspace(student.getId()).ready()).isFalse();
        assertThatThrownBy(() -> checkins.submit(student.getId(),session.getId(),UUID.randomUUID(),image,true))
            .isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
    }
    @Test void bothSeparateConsentsAreNeededAndAdultNoticeCannotAuthorizeAMinor() {
        minor(); blocked();
        assertThatThrownBy(() -> service.consent(student.getId(),new VisionService.Consent(true,true,VisionService.NOTICE)))
            .isInstanceOf(ResponseStatusException.class);
        own(); blocked();
        assertThatThrownBy(() -> service.enroll(teacher.getId(),student.getId(),true,Collections.nCopies(7,image)))
            .isInstanceOf(ResponseStatusException.class);
        verify(gateway,never()).enroll(anyList());
        String token=grantLink();
        assertThatThrownBy(() -> guardianFaces.confirm(token,false,false,facePolicy.guardianNotice())).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> guardianFaces.confirm(token,true,false,StudentSignupProfiles.GUARDIAN_NOTICE)).isInstanceOf(ResponseStatusException.class);
        guardianFaces.confirm(token,true,false,facePolicy.guardianNotice());
        assertThat(service.profile(student.getId()).consentActive()).isTrue();
        service.enroll(teacher.getId(),student.getId(),true,Collections.nCopies(7,image));
        assertThat(checkins.workspace(student.getId()).ready()).isTrue();
        assertThat(service.faceReadyStudentIds(List.of(student.getId()))).containsExactly(student.getId());
        assertThat(students.findById(student.getId()).orElseThrow().isConsentGiven()).isFalse();
    }
    @Test void guardianRevisionAndEighteenthBirthdayFailClosedInTheSharedQuery() {
        minorEnroll();
        var g=guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow();
        g.replace("Changed","Parent","changed-"+UUID.randomUUID()+"@guardian.test","020000001");
        g.verify(StudentSignupProfiles.GUARDIAN_NOTICE); g.confirmRelationship(teacher.getId(),"IN_PERSON"); guardians.saveAndFlush(g);
        blocked(); grant();
        assertThat(service.profile(student.getId()).consentActive()).isTrue();
        student=students.findById(student.getId()).orElseThrow();
        student.setDateOfBirth(LocalDate.now(ZoneId.of("Pacific/Auckland")).minusYears(18)); students.saveAndFlush(student);
        blocked();
        service.consent(student.getId(),new VisionService.Consent(true,true,VisionService.NOTICE));
        assertThat(service.profile(student.getId()).consentActive()).isTrue();
        assertThat(service.profile(student.getId()).enrolled()).isFalse();
    }
    @Test void oldGrantLinksCannotRestoreConsentAfterWithdrawalEvenBeforeFirstOwnConsent() {
        minor(); String token=grantLink();
        guardianFaces.adminWithdraw(student.getId(),"IN_PERSON",teacher.getId());
        assertThatThrownBy(() -> guardianFaces.confirm(token,true,false,facePolicy.guardianNotice())).isInstanceOf(ResponseStatusException.class);
        assertThat(profiles.findById(student.getId())).isEmpty();
        assertThat(grants.findByStudentId(student.getId())).isEmpty();
        // Fresh requests after withdrawal still work; old ones cannot revive permission.
        grant();
        assertThat(grants.findByStudentId(student.getId())).hasSize(1);
    }
    @Test void concurrentUseOfOneGrantLinkRecordsExactlyOneGrant() throws Exception {
        minor(); own(); String token=grantLink();
        var start=new CountDownLatch(1);
        try(var executor=Executors.newFixedThreadPool(2)) {
            var work=(Callable<Boolean>)() -> { start.await(); try { guardianFaces.confirm(token,true,false,facePolicy.guardianNotice()); return true; }
                catch(ResponseStatusException expected) { return false; } };
            var first=executor.submit(work); var second=executor.submit(work); start.countDown();
            assertThat(List.of(first.get(10,TimeUnit.SECONDS),second.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(true,false);
        }
        assertThat(grants.findByStudentId(student.getId())).hasSize(1);
    }
    @Test void withdrawalWhileEnrollmentIsInFlightPreventsTemplatePublication() throws Exception {
        minor(); own(); grant();
        var entered=new CountDownLatch(1);var finish=new CountDownLatch(1);
        var response=gateway.enroll(Collections.nCopies(7,image)); clearInvocations(gateway);
        when(gateway.enroll(anyList())).thenAnswer(call -> { entered.countDown(); finish.await(10,TimeUnit.SECONDS); return response; });
        try(var executor=Executors.newSingleThreadExecutor()) {
            var task=executor.submit(() -> service.enroll(teacher.getId(),student.getId(),true,Collections.nCopies(7,image)));
            assertThat(entered.await(10,TimeUnit.SECONDS)).isTrue();
            guardianFaces.adminWithdraw(student.getId(),"EMAIL",teacher.getId());
            finish.countDown();
            assertThatThrownBy(() -> task.get(10,TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class)
                .hasCauseInstanceOf(ResponseStatusException.class);
        } finally { finish.countDown(); }
        blocked(); assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isNull();
    }
    @Test void repeatedWithdrawalDoesNotAppendEventsOrRotateAnAlreadyRevokedProfile() {
        for(int i=0;i<4;i++) service.withdrawFace(student.getId(),"STUDENT",student.getId());
        assertThat(grants.findByStudentId(student.getId())).isEmpty();
        minorEnroll();
        service.withdrawFace(student.getId(),"STUDENT",student.getId());
        int count=grants.findByStudentId(student.getId()).size();
        assertThat(count).isEqualTo(2); // Closed grant and a withdrawal event.
        UUID revision=profiles.findById(student.getId()).orElseThrow().revision;
        for(int i=0;i<4;i++) service.withdrawFace(student.getId(),"STUDENT",student.getId());
        assertThat(grants.findByStudentId(student.getId())).hasSize(count);
        assertThat(profiles.findById(student.getId()).orElseThrow().revision).isEqualTo(revision);
        blocked();
    }
    @Test void withdrawalDiscardsQueuedGrantWithoutCreatingAuditRows() {
        minor();
        guardianFaces.request(student.getId());
        service.withdrawFace(student.getId(),"STUDENT",student.getId());
        assertThat(links.findAll().stream().filter(l -> student.getId().equals(l.getSubjectId())))
            .allMatch(l -> "DISCARDED".equals(l.getState()));
        assertThat(grants.findByStudentId(student.getId())).isEmpty();
    }
    @Test void unconfirmedRelationshipBlocksRequestDispatchAndRedemptionWithoutBlockingWithdrawal() {
        minor(); clearRelationshipConfirmation();
        assertThatThrownBy(() -> guardianFaces.request(student.getId())).hasMessageContaining("relationship confirmation");
        var g=guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow();
        g.confirmRelationship(teacher.getId(),"IN_PERSON"); guardians.saveAndFlush(g);
        String token=grantLink();
        guardianFaces.request(student.getId()); clearRelationshipConfirmation();
        worker.deliverNext();
        assertThat(links.findAll().stream().filter(l -> student.getId().equals(l.getSubjectId())))
            .anyMatch(l -> "DISCARDED".equals(l.getState()));
        assertThatThrownBy(() -> guardianFaces.confirm(token,true,false,facePolicy.guardianNotice())).isInstanceOf(ResponseStatusException.class);
        assertThatCode(() -> guardianFaces.confirm(withdrawalLink(),false,true,GuardianFacePolicy.WITHDRAWAL_NOTICE)).doesNotThrowAnyException();
    }
    @Test void sharedGuardianPredicateBlocksDisplayAndAllReadinessWhenRelationshipIsUnconfirmed() {
        minorEnroll();
        assertThat(facePolicy.guardianActive(student.getId(),null)).isTrue();
        clearRelationshipConfirmation();
        assertThat(facePolicy.guardianActive(student.getId(),null)).isFalse();
        assertThat(service.profile(student.getId()).guardianConsentActive()).isFalse();
        blocked();
        assertThat(service.kioskProfileMatches(student.getId(),profiles.findById(student.getId()).orElseThrow().revision.toString())).isFalse();
    }
    @Test void serializedGuardianGrantRequestsStillConsumeTheMailboxQuota() {
        minor();
        for(int i=0;i<3;i++) guardianFaces.request(student.getId());
        assertThatThrownBy(() -> guardianFaces.request(student.getId()))
            .isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(429));
        assertThat(links.findAll().stream().filter(l -> student.getId().equals(l.getSubjectId()))).hasSize(3);
        // Leave no queued grants to interfere with other mailbox-delivery scenarios.
        service.withdrawFace(student.getId(),"STUDENT",student.getId());
        assertThat(grants.findByStudentId(student.getId())).isEmpty();
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"GUARDIAN","STUDENT","ADMIN"})
    void everyWithdrawalStopsPhotoCheckinAndKioskMatchingPreservingConfirmedAttendance(String method) {
        minorEnroll();
        String revision=profiles.findById(student.getId()).orElseThrow().revision.toString();
        assertThat(service.kioskProfileMatches(student.getId(),revision)).isTrue();
        var pending=photo();
        // A separately confirmed mark must remain unchanged.
        var record=new AttendanceRecord(); record.setStudent(student); record.setSession(session);
        record.setStatus(AttendanceRecord.AttendanceStatus.PRESENT); record.setSource(AttendanceRecord.AttendanceSource.MANUAL);
        attendance.saveAndFlush(record);
        switch(method) {
            case "GUARDIAN" -> guardianFaces.confirm(withdrawalLink(),false,true,GuardianFacePolicy.WITHDRAWAL_NOTICE);
            case "STUDENT" -> service.consent(student.getId(),new VisionService.Consent(false,false,""));
            case "ADMIN" -> guardianFaces.adminWithdraw(student.getId(),"PHONE",teacher.getId());
            default -> registrationFaces.useManual(student.getId());
        }
        blocked();
        assertThat(service.kioskProfileMatches(student.getId(),revision)).isFalse();
        assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isNull();
        assertThat(reviews.findById(pending.id()).orElseThrow().encryptedResult).isNull();
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(),student.getId()).orElseThrow().getStatus())
            .isEqualTo(AttendanceRecord.AttendanceStatus.PRESENT);
        assertThat(enrollments.findById(enrollment.getId()).orElseThrow().getStatus()).isEqualTo(CourseEnrollment.EnrollmentStatus.ACTIVE);
        assertThat(grants.findByStudentId(student.getId())).allMatch(g -> g.getWithdrawnAt()!=null);
        own(); assertThat(service.profile(student.getId()).consentActive()).isFalse();
        grant(); assertThat(service.profile(student.getId()).consentActive()).isTrue();
        assertThat(service.faceReadyStudentIds(List.of(student.getId()))).isEmpty();
    }
    void clearRelationshipConfirmation() {
        new org.springframework.transaction.support.TransactionTemplate(manager).executeWithoutResult(s ->
            em.createQuery("update StudentGuardian g set g.relationshipConfirmedAt=null where g.studentId=:id")
                .setParameter("id",student.getId()).executeUpdate());
    }


    void configureProvider(String name,String fallback) {
        var real=new VisionProviderPolicy(name,fallback);
        when(provider.provider()).thenReturn(real.provider());when(provider.isCares()).thenReturn(real.isCares());
        when(provider.hasLocalBackup()).thenReturn(real.hasLocalBackup());
        when(provider.supports(any())).thenAnswer(c -> real.supports(c.getArgument(0)));
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"local","cares","backup"})
    void minorsNeedBothProviderSpecificNoticesAndSupervisedEnrollment(String mode) {
        configureProvider("local".equals(mode)?"local":"cares","backup".equals(mode)?"local":"none");
        var g=minor();
        var response=json.createObjectNode().put("qualityPassed",true);
        if("local".equals(mode)) response=(tools.jackson.databind.node.ObjectNode)gateway.enroll(List.of());
        else {
            response.put("modelVersion","backup".equals(mode)?"cares-face-v1+test-model":"cares-face-v1");
            var templates=response.putObject("templates");
            var reference="backup".equals(mode)?templates.putObject("cares"):templates;
            reference.put("provider","cares").put("schemaVersion",1).put("subjectId","classlens_"+"a".repeat(32));
            if("backup".equals(mode)) {
                var vectors=templates.putArray("local");
                for(int i=0;i<7;i++){var v=vectors.addArray();for(int j=0;j<128;j++)v.add(j==0?1.:0.);}
            }
            when(gateway.enroll(anyList())).thenReturn(response);
        }
        clearInvocations(gateway);
        assertThatThrownBy(() -> service.consent(student.getId(),new VisionService.Consent(true,true,service.notice())))
                .isInstanceOf(ResponseStatusException.class);
        own();
        assertThat(service.profile(student.getId()).ownConsentActive()).isTrue();
        assertThat(service.profile(student.getId()).guardianLinkReady()).isTrue();
        blocked();
        assertThat(service.roster(teacher.getId(),session.getId()).getFirst().get("consentActive")).isEqualTo(false);
        assertThatThrownBy(() -> service.recognize(teacher.getId(),session.getId(),UUID.randomUUID(),image,true)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> service.enroll(teacher.getId(),student.getId(),true,Collections.nCopies(7,image)))
                .isInstanceOf(ResponseStatusException.class);
        verify(gateway,never()).enroll(anyList());
        String token=grantLink();
        assertThat(proofs.inspect(token).noticeVersion()).isEqualTo(facePolicy.guardianNotice());
        assertThat(proofs.inspect(token).provider()).isEqualTo(provider.provider());
        // Face grants never manufacture signup permission.
        new org.springframework.transaction.support.TransactionTemplate(manager).executeWithoutResult(t ->
                em.createQuery("update StudentGuardian g set g.signupConsentedAt=null where g.studentId=:id")
                    .setParameter("id",student.getId()).executeUpdate());
        guardianFaces.confirm(token,true,false,facePolicy.guardianNotice());
        assertThat(guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow().getSignupConsentedAt()).isNull();
        service.enroll(teacher.getId(),student.getId(),true,Collections.nCopies(7,image));
        var stored=profiles.findById(student.getId()).orElseThrow();
        assertThat(service.profile(student.getId()).enrolled()).isTrue();
        assertThat(service.kioskProfileMatches(student.getId(),stored.revision.toString())).isTrue();
        service.withdrawFace(student.getId(),"STUDENT",student.getId());
        assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isNull();
        blocked();
    }
    @Test void providerChangeInvalidatesIssuedLinksAndBothConsents() {
        minor();own();String token=grantLink();
        configureProvider("cares","none");
        assertThatThrownBy(() -> proofs.inspect(token)).hasMessageContaining("invalid");
        assertThat(service.profile(student.getId()).ownConsentActive()).isFalse();
        configureProvider("local","none");grant();
        configureProvider("cares","none");blocked();
    }
    @Test void caresReferenceConsentDoesNotAuthorizeUndisclosedBackupTemplates() {
        configureProvider("cares","none");minor();own();grant();
        var p=profiles.findById(student.getId()).orElseThrow();p.modelVersion="cares-face-v1";p.encryptedTemplates="test-placeholder";profiles.saveAndFlush(p);
        configureProvider("cares","local");
        assertThat(service.faceReadyStudentIds(List.of(student.getId()))).containsExactly(student.getId());
        assertThatThrownBy(() -> service.enroll(teacher.getId(),student.getId(),true,Collections.nCopies(7,image)))
                .isInstanceOf(ResponseStatusException.class);
        p=profiles.findById(student.getId()).orElseThrow();p.modelVersion="test-model";profiles.saveAndFlush(p);
        blocked();
        service.purge();
        assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isEqualTo("test-placeholder");
    }
    @Test void turningOffMinorFaceUseDoesNotEraseTemplates() {
        minorEnroll();
        UUID id = student.getId();
        var before = profiles.findById(id).orElseThrow();
        var disabledPolicy = new GuardianFacePolicy(em, provider, false);
        assertThat(disabledPolicy.eligible(id, before.noticeVersion, before.modelVersion)).isFalse();
        new VisionPayloadRetention(profiles, reviews, checkinRows, em, manager, disabledPolicy).purge();
        var after = profiles.findById(id).orElseThrow();
        assertThat(after.encryptedTemplates).isNotBlank().isEqualTo(before.encryptedTemplates);
        assertThat(after.revision).isEqualTo(before.revision);
        assertThat(service.faceReadyStudentIds(List.of(id))).containsExactly(id);
    }
    @Test void lostGuardianPermissionStillErasesTemplatesWhileProviderIsUnavailable() {
        minorEnroll();
        clearRelationshipConfirmation();
        configureProvider("cares","none");
        service.purge();
        assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isNull();
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"APPROVED,consent","APPROVED,template","PENDING,consent","PENDING,template"})
    void visionProfileBlocksFirstMinorDobUntilSharedWithdrawal(String status,String material) {
        service.consent(student.getId(),new VisionService.Consent(true,true,service.notice()));
        var p=profiles.findById(student.getId()).orElseThrow();
        if("template".equals(material)){p.revokedAt=Instant.now();p.modelVersion="cares-face-v1";p.encryptedTemplates="test-reference";profiles.saveAndFlush(p);}
        student=students.findById(student.getId()).orElseThrow();student.setApprovalStatus(status);student=students.saveAndFlush(student);
        var input=new io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput(
                LocalDate.now(SessionClock.AUCKLAND).minusYears(12),"","","","",List.of(
                new io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput.GuardianInput(
                        "Guardian","Parent",UUID.randomUUID()+"@guardian.test","0211234567")));
        long version=student.getVersion();
        assertThatThrownBy(() -> signupProfiles.update(student.getId(),
                new io.github.huijingmen.softeng789.classroommonitoring.dto.UpdateSelfProfileRequest(version,input,true,"registration-guardian-contact-v1")))
                .hasMessageContaining("APPROVED".equals(status)?"Use manual attendance and withdraw face-data consent":"pending registration");
        service.withdrawFace(student.getId(),"STUDENT",student.getId());
        var current=students.findById(student.getId()).orElseThrow();
        assertThat(signupProfiles.update(student.getId(),
                new io.github.huijingmen.softeng789.classroommonitoring.dto.UpdateSelfProfileRequest(current.getVersion(),input,true,"registration-guardian-contact-v1")).dateOfBirth())
                .isEqualTo(input.dateOfBirth());
    }
    @Test void secondaryUnverifiedGuardianCanWithdrawAndChangedStudentSetInvalidatesLink() {
        minorEnroll();String email=UUID.randomUUID()+"@secondary.test";
        var g=new StudentGuardian(student.getId(),3);g.replace("Secondary","Parent",email,"0211234567");guardians.saveAndFlush(g);
        linkRequests.request(email,AccountLinkPurpose.GUARDIAN_FACE_WITHDRAWAL);worker.deliverNext();String token=inbox.take(email);
        assertThat(proofs.inspect(token).studentNames()).containsExactly(student.getFullName());
        guardianFaces.confirm(token,false,true,GuardianFacePolicy.WITHDRAWAL_NOTICE);blocked();
        linkRequests.request(email,AccountLinkPurpose.GUARDIAN_FACE_WITHDRAWAL);worker.deliverNext();String stale=inbox.take(email);
        g=guardians.findByStudentIdOrderByPosition(student.getId()).stream().filter(x -> x.getPosition()==3).findFirst().orElseThrow();
        guardians.delete(g);
        assertThatThrownBy(() -> proofs.inspect(stale)).hasMessageContaining("invalid");
    }
    @Test void faceConfirmationIgnoresSignupPermissionAndAdminRoutesAreAdminOnly() throws Exception {
        minor();own();String token=grantLink();
        var body=new HashMap<String,Object>();body.put("token",token);body.put("noticeVersion",facePolicy.guardianNotice());body.put("signupPermission",true);
        mvc.perform(post("/api/auth/account-links/confirm-contact").with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf().asHeader())
                .contentType("application/json").content(json.writeValueAsString(body))).andExpect(status().isBadRequest());
        assertThat(grants.findByStudentId(student.getId())).isEmpty();
        body.put("faceConsent",true);
        mvc.perform(post("/api/auth/account-links/confirm-contact").with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf().asHeader())
                .contentType("application/json").content(json.writeValueAsString(body))).andExpect(status().isNoContent());
        mvc.perform(post("/api/admin/guardian-face/inspect")
                .with(io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession(teacherToken))
                .contentType("application/json").content(json.writeValueAsString(Map.of("query",student.getStudentNumber()))))
                .andExpect(status().isForbidden());
        var admin=new Teacher();admin.setStaffNumber(UUID.randomUUID().toString());admin.setEmail(UUID.randomUUID()+"@staff.test");
        admin.setName("Admin");admin.setRole("ADMIN");admin=teachers.saveAndFlush(admin);
        String adminToken="Bearer "+auth.issueToken("ADMIN",admin.getId(),admin.getName(),admin.getEmail(),"APPROVED").token();
        student=students.findById(student.getId()).orElseThrow();student.setStudentNumber(null);student.setApprovalStatus("PENDING");students.saveAndFlush(student);
        mvc.perform(post("/api/admin/guardian-face/inspect")
                .with(io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession(adminToken))
                .contentType("application/json").content(json.writeValueAsString(Map.of("query"," "+student.getUniversityEmail().toUpperCase(Locale.ROOT)+" "))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.approvalStatus").value("PENDING")).andExpect(jsonPath("$.studentNumber").isEmpty());
        mvc.perform(post("/api/admin/guardian-face/withdraw")
                .with(io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession(adminToken))
                .contentType("application/json").content(json.writeValueAsString(Map.of("studentId",student.getId(),"method","PHONE","guardianRequested",true))))
                .andExpect(status().isNoContent());
        UUID adminId=admin.getId();
        assertThat(grants.findByStudentId(student.getId())).allMatch(g -> adminId.equals(g.getWithdrawnBy()) && "ADMIN_PHONE".equals(g.getWithdrawalMethod()));
    }

    @Test void mailboxWithdrawalHasItsOwnQuotaAndUniformAcceptedBody() throws Exception {
        minor();
        String email=guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow().getEmail();
        // Exhaust account-mail admission; withdrawal still has its own three requests.
        for(int i=0;i<3;i++) guardianFaces.request(student.getId());
        String matched=null;
        for(int i=0;i<3;i++) {
            var response=mvc.perform(post("/api/auth/account-links").with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf().asHeader())
                    .contentType("application/json").content(json.writeValueAsString(Map.of("purpose","GUARDIAN_FACE_WITHDRAWAL","email",email))))
                    .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
            matched=response;
        }
        String unknown=mvc.perform(post("/api/auth/account-links").with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf().asHeader())
                .contentType("application/json").content(json.writeValueAsString(Map.of("purpose","GUARDIAN_FACE_WITHDRAWAL","email",UUID.randomUUID()+"@unknown.test"))))
                .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        assertThat(unknown).isEqualTo(matched);
        mvc.perform(post("/api/auth/account-links").with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf().asHeader())
                .contentType("application/json").content(json.writeValueAsString(Map.of("purpose","GUARDIAN_FACE_WITHDRAWAL","email",email.toUpperCase(Locale.ROOT)))))
                .andExpect(status().isTooManyRequests()).andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andExpect(jsonPath("$.detail").value("Too many guardian withdrawal requests. Please contact the school for help."));
        mvc.perform(post("/api/auth/signup/guardian-face")
                .with(io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession(studentToken)))
                .andExpect(status().isTooManyRequests()).andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andExpect(jsonPath("$.detail").value("Too many guardian face-consent requests. Please wait one hour and try again."));
    }

    @Test void pendingManualSwitchErasesPayloadAndRecordsOnlyTheActualWithdrawal() {
        student.setApprovalStatus("PENDING");students.saveAndFlush(student);
        var row=new RegistrationFace();row.studentId=student.getId();row.attendanceMode="FACE";row.state="PENDING";
        row.encryptedPayload="synthetic-pending-payload";row.noticeVersion=RegistrationFaceService.NOTICE;
        row.submittedAt=Instant.now();row.expiresAt=Instant.now().plusSeconds(3600);registrationRows.saveAndFlush(row);
        registrationFaces.useManual(student.getId());
        assertThat(registrationRows.findById(student.getId()).orElseThrow().encryptedPayload).isNull();
        assertThat(registrationFaces.summary(student.getId()).attendanceMode()).isEqualTo("MANUAL");
        assertThat(grants.findByStudentId(student.getId())).hasSize(1);
        registrationFaces.useManual(student.getId());
        assertThat(grants.findByStudentId(student.getId())).hasSize(1);
    }

    @Autowired AuthService registration;
    @Test void minorClaimOfAnEnrolledRecordKeepsFourBReviewRulesAndClassIdentity() {
        enroll();
        student=students.findById(student.getId()).orElseThrow();student.setLevel(StudentLevel.LEVEL_2);
        student=students.saveAndFlush(student);String number=student.getStudentNumber();
        linkRequests.request(student.getUniversityEmail(),AccountLinkPurpose.STUDENT_REGISTRATION);worker.deliverNext();
        String proof=inbox.take(student.getUniversityEmail());
        var input=new io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput(
                LocalDate.now(SessionClock.AUCKLAND).minusYears(12),"","","","",List.of(
                new io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput.GuardianInput(
                        "Guardian","Parent",UUID.randomUUID()+"@guardian.test","0211234567")));
        var request=new io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest(
                student.getUniversityEmail(),"Claimed Student","",null,"testing-password",false,
                null,"MANUAL",false,null,proof,input,true,"registration-guardian-contact-v1","terms-v1","privacy-v1");
        var result=registration.registerStudent(request,null,List.of());
        var claimed=students.findById(result.id()).orElseThrow();
        assertThat(result.id()).isEqualTo(student.getId());assertThat(claimed.getApprovalStatus()).isEqualTo("PENDING");
        assertThat(claimed.isSignupChecksRequired()).isTrue();assertThat(claimed.getStudentNumber()).isEqualTo(number);
        assertThat(claimed.getLevel()).isEqualTo(StudentLevel.LEVEL_2);
        assertThat(enrollments.findById(enrollment.getId()).orElseThrow().getStatus()).isEqualTo(CourseEnrollment.EnrollmentStatus.ACTIVE);
        assertThat(service.profile(student.getId()).minor()).isTrue();
        assertThat(service.profile(student.getId()).consentActive()).isFalse();
        assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isNull();
        assertThatThrownBy(() -> service.consent(student.getId(),new VisionService.Consent(true,true,service.notice())))
                .isInstanceOf(ResponseStatusException.class);
    }
}
