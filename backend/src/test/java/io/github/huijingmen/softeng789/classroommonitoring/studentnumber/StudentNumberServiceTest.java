package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import jakarta.persistence.EntityManager;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:student-number-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop"
})
@ActiveProfiles("postgres")
@AutoConfigureMockMvc
class StudentNumberServiceTest {
    // 30 Nov 2026 01:00 in Auckland (NZDT) is still 29 Nov in UTC: the prefix must use the Auckland date.
    private static final Instant NOW = Instant.parse("2026-11-29T12:00:00Z");
    @Autowired StudentNumberReservationRepository reservations;
    @Autowired StudentRepository students;
    @Autowired EntityManager entityManager;
    @Autowired PlatformTransactionManager transactionManager;
    @Autowired MockMvc mvc;
    MutableClock clock;
    StudentNumberService numbers;

    /** A clock the tests can move forward, to cover expiry. */
    static final class MutableClock extends Clock {
        Instant now;
        MutableClock(Instant now) { this.now = now; }
        @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    @BeforeEach void setUp() {
        reservations.deleteAll();
        students.findStudentNumbersStartingWith("2611").forEach(number ->
                students.findByStudentNumberIgnoreCase(number).ifPresent(students::delete));
        clock = new MutableClock(NOW);
        numbers = new StudentNumberService(reservations, students, entityManager, transactionManager, clock);
    }

    @Test void numbersFollowTheAucklandDateAndADailySequence() {
        assertThat(numbers.reserve().studentNumber()).isEqualTo("261130001");
        assertThat(numbers.reserve().studentNumber()).isEqualTo("261130002");
        clock.now = NOW.plus(Duration.ofDays(1));
        assertThat(numbers.reserve().studentNumber()).isEqualTo("261201001");
    }

    @Test void existingStudentNumbersAreNeverReissued() {
        student("261130050");
        assertThat(numbers.reserve().studentNumber()).isEqualTo("261130051");
    }

    @Test void aFullDayIsRefusedRatherThanReusingANumber() {
        student("261130999");
        assertThatThrownBy(() -> numbers.reserve()).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("today's student IDs");
    }

    @Test void onlyTheMatchingUnexpiredTokenCanUseTheNumber() {
        var reservation = numbers.reserve();
        assertThatThrownBy(() -> numbers.requireUsable(reservation.studentNumber(), "x".repeat(43)))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> numbers.requireUsable(reservation.studentNumber(), null))
                .isInstanceOf(ResponseStatusException.class);
        assertThatCode(() -> numbers.requireUsable(reservation.studentNumber(), reservation.reservationToken()))
                .doesNotThrowAnyException();
        assertThat(numbers.isReserved(reservation.studentNumber())).isTrue();

        clock.now = NOW.plus(StudentNumberService.RESERVATION_LIFETIME).plusSeconds(1);
        assertThatThrownBy(() -> numbers.requireUsable(reservation.studentNumber(), reservation.reservationToken()))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("Reload the page");
        assertThat(numbers.isReserved(reservation.studentNumber())).isFalse();
        // The service is built by hand here (for the clock), so the scheduled job's transaction is supplied explicitly.
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> numbers.purgeExpired());
        assertThat(reservations.findById(reservation.studentNumber())).isEmpty();
    }

    @Test void consumingRemovesTheReservationOnce() {
        var reservation = numbers.reserve();
        var transactions = new TransactionTemplate(transactionManager);
        transactions.executeWithoutResult(status -> numbers.consume(reservation.studentNumber(), reservation.reservationToken()));
        assertThat(reservations.findById(reservation.studentNumber())).isEmpty();
        assertThatThrownBy(() -> transactions.executeWithoutResult(status ->
                numbers.consume(reservation.studentNumber(), reservation.reservationToken())))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test void rejectedReservationsExposeAStableRecoveryCode() {
        var reservation = numbers.reserve();
        assertThatThrownBy(() -> numbers.requireUsable(reservation.studentNumber(), "wrong"))
                .isInstanceOfSatisfying(StudentNumberProblem.class, problem -> {
                    assertThat(problem.getStatusCode().value()).isEqualTo(409);
                    assertThat(problem.getBody().getProperties()).containsEntry("code", StudentNumberProblem.RESERVATION_INVALID);
                });
        clock.now = NOW.plus(StudentNumberService.RESERVATION_LIFETIME).plusSeconds(1);
        assertThatThrownBy(() -> numbers.requireUsable(reservation.studentNumber(), reservation.reservationToken()))
                .isInstanceOf(StudentNumberProblem.class);
        assertThatThrownBy(() -> new TransactionTemplate(transactionManager).executeWithoutResult(status ->
                numbers.consume(reservation.studentNumber(), reservation.reservationToken())))
                .isInstanceOf(StudentNumberProblem.class);
    }

    @Test void registrationReturnsTheRecoveryCodeInItsProblemJson() throws Exception {
        var reservation = numbers.reserve();
        String body = """
                {"studentNumber":"%s", "studentNumberReservation":"%s",
                 "universityEmail":"%s@example.test", "fullName":"New Student", "password":"correct-horse-battery",
                 "consentGiven":false, "parentContacts":[{"phone":"+64 21 123 4567","email":"parent@example.test"}],
                 "contactPolicyAccepted":true, "contactPolicyVersion":"registration-parent-contact-v1"}
                """.formatted(reservation.studentNumber(), "x".repeat(43), UUID.randomUUID());
        var registration = new org.springframework.mock.web.MockMultipartFile("registration", "registration.json",
                "application/json", body.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        mvc.perform(multipart("/api/auth/register/student").file(registration).with(csrf()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(StudentNumberProblem.RESERVATION_INVALID));
    }

    @Test void theTokenIsNeverStoredInPlainText() {
        var reservation = numbers.reserve();
        assertThat(reservations.findById(reservation.studentNumber()).orElseThrow().tokenHash)
                .hasSize(64).isNotEqualTo(reservation.reservationToken());
    }

    @Test void theEndpointIsPublicButNeedsCsrf() throws Exception {
        mvc.perform(post("/api/auth/student-number-reservations")).andExpect(status().isForbidden());
        mvc.perform(post("/api/auth/student-number-reservations").with(csrf()))
                .andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.studentNumber").value(org.hamcrest.Matchers.matchesPattern("\\d{9}")))
                .andExpect(jsonPath("$.reservationToken").value(org.hamcrest.Matchers.matchesPattern("[A-Za-z0-9_-]{43}")))
                .andExpect(jsonPath("$.expiresAt").exists());
    }

    @Test void oneAddressCannotDrainTheDailyNumbers() {
        var limiter = new StudentNumberReservationLimiter(Clock.fixed(NOW, ZoneOffset.UTC));
        for (int i = 0; i < StudentNumberReservationLimiter.PER_ADDRESS_PER_HOUR; i++) limiter.acquire("203.0.113.7");
        assertThatThrownBy(() -> limiter.acquire("203.0.113.7")).isInstanceOf(ResponseStatusException.class);
        assertThatCode(() -> limiter.acquire("203.0.113.8")).doesNotThrowAnyException();
    }

    private void student(String number) {
        var student = new Student();
        student.setStudentNumber(number);
        student.setUniversityEmail(UUID.randomUUID() + "@example.test");
        student.setFirstName("Existing"); student.setLastName("Student");
        student.setCourse(""); student.setSeat("Unassigned"); student.setProgramme("");
        students.saveAndFlush(student);
    }
}
