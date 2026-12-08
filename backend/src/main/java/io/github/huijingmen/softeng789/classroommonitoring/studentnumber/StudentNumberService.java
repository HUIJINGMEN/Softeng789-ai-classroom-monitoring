package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import jakarta.annotation.PostConstruct;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE;

@Service
public class StudentNumberService {
    private static final DateTimeFormatter PREFIX=DateTimeFormatter.ofPattern("yyMMdd");
    private final StudentRepository students;
    private final EntityManager em;
    private final PlatformTransactionManager manager;
    private final Clock clock;
    @Autowired
    public StudentNumberService(StudentRepository students, EntityManager em, PlatformTransactionManager manager) {
        this(students,em,manager,Clock.systemUTC());
    }
    StudentNumberService(StudentRepository students, EntityManager em, PlatformTransactionManager manager, Clock clock) {
        this.students=students; this.em=em; this.manager=manager; this.clock=clock;
    }
    @PostConstruct
    void initialize() {
        // Flyway seeds production; also support the Hibernate create-drop test schema.
        new TransactionTemplate(manager).executeWithoutResult(status -> {
            if (em.find(StudentNumberIssuer.class,1)==null) em.persist(new StudentNumberIssuer(1));
        });
    }
    @Transactional(propagation=Propagation.MANDATORY)
    public void lock() {
        em.find(StudentNumberIssuer.class,1,LockModeType.PESSIMISTIC_WRITE);
    }
    /** The caller must save its student in this transaction. The mutex stays held until commit/rollback. */
    @Transactional(propagation=Propagation.MANDATORY)
    public String issue() {
        lock();
        String prefix=LocalDate.now(clock.withZone(SessionClock.AUCKLAND)).format(PREFIX);
        var used=new java.util.BitSet(1000);
        students.findStudentNumbersStartingWith(prefix).stream()
                .filter(number -> number.matches("[0-9]{9}"))
                .mapToInt(number -> Integer.parseInt(number.substring(6))).forEach(used::set);
        int next=used.nextClearBit(1);
        if (next>999) throw new ResponseStatusException(SERVICE_UNAVAILABLE,
                "All of today's student IDs have been assigned. Please try again tomorrow or contact the school.");
        return prefix+String.format(Locale.ROOT,"%03d",next);
    }
}
