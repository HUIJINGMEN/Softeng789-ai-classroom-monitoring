package io.github.huijingmen.softeng789.classroommonitoring.service;

import tools.jackson.databind.json.JsonMapper;
import io.github.huijingmen.softeng789.classroommonitoring.dto.AiFaceEnrollmentResponse;
import io.github.huijingmen.softeng789.classroommonitoring.dto.FaceEnrollmentCaptureMetadata;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Course;
import io.github.huijingmen.softeng789.classroommonitoring.entity.CourseEnrollment;
import io.github.huijingmen.softeng789.classroommonitoring.entity.CourseOffering;
import io.github.huijingmen.softeng789.classroommonitoring.entity.FaceEnrollmentStatus;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Teacher;
import io.github.huijingmen.softeng789.classroommonitoring.repository.CourseEnrollmentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.CourseOfferingRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.CourseRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.FaceEnrollmentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.TeacherRepository;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.AccountLinkRepository;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import io.github.huijingmen.softeng789.classroommonitoring.studentnumber.StudentNumberService;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import jakarta.servlet.http.Cookie;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:student-registration-face-gate;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "app.storage.face-enrollment-dir=target/test-student-registration-face-gate",
        "app.auth.account-email.provider=disabled"
})
@ActiveProfiles("postgres")
@Import(StudentRegistrationFaceGateTest.GatewayConfiguration.class)
@AutoConfigureMockMvc
class StudentRegistrationFaceGateTest {
    @Autowired MockMvc mvc;
    @Autowired StudentNumberService studentNumbers;
    private final java.util.Map<String, String> reservedNumbers = new java.util.HashMap<>();
    @Autowired AccountLinkRepository accountLinks;
    @Autowired TeacherRepository teachers;
    private static final Path STORAGE_ROOT = Path.of("target/test-student-registration-face-gate");
    private static final byte[] SAMPLE_IMAGE = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
    private static final List<String> POSES = List.of(
            "front", "slight_left", "left", "slight_right", "right", "chin_up", "chin_down");

    @Autowired
    private AuthService authService;
    @Autowired
    private StudentRepository studentRepository;
    @Autowired
    private CourseRepository courseRepository;
    @Autowired
    private CourseOfferingRepository courseOfferingRepository;
    @Autowired
    private CourseEnrollmentRepository courseEnrollmentRepository;
    @Autowired
    private FaceEnrollmentRepository faceEnrollmentRepository;
    @Autowired
    private ControllableFaceEnrollmentGateway gateway;
    @Autowired
    private JsonMapper objectMapper;

    private CourseOffering offering;

    @BeforeEach
    void setUp() throws IOException {
        faceEnrollmentRepository.deleteAll();
        courseEnrollmentRepository.deleteAll();
        studentRepository.deleteAll();
        courseOfferingRepository.deleteAll();
        courseRepository.deleteAll();
        gateway.reset();
        deleteStorage();

        Course course = new Course();
        course.setCode("SOFTENG 789");
        course.setName("Research Project");
        course = courseRepository.save(course);
        offering = new CourseOffering();
        offering.setCourse(course);
        offering.setOfferingCode("SOFTENG-789-2026");
        offering.setAcademicTerm("2026 Teaching Year");
        offering.setStatus("ACTIVE");
        offering = courseOfferingRepository.save(offering);
    }

    @AfterAll
    static void cleanUpStorage() throws IOException {
        deleteStorage();
    }

    @Test
    void rejectedFaceVerificationCreatesNoRegistrationRequest() throws Exception {
        gateway.reject();

        assertThatThrownBy(() -> authService.registerStudent(
                request("FACE-REJECTED", "face-rejected@aucklanduni.ac.nz"),
                captureMetadataJson(),
                captureImages()))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("Face verification did not pass");

        assertNoRegistrationWasCreated(number("FACE-REJECTED"));
    }

    @Test
    void mismatchedProviderIdentityCreatesNoRegistrationRequest() throws Exception {
        gateway.returnMismatchedIdentity();

        assertThatThrownBy(() -> authService.registerStudent(
                request("FACE-MISMATCH", "face-mismatch@aucklanduni.ac.nz"),
                captureMetadataJson(),
                captureImages()))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("mismatched result");

        assertNoRegistrationWasCreated(number("FACE-MISMATCH"));
    }

    @Test
    void unavailableProviderCreatesNoRegistrationRequest() throws Exception {
        gateway.becomeUnavailable();

        assertThatThrownBy(() -> authService.registerStudent(
                request("FACE-UNAVAILABLE", "face-unavailable@aucklanduni.ac.nz"),
                captureMetadataJson(),
                captureImages()))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("temporarily unavailable");

        assertNoRegistrationWasCreated(number("FACE-UNAVAILABLE"));
    }

