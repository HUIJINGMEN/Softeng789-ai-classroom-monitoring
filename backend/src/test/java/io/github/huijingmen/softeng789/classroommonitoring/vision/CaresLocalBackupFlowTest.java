package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** CARES with the default local backup (no `cv.fallback-provider` set). */
@SpringBootTest(properties = {
    "app.vision.minor-face-enabled=false",
    "spring.datasource.url=jdbc:h2:mem:cares-backup-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop", "cv.provider=cares",
    "cv.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
})
@ActiveProfiles("postgres")
@AutoConfigureMockMvc
class CaresLocalBackupFlowTest {
    private static final String LOCAL_VERSION = "opencv-test-v1";
    private static final String COMBINED_VERSION = VisionProviderPolicy.CARES_VERSION + "+" + LOCAL_VERSION;
    @Autowired VisionService vision;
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
    @MockitoBean VisionGateway gateway;
    Student student;
    Teacher teacher;
    ClassroomSession session;
    final byte[] image = {1, 2, 3}; // Synthetic bytes, mocked gateway only.

    @BeforeEach void setup() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        teacher = new Teacher(); teacher.setStaffNumber(suffix); teacher.setEmail(suffix + "@staff.test");
        teacher.setName("Backup Teacher"); teacher.setRole("TEACHER"); teacher = teachers.save(teacher);
        student = new Student(); student.setStudentNumber(suffix); student.setUniversityEmail(suffix + "@student.test");
        student.setFirstName("Backup"); student.setLastName("Student"); student.setCourse("Lab"); student.setSeat("A1");
        student.setProgramme(""); student = students.save(student);
        Course course = new Course(); course.setCode(suffix); course.setName("Backup Course"); course = courses.save(course);
        CourseOffering offering = new CourseOffering(); offering.setCourse(course); offering.setOfferingCode(suffix);
        offering.setAcademicTerm("2026"); offering.getTeachers().add(teacher); offering = offerings.save(offering);
        CourseEnrollment member = new CourseEnrollment(); member.setStudent(student); member.setCourseOffering(offering);
        member.setStatus(CourseEnrollment.EnrollmentStatus.ACTIVE); enrollments.save(member);
        session = new ClassroomSession(); session.setCourse("Backup Class"); session.setRoom("Room"); session.setCourseOffering(offering);
        session.setTeacher(teacher); session.setDate(LocalDate.now()); session.setStartTime(Instant.now().minusSeconds(60));
        session.setEndTime(Instant.now().plusSeconds(3600)); session = sessions.save(session);
        when(gateway.enabled()).thenReturn(true);
        when(gateway.enroll(anyList())).thenReturn(combinedEnrollment());
    }

    @Test void backupIsOnByDefaultAndRegistrationAnnouncesItsNotice() throws Exception {
        assertThat(policy.hasLocalBackup()).isTrue();
        mvc.perform(get("/api/auth/registration-options")).andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("cares"))
                .andExpect(jsonPath("$.localBackup").value(true))
                .andExpect(jsonPath("$.noticeVersion").value(RegistrationFaceService.BACKUP_NOTICE));
        assertThat(vision.profile(student.getId()).localBackup()).isTrue();
        assertThat(vision.profile(student.getId()).noticeVersion()).isEqualTo(VisionService.BACKUP_NOTICE);
    }

    @Test void enrollmentStoresBothPartsOnlyUnderTheBackupNotice() {
        assertThatThrownBy(() -> vision.consent(student.getId(), new VisionService.Consent(true, true, VisionService.NOTICE)))
                .isInstanceOf(ResponseStatusException.class);
        enroll();
        FaceProfile profile = profiles.findById(student.getId()).orElseThrow();
        assertThat(profile.modelVersion).isEqualTo(COMBINED_VERSION);
        assertThat(vision.profile(student.getId()).enrolled()).isTrue();
        assertThat(vision.faceReadyStudentIds(List.of(student.getId()))).containsExactly(student.getId());
        assertThat(vision.kioskProfileMatches(student.getId(), profile.revision.toString())).isTrue();
    }

    @Test void backupTemplatesAreUnusableUnderAnOlderLaboratoryNotice() {
        enroll();
        FaceProfile profile = profiles.findById(student.getId()).orElseThrow();
        profile.noticeVersion = VisionService.NOTICE; profiles.save(profile);
        assertThat(vision.faceReadyStudentIds(List.of(student.getId()))).isEmpty();
        assertThat(vision.profile(student.getId()).enrolled()).isFalse();
        // A laboratory reference alone stays usable under the older notice.
        profile = profiles.findById(student.getId()).orElseThrow();
        profile.modelVersion = VisionProviderPolicy.CARES_VERSION; profiles.save(profile);
        assertThat(vision.faceReadyStudentIds(List.of(student.getId()))).containsExactly(student.getId());
    }

    @Test void mergedRecognitionGoesThroughTeacherReview() {
        enroll();
        when(gateway.recognize(any(), anyString())).thenAnswer(call -> {
            assertThat(call.getArgument(1, String.class)).contains(COMBINED_VERSION).doesNotContain(student.getFullName());
            ObjectNode result = json.createObjectNode().put("modelVersion", COMBINED_VERSION)
                    .put("thresholdVersion", "cares-server-decision-v1+uncalibrated-pilot:0.5:0.08")
                    .put("provider", "cares+local").put("fallback", true);
            ObjectNode face = result.putArray("faces").addObject().put("faceId", "f1").put("decision", "MATCH_CANDIDATE");
            face.putObject("box").put("x", .1).put("y", .1).put("width", .2).put("height", .2);
            face.putArray("qualityReasons");
            face.putArray("candidates").addObject().put("studentId", student.getId().toString()).putNull("similarity");
            return result;
        });
        var review = vision.recognize(teacher.getId(), session.getId(), UUID.randomUUID(), image, true);
        assertThat(review.result().path("recognition").path("provider").asText()).isEqualTo("cares+local");
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).isEmpty();
        vision.review(teacher.getId(), review.id(), new VisionService.ReviewRequest(true,
                List.of(new VisionService.Decision("f1", student.getId(), "PRESENT"))));
        assertThat(attendance.findBySession_IdAndStudent_Id(session.getId(), student.getId())).get()
                .extracting(AttendanceRecord::getStatus).isEqualTo(AttendanceRecord.AttendanceStatus.PRESENT);
    }

    private void enroll() {
        vision.consent(student.getId(), new VisionService.Consent(true, true, vision.notice()));
        vision.enroll(teacher.getId(), student.getId(), true, Collections.nCopies(7, image));
    }

    private ObjectNode combinedEnrollment() {
        ObjectNode enrollment = json.createObjectNode().put("qualityPassed", true).put("modelVersion", COMBINED_VERSION);
        ObjectNode templates = enrollment.putObject("templates");
        templates.putObject("cares").put("provider", "cares").put("schemaVersion", 1)
                .put("subjectId", "classlens_" + UUID.randomUUID().toString().replace("-", ""));
        ArrayNode local = templates.putArray("local");
        for (int i = 0; i < 7; i++) {
            ArrayNode vector = local.addArray();
            for (int j = 0; j < 128; j++) vector.add(j == i ? 1.0 : 0.0);
        }
        return enrollment;
    }
}
