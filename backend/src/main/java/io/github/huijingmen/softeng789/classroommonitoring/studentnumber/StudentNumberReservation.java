package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** A school student ID held for one registration form; only the SHA-256 hash of its token is stored. */
@Entity
@Table(name = "student_number_reservations")
public class StudentNumberReservation {
    @Id
    @Column(length = 32)
    String studentNumber;
    @Column(nullable = false, length = 64)
    String tokenHash;
    @Column(nullable = false)
    Instant createdAt;
    @Column(nullable = false)
    Instant expiresAt;

    protected StudentNumberReservation() { }

    StudentNumberReservation(String studentNumber, String tokenHash, Instant createdAt, Instant expiresAt) {
        this.studentNumber = studentNumber;
        this.tokenHash = tokenHash;
        this.createdAt = createdAt;
        this.expiresAt = expiresAt;
    }
}
