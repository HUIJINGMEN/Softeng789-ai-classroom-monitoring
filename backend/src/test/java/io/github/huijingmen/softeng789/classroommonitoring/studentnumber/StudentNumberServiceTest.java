package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import jakarta.persistence.EntityManager;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest(properties={
    "spring.datasource.url=jdbc:h2:mem:student-number-issuer;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;LOCK_TIMEOUT=30000",
    "spring.datasource.driver-class-name=org.h2.Driver","spring.datasource.username=sa",
    "spring.datasource.password=","spring.jpa.hibernate.ddl-auto=create-drop"})
@ActiveProfiles("postgres")
class StudentNumberServiceTest {
    @Autowired StudentRepository students;
    @Autowired EntityManager em;
    @Autowired PlatformTransactionManager manager;
    StudentNumberService issuer(String instant) {
        return new StudentNumberService(students,em,manager,Clock.fixed(Instant.parse(instant),ZoneOffset.UTC));
    }
    Student student(String number) {
        var s=new Student();s.setStudentNumber(number);s.setUniversityEmail(UUID.randomUUID()+"@issuer.test");
        s.setFirstName("Test");s.setLastName("Student");s.setCourse("");s.setProgramme("");s.setSeat("A1");
        return students.saveAndFlush(s);
    }
    String issue(StudentNumberService issuer) {
        return new TransactionTemplate(manager).execute(status -> student(issuer.issue()).getStudentNumber());
    }
    @Test void aucklandMidnightResetsSequenceAndIgnoresNonNineDigitLegacyNumbers() {
        students.save(student("310101090"));student("3101019999");student("310101ABC");
        assertThat(issue(issuer("2031-01-01T10:59:59Z"))).isEqualTo("310101001");
        assertThat(issue(issuer("2031-01-01T11:00:00Z"))).isEqualTo("310102001");
    }
    @Test void capacityIs503AndRollbackDoesNotConsumeANumber() {
        var issuer=issuer("2032-01-01T00:00:00Z");
        new TransactionTemplate(manager).executeWithoutResult(status -> {
            for(int i=1;i<=999;i++) student("320101"+String.format(Locale.ROOT,"%03d",i));
        });
        assertThatThrownBy(() -> issue(issuer)).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode().value()).isEqualTo(503));
        var nextDay=issuer("2032-01-02T00:00:00Z");
        new TransactionTemplate(manager).executeWithoutResult(status -> { student(nextDay.issue());status.setRollbackOnly(); });
        assertThat(issue(nextDay)).isEqualTo("320102001");
    }
    @Test void separateIssuerInstancesSerializeConcurrentTransactionsWithoutDuplicateOrRaceFailure() throws Exception {
        var start=new CountDownLatch(1);var first=issuer("2033-01-01T00:00:00Z");var second=issuer("2033-01-01T00:00:00Z");
        try (var executor=Executors.newFixedThreadPool(8)) {
            var results=new ArrayList<Future<String>>();
            for(int i=0;i<24;i++) { var target=i%2==0?first:second;
                results.add(executor.submit(() -> { start.await();return issue(target); })); }
            start.countDown();var numbers=new HashSet<String>();
            for(var result:results) numbers.add(result.get(40,TimeUnit.SECONDS));
            assertThat(numbers).hasSize(24).contains("330101001","330101024");
        }
    }
    @Test void manuallyAssignedHighNumberDoesNotExhaustDayAndHolesAreFilled() {
        student("340101999");student("340101001");student("340101003");student("340101000");
        var issuer=issuer("2034-01-01T00:00:00Z");
        assertThat(issue(issuer)).isEqualTo("340101002");
        assertThat(issue(issuer)).isEqualTo("340101004");
    }
}
