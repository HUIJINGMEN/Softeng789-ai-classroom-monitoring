package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;
import static io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
    "app.vision.minor-face-enabled=false",
    "spring.datasource.url=jdbc:h2:mem:cares-vision-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop", "cv.provider=cares",
    "cv.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    // CARES only; the default local backup is covered by CaresLocalBackupFlowTest.
    "cv.fallback-provider=none"
})
@ActiveProfiles("postgres")
@AutoConfigureMockMvc
class CaresVisionTest {
    @Autowired VisionService vision;
    @Autowired StudentCheckInService checkins;
    @Autowired VisionCrypto crypto;
    @Autowired VisionProviderPolicy policy;
    @Autowired FaceProfileRepository profiles;
    @Autowired StudentRepository students;
    @Autowired TeacherRepository teachers;
    @Autowired CourseRepository courses;
    @Autowired CourseOfferingRepository offerings;
    @Autowired CourseEnrollmentRepository enrollments;
    @Autowired ClassroomSessionRepository sessions;
    @Autowired AttendanceRecordRepository attendance;
    @Autowired SessionAuthService auth;
    @Autowired ObjectMapper json;
    @Autowired MockMvc mvc;
    @Autowired jakarta.persistence.EntityManager em;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactionManager;
    @MockitoBean VisionGateway gateway;
    Student student;
    Teacher teacher;
    ClassroomSession session;
    String studentToken;
    String teacherToken;
    ObjectNode enrollment;
    byte[] image = {1, 2, 3}; // Synthetic bytes, mocked gateway only.
    final String remote = "classlens_" + UUID.randomUUID().toString().replace("-", "");

