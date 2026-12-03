package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.HexFormat;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE;

/**
 * Assigns school student IDs for self-registration: the Auckland date (yyMMdd) followed by a daily
 * sequence (001-999), e.g. 261130001. The number is reserved when the form opens so it can be shown
 * before submission, and only the registration holding the reservation token can use it.
 */
@Service
public class StudentNumberService {
    static final Duration RESERVATION_LIFETIME = Duration.ofHours(24);
    static final int DAILY_CAPACITY = 999;
    private static final DateTimeFormatter DATE_PREFIX = DateTimeFormatter.ofPattern("yyMMdd");

    public record Reservation(String studentNumber, String reservationToken, Instant expiresAt) { }

    private final StudentNumberReservationRepository reservations;
    private final StudentRepository students;
    private final EntityManager entityManager;
    private final TransactionTemplate transactions;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    @Autowired
    public StudentNumberService(StudentNumberReservationRepository reservations, StudentRepository students,
            EntityManager entityManager, PlatformTransactionManager transactionManager) {
        this(reservations, students, entityManager, transactionManager, Clock.systemUTC());
    }

    StudentNumberService(StudentNumberReservationRepository reservations, StudentRepository students,
            EntityManager entityManager, PlatformTransactionManager transactionManager, Clock clock) {
        this.reservations = reservations;
        this.students = students;
        this.entityManager = entityManager;
        this.transactions = new TransactionTemplate(transactionManager);
        this.transactions.setPropagationBehavior(TransactionTemplate.PROPAGATION_REQUIRES_NEW);
        this.clock = clock;
    }

    /** Reserves the next free number for today. Concurrent requests may pick the same number; the loser retries. */
    public Reservation reserve() {
        for (int attempt = 0; attempt < 5; attempt++) {
            try {
                return transactions.execute(status -> reserveNext());
            } catch (DataIntegrityViolationException | PersistenceException sameNumberTaken) {
                // The primary key rejected a number another request reserved a moment earlier.
            }
        }
        throw new ResponseStatusException(SERVICE_UNAVAILABLE, "Could not assign a student ID. Please try again.");
    }

    private Reservation reserveNext() {
        Instant now = clock.instant();
        String prefix = LocalDate.ofInstant(now, SessionClock.AUCKLAND).format(DATE_PREFIX);
        int next = Stream.concat(students.findStudentNumbersStartingWith(prefix).stream(),
                        reservations.findNumbersStartingWith(prefix).stream())
                .filter(number -> number.matches("\\d{9}"))
                .mapToInt(number -> Integer.parseInt(number.substring(6)))
                .max().orElse(0) + 1;
        if (next > DAILY_CAPACITY) throw new ResponseStatusException(SERVICE_UNAVAILABLE,
                "All of today's student IDs have been assigned. Please try again tomorrow or contact the school.");
        String number = prefix + String.format("%03d", next);
        String token = newToken();
        Instant expiresAt = now.plus(RESERVATION_LIFETIME);
        // persist, not merge: an existing row must make this insert fail rather than be overwritten.
        entityManager.persist(new StudentNumberReservation(number, hash(token), now, expiresAt));
        entityManager.flush();
        return new Reservation(number, token, expiresAt);
    }

    /** Cheap check before slow registration work (face inference). Does not lock or consume. */
    @Transactional(readOnly = true)
    public void requireUsable(String studentNumber, String token) {
        StudentNumberReservation reservation = reservations.findById(studentNumber).orElse(null);
        if (!usable(reservation, token)) throw new StudentNumberProblem();
    }

    /** Inside the registration transaction: the number moves to the student, so the reservation is removed. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void consume(String studentNumber, String token) {
        StudentNumberReservation reservation = reservations.findForUpdate(studentNumber).orElse(null);
        if (!usable(reservation, token)) throw new StudentNumberProblem();
        reservations.delete(reservation);
    }

    /** True while a registration form holds this number; staff must not assign it to someone else. */
    @Transactional(readOnly = true)
    public boolean isReserved(String studentNumber) {
        return reservations.existsByStudentNumberAndExpiresAtAfter(studentNumber.trim(), clock.instant());
    }

    @Scheduled(fixedDelay = 3_600_000)
    @Transactional
    public void purgeExpired() {
        reservations.deleteExpired(clock.instant());
    }

    private boolean usable(StudentNumberReservation reservation, String token) {
        return reservation != null && token != null && reservation.expiresAt.isAfter(clock.instant())
                && MessageDigest.isEqual(reservation.tokenHash.getBytes(StandardCharsets.US_ASCII),
                        hash(token).getBytes(StandardCharsets.US_ASCII));
    }

    private String newToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
