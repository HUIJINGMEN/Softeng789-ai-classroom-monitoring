package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface StudentNumberReservationRepository extends JpaRepository<StudentNumberReservation, String> {
    @Query("select r.studentNumber from StudentNumberReservation r where r.studentNumber like concat(:prefix, '%')")
    List<String> findNumbersStartingWith(@Param("prefix") String prefix);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from StudentNumberReservation r where r.studentNumber = :number")
    Optional<StudentNumberReservation> findForUpdate(@Param("number") String number);

    boolean existsByStudentNumberAndExpiresAtAfter(String studentNumber, Instant now);

    @Modifying
    @Query("delete from StudentNumberReservation r where r.expiresAt < :now")
    int deleteExpired(@Param("now") Instant now);
}