    @BeforeEach void setup() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        teacher = new Teacher(); teacher.setStaffNumber(suffix); teacher.setEmail(suffix + "@staff.test");
        teacher.setName("Lab Teacher"); teacher.setRole("TEACHER"); teacher = teachers.save(teacher);
        student = new Student(); student.setStudentNumber(suffix); student.setUniversityEmail(suffix + "@student.test");
        student.setFirstName("Lab"); student.setLastName("Student"); student.setCourse("Lab"); student.setSeat("A1"); student.setProgramme(""); student = students.save(student);
        Course course = new Course(); course.setCode(suffix); course.setName("Lab Course"); course = courses.save(course);
        CourseOffering offering = new CourseOffering(); offering.setCourse(course); offering.setOfferingCode(suffix);
        offering.setAcademicTerm("2026"); offering.getTeachers().add(teacher); offering = offerings.save(offering);
        CourseEnrollment member = new CourseEnrollment(); member.setStudent(student); member.setCourseOffering(offering);
        member.setStatus(CourseEnrollment.EnrollmentStatus.ACTIVE); enrollments.save(member);
        session = new ClassroomSession(); session.setCourse("Lab Class"); session.setRoom("Room"); session.setCourseOffering(offering); session.setTeacher(teacher);
        // Kiosk launch compares the session date with today in Auckland, even on UTC CI runners.
        Instant now = Instant.now();
        session.setDate(now.atZone(SessionClock.AUCKLAND).toLocalDate());
        session.setStartTime(now.minusSeconds(60)); session.setEndTime(now.plusSeconds(3600)); session = sessions.save(session);
        studentToken = "Bearer " + auth.issueToken("STUDENT", student.getId(), student.getFullName(), student.getUniversityEmail(), "APPROVED").token();
        teacherToken = "Bearer " + auth.issueToken("TEACHER", teacher.getId(), teacher.getName(), teacher.getEmail(), "APPROVED").token();
        when(gateway.enabled()).thenReturn(true);
        enrollment = json.createObjectNode().put("qualityPassed", true).put("modelVersion", VisionProviderPolicy.CARES_VERSION);
        enrollment.putObject("templates").put("provider", "cares").put("schemaVersion", 1).put("subjectId", remote);
        when(gateway.enroll(anyList())).thenReturn(enrollment);
        when(gateway.recognize(any(), anyString())).thenAnswer(call -> {
            assertThat(call.getArgument(1, String.class)).contains(remote).doesNotContain(student.getFullName(), student.getUniversityEmail());
            var result = json.createObjectNode().put("modelVersion", VisionProviderPolicy.CARES_VERSION).put("thresholdVersion", "cares-server-decision-v1");
            var face = result.putArray("faces").addObject().put("faceId", "f1").put("decision", "MATCH_CANDIDATE");
            face.putObject("box").put("x", .1).put("y", .1).put("width", .2).put("height", .2);
            face.putArray("qualityReasons");
            face.putArray("candidates").addObject().put("studentId", student.getId().toString()).putNull("similarity");
            return result;
        });
    }

    void enroll() {
        vision.consent(student.getId(), new VisionService.Consent(true, true, VisionService.NOTICE));
        vision.enroll(teacher.getId(), student.getId(), true, Collections.nCopies(7, image));
    }

    @Test void referenceIsEncryptedAndAttendanceStillRequiresReview() {
        enroll();
        FaceProfile p = profiles.findById(student.getId()).orElseThrow();
        assertThat(p.encryptedTemplates).doesNotContain(remote);
        assertThat(crypto.decrypt("template:" + student.getId(), p.encryptedTemplates)).contains(remote);
        assertThat(vision.profile(student.getId()).provider()).isEqualTo("cares");
        var review = vision.recognize(teacher.getId(), session.getId(), UUID.randomUUID(), image, true);
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).isEmpty();
        assertThat(review.result().toString()).doesNotContain(remote, "templates");
        var decision = new VisionService.ReviewRequest(true, List.of(new VisionService.Decision("f1", student.getId(), "PRESENT")));
        vision.review(teacher.getId(), review.id(), decision);
        vision.review(teacher.getId(), review.id(), decision);
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).get()
                .extracting(AttendanceRecord::getStatus).isEqualTo(AttendanceRecord.AttendanceStatus.PRESENT);
    }

    @Test void selfCheckInUsesReferenceAndWithdrawalInvalidatesPendingRequests() {
        enroll();
        var request = checkins.submit(student.getId(), session.getId(), UUID.randomUUID(), image, true);
        assertThat(request.state()).isEqualTo("PENDING");
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).isEmpty();
        vision.consent(student.getId(), new VisionService.Consent(false, false, null));
        assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isNull();
        assertThat(checkins.workspace(student.getId()).ready()).isFalse();
    }

    @Test void oldProfileIsPreservedButNotUsedByLaboratoryProvider() {
        enroll();
        FaceProfile current = profiles.findById(student.getId()).orElseThrow();
        assertThat(vision.faceReadyStudentIds(List.of(student.getId()))).containsExactly(student.getId());
        assertThat(vision.kioskProfileMatches(student.getId(), current.revision.toString())).isTrue();
        FaceProfile p = profiles.findById(student.getId()).orElseThrow();
        p.modelVersion = "legacy-local-model"; p.encryptedTemplates = "legacy-ciphertext-preserved"; profiles.save(p);
        assertThat(vision.profile(student.getId()).enrolled()).isFalse();
        assertThat(checkins.workspace(student.getId()).ready()).isFalse();
        assertThat(vision.faceReadyStudentIds(List.of(student.getId()))).isEmpty();
        assertThat(vision.kioskProfileMatches(student.getId(), p.revision.toString())).isFalse();
        assertThat(profiles.findById(student.getId()).orElseThrow().encryptedTemplates).isEqualTo("legacy-ciphertext-preserved");
        clearInvocations(gateway);
        assertThatThrownBy(() -> checkins.submit(student.getId(), session.getId(), UUID.randomUUID(), image, true)).isInstanceOf(ResponseStatusException.class);
        verify(gateway, never()).recognize(any(), anyString());
    }

    @Test void kioskReadinessRequiresTheLaboratoryNoticeEvenWithALaboratoryReference() {
        enroll();
        FaceProfile p = profiles.findById(student.getId()).orElseThrow();
        p.noticeVersion = "adult-pilot-v1"; profiles.save(p);
        assertThat(vision.faceReadyStudentIds(List.of(student.getId()))).isEmpty();
        assertThat(vision.kioskProfileMatches(student.getId(), p.revision.toString())).isFalse();
        assertThat(vision.profile(student.getId()).enrolled()).isFalse();
    }

    @Test void laboratoryKioskAcceptsNameOnlyCandidatesAndRecordsAttendanceOnStudentConfirmation() throws Exception {
        enroll();
        var tx = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        UUID campusId = tx.execute(s -> {
            var campus = new Campus(); campus.setName("Synthetic CARES " + UUID.randomUUID());
            em.persist(campus); return campus.getId();
        });
        var launch = json.createObjectNode().put("sessionId", session.getId().toString())
                .put("campusId", campusId.toString()).put("locationLabel", "Synthetic entrance")
                .put("lateAfterMinutes", 10).put("deviceConfirmed", true);
        var launched = mvc.perform(post("/api/kiosk/sessions").with(browserSession(teacherToken))
                .contentType("application/json").content(launch.toString())).andExpect(status().isCreated()).andReturn();
        var body = json.readTree(launched.getResponse().getContentAsString());
        UUID kiosk = UUID.fromString(body.path("kioskSessionId").asText());
        String token = auth.issueTokenUntil("KIOSK", kiosk, "Synthetic entrance", null, "APPROVED",
                Instant.parse(body.path("expiresAt").asText())).token();
        mvc.perform(get("/api/kiosk/device").with(browserSession(token))).andExpect(status().isOk())
                .andExpect(jsonPath("$.visionProvider").value("cares"));
        byte[] jpeg = {(byte) 255, (byte) 216, (byte) 255, 1, 2, 3};
        var capture = mvc.perform(multipart("/api/kiosk/device/captures")
                .file(new MockMultipartFile("image", "synthetic.jpg", "image/jpeg", jpeg))
                .header("Idempotency-Key", UUID.randomUUID()).with(browserSession(token)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.outcome").value("CANDIDATES")).andReturn();
        var result = json.readTree(capture.getResponse().getContentAsString());
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).isEmpty();
        String endpoint = "/api/kiosk/device/attempts/" + result.path("attemptId").asText() + "/confirm";
        String choice = json.createObjectNode().put("candidateId", result.path("candidates").get(0).path("candidateId").asText()).toString();
        for (int repeat = 0; repeat < 2; repeat++)
            mvc.perform(post(endpoint).with(browserSession(token)).contentType("application/json").content(choice))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.result").value("CONFIRMED"));
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).get()
                .extracting(AttendanceRecord::getSource).isEqualTo(AttendanceRecord.AttendanceSource.KIOSK);
    }

    @Test void contractAndPolicyRejectInvalidOrMixedProviderPayloads() {
        assertThat(FaceEnrollmentContract.valid(enrollment)).isTrue();
        ((ObjectNode) enrollment.path("templates")).put("subjectId", "../../private");
        assertThat(FaceEnrollmentContract.valid(enrollment)).isFalse();
        assertThat(policy.supports("legacy-local-model")).isFalse();
        assertThat(new VisionProviderPolicy("local").supports(VisionProviderPolicy.CARES_VERSION)).isFalse();
        assertThatThrownBy(() -> new VisionProviderPolicy("automatic")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test void cameraFrameRequiresSelfConsentAndCsrfWithoutChangingAttendance() throws Exception {
        var result = json.createObjectNode().put("count", 0); result.putArray("boxes");
        var pose = result.putObject("pose").put("provider", "cares"); pose.putArray("keypoints"); pose.putArray("events");
        when(gateway.frame(any())).thenReturn(result);
        var file = new MockMultipartFile("image", "frame.jpg", "image/jpeg", image);
        String path = "/api/vision/students/" + student.getId() + "/camera-frame";
        mvc.perform(multipart(path).file(file).param("adultConfirmed", "true").param("laboratoryProcessingConsent", "true"))
                .andExpect(status().isForbidden());
        mvc.perform(multipart(path).file(file).with(browserSession(teacherToken)).param("adultConfirmed", "true").param("laboratoryProcessingConsent", "true"))
                .andExpect(status().isForbidden());
        mvc.perform(multipart(path).file(file).with(browserSession(studentToken)).param("adultConfirmed", "true").param("laboratoryProcessingConsent", "false"))
                .andExpect(status().isBadRequest());
        mvc.perform(multipart(path).file(file).with(browserSession(studentToken)).param("adultConfirmed", "true").param("laboratoryProcessingConsent", "true"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"));
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).isEmpty();
    }
}
