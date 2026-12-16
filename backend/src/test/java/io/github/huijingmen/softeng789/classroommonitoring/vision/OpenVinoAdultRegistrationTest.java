package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupApproval;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupTestProfiles;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Course;
import io.github.huijingmen.softeng789.classroommonitoring.entity.CourseOffering;
import io.github.huijingmen.softeng789.classroommonitoring.repository.CourseOfferingRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.CourseRepository;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Teacher;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.TeacherRepository;
import io.github.huijingmen.softeng789.classroommonitoring.service.AuthService;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import io.github.huijingmen.softeng789.classroommonitoring.service.StudentService;
import java.time.LocalDate;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.http.HttpStatus.FORBIDDEN;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:openvino-adult-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop",
    "cv.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "cv.provider=openvino", "cv.fallback-provider=none",
    "app.vision.minor-face-enabled=true"
})
@ActiveProfiles("postgres")
class OpenVinoAdultRegistrationTest {
    @Autowired CourseRepository courses;
    @Autowired CourseOfferingRepository offerings;
    @Autowired AuthService auth;
    @Autowired RegistrationFaceRepository pending;
    @Autowired FaceProfileRepository profiles;
    @Autowired TeacherRepository teachers;
    @Autowired StudentRepository students;
    @Autowired StudentService accounts;
    @Autowired VisionService vision;
    @Autowired ObjectMapper json;
    @MockitoBean VisionGateway gateway;

    @Test void adultRegistrationUsesNewPoseCheckedEnrollmentAndBecomesKioskReadyAfterApproval() {
        when(gateway.enabled()).thenReturn(true);
        var result = json.createObjectNode().put("qualityPassed", true).put("modelVersion", VisionProviderPolicy.OPENVINO_VERSION);
        var templates = result.putArray("templates");
        for (int i = 0; i < 7; i++) {
            var vector = templates.addArray().add(1.0);
            for (int j = 1; j < 256; j++) vector.add(0.0);
        }
        when(gateway.enrollRegistration(anyList())).thenReturn(result);
        var request = new RegisterStudentRequest(UUID.randomUUID() + "@student.test", "Adult Pilot", null, null,
                "testing-password", true, null, "FACE", true,
                RegistrationFaceService.VISUAL_API_NOTICE, null, SignupTestProfiles.adult(), true,
                "registration-guardian-contact-v1", "terms-v1", "privacy-v1");
        var poses = List.of("front", "slight_left", "left", "slight_right", "right", "chin_up", "chin_down");
        String metadata = "[" + String.join(",", poses.stream().map(pose -> "{\"pose\":\"" + pose + "\"}").toList()) + "]";
        byte[] fixture = Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        List<MultipartFile> photos = poses.stream().map(pose ->
                (MultipartFile) new MockMultipartFile("images", pose + ".png", "image/png", fixture)).toList();

        UUID id = auth.registerStudent(request, metadata, photos).id();
        verify(gateway).enrollRegistration(anyList());
        verify(gateway, never()).enroll(anyList());
        assertThat(vision.faceReadyStudentIds(List.of(id))).isEmpty();
        var admin = new Teacher(); admin.setName("Pilot Admin"); admin.setRole("ADMIN");
        admin.setStaffNumber(UUID.randomUUID().toString().substring(0, 8));
        admin.setEmail(UUID.randomUUID() + "@staff.test");
        var course = new Course();
        course.setCode("PILOT");
        course.setName("Pilot");
        var offering = new CourseOffering();
        offering.setCourse(courses.save(course));
        offering.setOfferingCode("PILOT-A");
        offering.setAcademicTerm("2026");
        UUID classId = offerings.save(offering).getId();
        String revision = pending.findById(id).orElseThrow().version.toString();
        accounts.approveStudent(id, teachers.save(admin).getId(),
                new SignupApproval(true, StudentLevel.LEVEL_4, List.of(classId), null, true, revision));
        var face = profiles.findById(id).orElseThrow();
        assertThat(pending.findById(id).orElseThrow().encryptedPayload).isNull();
        assertThat(face.modelVersion).isEqualTo(VisionProviderPolicy.OPENVINO_VERSION);
        assertThat(vision.faceReadyStudentIds(List.of(id))).containsExactly(id);
        assertThat(vision.kioskProfileMatches(id, face.revision.toString())).isTrue();

        var student = students.findById(id).orElseThrow();
        student.setDateOfBirth(LocalDate.now(SessionClock.AUCKLAND).minusYears(16));
        students.save(student);
        assertThat(vision.profile(id).enabled()).isFalse();
        assertThat(vision.faceReadyStudentIds(List.of(id))).isEmpty();
        assertThat(vision.kioskProfileMatches(id, face.revision.toString())).isFalse();
        assertThatExceptionOfType(ResponseStatusException.class)
                .isThrownBy(() -> vision.consent(id, new VisionService.Consent(true, true, vision.notice())))
                .satisfies(error -> assertThat(error.getStatusCode()).isEqualTo(FORBIDDEN));

        student = students.findById(id).orElseThrow();
        student.setDateOfBirth(null);
        students.save(student);
        assertThat(vision.profile(id).enabled()).isFalse();
        assertThat(vision.profile(id).enrolled()).isFalse();
        assertThat(vision.faceReadyStudentIds(List.of(id))).isEmpty();
        assertThat(vision.kioskProfileMatches(id, face.revision.toString())).isFalse();
    }
}
