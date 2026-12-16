package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.GuardianFacePolicy;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupApproval;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupConsentPolicy;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.SignupTestProfiles;
import io.github.huijingmen.softeng789.classroommonitoring.dto.AuthResponse;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Course;
import io.github.huijingmen.softeng789.classroommonitoring.entity.CourseOffering;
import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Teacher;
import io.github.huijingmen.softeng789.classroommonitoring.repository.CourseOfferingRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.CourseRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.TeacherRepository;
import io.github.huijingmen.softeng789.classroommonitoring.service.AuthService;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import io.github.huijingmen.softeng789.classroommonitoring.service.StudentService;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.http.HttpStatus.FORBIDDEN;
import static org.springframework.http.HttpStatus.UNPROCESSABLE_ENTITY;
import static io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:openvino-adult-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop",
    "cv.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "cv.provider=openvino", "cv.fallback-provider=none",
    "app.vision.minor-face-enabled=true"
})
@ActiveProfiles("postgres")
@AutoConfigureMockMvc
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
    @Autowired MockMvc mvc;
    @Autowired RegistrationFaceService faces;
    @Autowired GuardianFacePolicy policy;
    @Autowired SignupConsentPolicy signup;
    @MockitoBean VisionGateway gateway;

    @Test void openVinoBlocksMinorFaceSignupAndDeferredCaptureEvenWithFlagEnabled() throws Exception {
        when(gateway.enabled()).thenReturn(true);
        mvc.perform(get("/api/auth/registration-options"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.minorFaceEnabled").value(false));
        assertThat(policy.minorsEnabled()).isFalse();
        var profile = new StudentProfileInput(LocalDate.now(SessionClock.AUCKLAND).minusYears(15),
                "School", "", "", "", SignupTestProfiles.adult().guardians());
        String email = UUID.randomUUID() + "@student.test";
        var deferred = new RegisterStudentRequest(email, "Minor Pilot", null, null, "testing-password",
                true, null, "FACE_LATER", false, GuardianFacePolicy.MINOR_LOCAL, null, profile, true,
                "registration-guardian-contact-v1", "terms-v1", "privacy-v1");
        assertThatExceptionOfType(ResponseStatusException.class)
                .isThrownBy(() -> auth.registerStudent(deferred, null, List.of()))
                .satisfies(e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        var manual = new RegisterStudentRequest(email, "Minor Pilot", null, null, "testing-password",
                false, null, "MANUAL", false, null, null, profile, true,
                "registration-guardian-contact-v1", "terms-v1", "privacy-v1");
        var student = auth.registerStudent(manual, null, List.of());
        // Simulate an existing Local signup after the application switches to OpenVINO.
        var row = pending.findById(student.id()).orElseThrow();
        row.attendanceMode = "FACE_LATER";
        pending.saveAndFlush(row);
        signup.register(student.id(), GuardianFacePolicy.MINOR_LOCAL);
        assertThat(signup.offered(student.id())).isFalse();
        assertThat(faces.summary(student.id()).captureAllowed()).isFalse();
        assertThatExceptionOfType(ResponseStatusException.class)
                .isThrownBy(() -> faces.submitCaptures(student.id(), true, GuardianFacePolicy.MINOR_LOCAL,
                        false, null, List.of()))
                .satisfies(e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        assertThat(signup.ownFace(student.id())).isTrue();
        verify(gateway, never()).enrollRegistration(anyList());
        verify(gateway, never()).enroll(anyList());
    }

    private void enableEnrollment() {
        when(gateway.enabled()).thenReturn(true);
        var result = json.createObjectNode().put("qualityPassed", true).put("modelVersion", VisionProviderPolicy.OPENVINO_VERSION);
        var templates = result.putArray("templates");
        for (int i = 0; i < 7; i++) {
            var vector = templates.addArray().add(1.0);
            for (int j = 1; j < 256; j++) vector.add(0.0);
        }
        when(gateway.enrollRegistration(anyList())).thenReturn(result);
    }

    private RegisterStudentRequest adult() {
        return new RegisterStudentRequest(UUID.randomUUID() + "@student.test", "Pilot " + UUID.randomUUID(), null, null,
                "testing-password", true, null, "FACE", true,
                RegistrationFaceService.VISUAL_API_NOTICE, null, SignupTestProfiles.adult(), true,
                "registration-guardian-contact-v1", "terms-v1", "privacy-v1");
    }

    private static final List<String> POSES = List.of("front", "slight_left", "left", "slight_right", "right", "chin_up", "chin_down");
    private String metadata() {
        return "[" + String.join(",", POSES.stream().map(pose -> "{\"pose\":\"" + pose + "\"}").toList()) + "]";
    }

    private List<MultipartFile> photos() {
        byte[] fixture = Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        return POSES.stream().map(pose ->
                (MultipartFile) new MockMultipartFile("images", pose + ".png", "image/png", fixture)).toList();
    }

    private AuthResponse expiredAdult() {
        enableEnrollment();
        var student = auth.registerStudent(adult(), metadata(), photos());
        var row = pending.findById(student.id()).orElseThrow();
        row.expiresAt = Instant.now().minusSeconds(1);
        pending.saveAndFlush(row);
        faces.purge();
        return student;
    }

    @Test void pendingOpenVinoCheckRequiresPoseAndUsesTheRegistrationGateway() throws Exception {
        var student = expiredAdult();
        String check = "/api/auth/students/" + student.id() + "/registration-capture-check";
        var image = new MockMultipartFile("image", "front.png", "image/png", photos().getFirst().getBytes());
        String token = "Bearer " + student.token();
        mvc.perform(multipart(check).file(image).with(browserSession(token))).andExpect(status().isBadRequest());
        mvc.perform(multipart(check).file(image).param("expectedPose", "invalid").with(browserSession(token)))
                .andExpect(status().isBadRequest());
        verify(gateway, never()).checkRegistrationCapture(any(), any());
        var result = json.createObjectNode().put("accepted", false);
        result.putArray("reasons").add("POSE_MISMATCH");
        when(gateway.checkRegistrationCapture(any(), eq("front"))).thenReturn(result);
        mvc.perform(multipart(check).file(image).param("expectedPose", "front").with(browserSession(token)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.reasons[0]").value("POSE_MISMATCH"));
        verify(gateway).checkRegistrationCapture(any(), eq("front"));
        verify(gateway, never()).checkCapture(any());
        var summary = faces.submitCaptures(student.id(), true, faces.notice(), true, metadata(), photos());
        assertThat(summary.faceSetup()).isEqualTo("PHOTOS_PENDING");
        verify(gateway, times(2)).enrollRegistration(anyList());
        verify(gateway, never()).enroll(anyList());
    }

    @Test void signupAndPendingKeepSinglePhotoRetakeDetails() throws Exception {
        var student = expiredAdult();
        String message = "Capture 3 of 7 (Left): Retake 3";
        when(gateway.enrollRegistration(anyList())).thenThrow(new ResponseStatusException(UNPROCESSABLE_ENTITY, message));
        var first = multipart("/api/auth/register/student")
                .file(new MockMultipartFile("registration", "", "application/json", json.writeValueAsBytes(adult())))
                .with(csrf());
        var retry = multipart("/api/auth/students/" + student.id() + "/registration-captures")
                .param("consentGiven", "true").param("adultConfirmed", "true").param("noticeVersion", faces.notice())
                .with(browserSession("Bearer " + student.token()));
        for (var submission : List.of(first, retry)) {
            submission.file(new MockMultipartFile("metadata", "", "text/plain", metadata().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            for (var photo : photos()) submission.file((MockMultipartFile) photo);
            mvc.perform(submission).andExpect(status().is(422)).andExpect(jsonPath("$.detail").value(message));
        }
        assertThat(pending.findById(student.id()).orElseThrow().encryptedPayload).isNull();
    }

    @Test void adultRegistrationUsesNewPoseCheckedEnrollmentAndBecomesKioskReadyAfterApproval() {
        enableEnrollment();
        UUID id = auth.registerStudent(adult(), metadata(), photos()).id();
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
        String revision = faces.review(id).photoRevision();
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