    @Test
    void verifiedFaceCreatesPendingRegistrationWithVerifiedEnrollment() throws Exception {
        authService.registerStudent(
                request("FACE-VERIFIED", "face-verified@aucklanduni.ac.nz"),
                captureMetadataJson(),
                captureImages());

        Student student = studentRepository.findByStudentNumberIgnoreCase(number("FACE-VERIFIED")).orElseThrow();
        assertThat(gateway.transactionObserved()).isFalse();
        assertThat(student.getApprovalStatus()).isEqualTo("PENDING");
        assertThat(student.getFaceEnrollmentStatus()).isEqualTo(FaceEnrollmentStatus.VERIFIED);
        assertThat(courseEnrollmentRepository
                .findByStudent_IdAndStatus(student.getId(), CourseEnrollment.EnrollmentStatus.PENDING))
                .isEmpty();
        assertThat(student.getLevel()).isEqualTo(StudentLevel.UNSET);
        assertThat(student.getCourse()).isEmpty();
        assertThat(faceEnrollmentRepository.findByStudent_Id(student.getId()).orElseThrow().getStatus())
                .isEqualTo(FaceEnrollmentStatus.VERIFIED);
    }

    @Test void publicRegistrationWorksWithoutEmailProofOrMailAndCannotSkipApproval() throws Exception {
        long mailRequests = accountLinks.count();
        var proof = mvc.perform(get("/api/auth/csrf")).andExpect(status().isOk()).andReturn();
        String cookie = proof.getResponse().getHeaders("Set-Cookie").stream()
                .filter(value -> value.startsWith("classlens-csrf=")).findFirst().orElseThrow();
        String csrf = objectMapper.readTree(proof.getResponse().getContentAsString()).get("token").stringValue();
        var registration = objectMapper.valueToTree(request("DIRECT-HTTP", "direct-http@example.test"));
        ((tools.jackson.databind.node.ObjectNode) registration).remove("emailProof");
        var upload = multipart("/api/auth/register/student")
                .file(new MockMultipartFile("registration", "", "application/json", objectMapper.writeValueAsBytes(registration)))
                .file(new MockMultipartFile("metadata", "", "text/plain", captureMetadataJson().getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                .cookie(new Cookie("classlens-csrf", cookie.substring("classlens-csrf=".length(), cookie.indexOf(';'))))
                .header("X-CSRF-TOKEN", csrf);
        for (MultipartFile image : captureImages()) upload.file((MockMultipartFile) image);
        var created = mvc.perform(upload).andExpect(status().isCreated())
                .andExpect(jsonPath("$.approvalStatus").value("PENDING"))
                .andExpect(jsonPath("$.token").doesNotExist()).andReturn();
        String session = created.getResponse().getHeaders("Set-Cookie").stream()
                .filter(value -> value.startsWith("classlens-session=")).findFirst().orElseThrow();
        var student = studentRepository.findByStudentNumberIgnoreCase(number("DIRECT-HTTP")).orElseThrow();
        mvc.perform(get("/api/students/" + student.getId()).cookie(new Cookie("classlens-session",
                session.substring("classlens-session=".length(), session.indexOf(';')))))
                .andExpect(status().isForbidden());
        assertThat(student.getFaceEnrollmentStatus()).isEqualTo(FaceEnrollmentStatus.VERIFIED);
        assertThat(accountLinks.count()).isEqualTo(mailRequests);
    }

    @Test void removingNewStudentEmailVerificationDoesNotAllowClaimingAnExistingAccount() throws Exception {
        var existing = new Student(); existing.setStudentNumber("EXISTING-STUDENT");
        existing.setUniversityEmail("existing@example.test"); existing.setFirstName("Original"); existing.setLastName("Student");
        existing.setCourse("SOFTENG 789"); existing.setSeat("A1"); existing.setProgramme("Engineering");
        existing = studentRepository.saveAndFlush(existing);
        var existingId = existing.getId();
        assertThatThrownBy(() -> authService.registerStudent(request("EXISTING-STUDENT", "existing@example.test", null),
                captureMetadataJson(), captureImages())).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("already exists");
        var unchanged = studentRepository.findById(existingId).orElseThrow();
        assertThat(unchanged.getPasswordHash()).isNull();
        assertThat(unchanged.getFirstName()).isEqualTo("Original");
        assertThat(courseEnrollmentRepository.count()).isZero();
        assertThat(faceEnrollmentRepository.count()).isZero();
    }

    @Test void aNewRegistrationMustUseTheStudentIdReservedForItsForm() throws Exception {
        var reserved = studentNumbers.reserve();
        assertThatThrownBy(() -> authService.registerStudent(request(reserved.studentNumber(), "no-token@example.test", null),
                captureMetadataJson(), captureImages())).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("Reload the page");
        assertThatThrownBy(() -> authService.registerStudent(request("261130998", "made-up@example.test", reserved.reservationToken()),
                captureMetadataJson(), captureImages())).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("Reload the page");
        assertNoRegistrationWasCreated(reserved.studentNumber());

        authService.registerStudent(request(reserved.studentNumber(), "first-use@example.test", reserved.reservationToken()),
                captureMetadataJson(), captureImages());
        assertThat(studentRepository.findByStudentNumberIgnoreCase(reserved.studentNumber())).isPresent();
        assertThat(studentNumbers.isReserved(reserved.studentNumber())).isFalse();
        assertThatThrownBy(() -> authService.registerStudent(request(reserved.studentNumber(), "second-use@example.test", reserved.reservationToken()),
                captureMetadataJson(), captureImages())).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("already registered");
    }

    @Test void studentRegistrationCannotReuseAStaffEmail() throws Exception {
        var teacher = new Teacher(); teacher.setStaffNumber(UUID.randomUUID().toString());
        teacher.setName("Existing staff"); teacher.setEmail("staff-" + UUID.randomUUID() + "@example.test");
        teacher = teachers.saveAndFlush(teacher);
        String staffEmail = teacher.getEmail();
        assertThatThrownBy(() -> authService.registerStudent(request("STAFF-COLLISION", staffEmail),
                captureMetadataJson(), captureImages())).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("staff account");
        assertNoRegistrationWasCreated(number("STAFF-COLLISION"));
    }

    /** A registration using a newly reserved school student ID; {@code label} names it in assertions. */
    private RegisterStudentRequest request(String label, String email) {
        var reserved = studentNumbers.reserve();
        reservedNumbers.put(label, reserved.studentNumber());
        return request(reserved.studentNumber(), email, reserved.reservationToken());
    }

    private String number(String label) {
        return reservedNumbers.get(label);
    }

    private RegisterStudentRequest request(String studentNumber, String email, String reservationToken) {
        return new RegisterStudentRequest(
                studentNumber,
                email,
                "Verified Student",
                "SOFTENG 789",
                List.of(offering.getId()),
                "secure-password",
                true,
                StudentLevel.LEVEL_4,
                null, false, null, null,
                List.of(new io.github.huijingmen.softeng789.classroommonitoring.dto.ParentContactRequest("+64 21 123 4567", "parent@example.test")),
                true, "registration-parent-contact-v1", reservationToken
        );
    }

    private void assertNoRegistrationWasCreated(String studentNumber) {
        assertThat(gateway.transactionObserved()).isFalse();
        assertThat(studentRepository.findByStudentNumberIgnoreCase(studentNumber)).isEmpty();
        assertThat(courseEnrollmentRepository.count()).isZero();
        assertThat(faceEnrollmentRepository.count()).isZero();
    }

    private String captureMetadataJson() throws Exception {
        List<FaceEnrollmentCaptureMetadata> metadata = POSES.stream()
                .map(pose -> new FaceEnrollmentCaptureMetadata(
                        pose, pose, 0.9, 0.9, "2026-09-29T10:00:00Z", false))
                .toList();
        return objectMapper.writeValueAsString(metadata);
    }

    private List<MultipartFile> captureImages() {
        return POSES.stream()
                .map(pose -> (MultipartFile) new MockMultipartFile(
                        "images", pose + ".png", "image/png", SAMPLE_IMAGE))
                .toList();
    }

    private static void deleteStorage() throws IOException {
        if (!Files.exists(STORAGE_ROOT)) {
            return;
        }
        try (Stream<Path> paths = Files.walk(STORAGE_ROOT)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) {
                Files.deleteIfExists(path);
            }
        }
    }

    @TestConfiguration
    static class GatewayConfiguration {
        @Bean
        @Primary
        ControllableFaceEnrollmentGateway controllableFaceEnrollmentGateway() {
            return new ControllableFaceEnrollmentGateway();
        }
    }

    static class ControllableFaceEnrollmentGateway implements FaceEnrollmentGateway {
        private final AtomicBoolean transactionObserved = new AtomicBoolean();
        private ResponseMode mode = ResponseMode.VERIFIED;

        @Override
        public AiFaceEnrollmentResponse verifyCaptures(String subjectId, List<FaceCapture> captures) {
            transactionObserved.set(TransactionSynchronizationManager.isActualTransactionActive());
            if (mode == ResponseMode.MISMATCHED_IDENTITY) {
                return new AiFaceEnrollmentResponse(
                        "another-student", true, true, "VERIFIED", "Wrong subject.", "TEST");
            }
            if (mode == ResponseMode.UNAVAILABLE) {
                return new AiFaceEnrollmentResponse(
                        subjectId, false, false, "UNAVAILABLE",
                        "Face verification is temporarily unavailable.", "TEST");
            }
            boolean accepted = mode == ResponseMode.VERIFIED;
            return new AiFaceEnrollmentResponse(
                    subjectId,
                    accepted,
                    accepted,
                    accepted ? "VERIFIED" : "FAILED",
                    accepted ? "Verified for testing." : "Face verification did not pass.",
                    "TEST"
            );
        }

        void reject() {
            mode = ResponseMode.REJECTED;
        }

        void returnMismatchedIdentity() {
            mode = ResponseMode.MISMATCHED_IDENTITY;
        }

        void becomeUnavailable() {
            mode = ResponseMode.UNAVAILABLE;
        }

        void reset() {
            mode = ResponseMode.VERIFIED;
            transactionObserved.set(false);
        }

        boolean transactionObserved() {
            return transactionObserved.get();
        }

        private enum ResponseMode {
            VERIFIED,
            REJECTED,
            MISMATCHED_IDENTITY,
            UNAVAILABLE
        }
    }
}
