package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.text.Normalizer;
import java.util.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

/** Limited duplicate prevention, not identity verification; claims and admin create bypass it. */
@Component
public class StudentIdentityGuard {
    private final EntityManager em;
    public StudentIdentityGuard(EntityManager em) { this.em=em; }
    public static String normalizedName(String name) {
        return Normalizer.normalize(name==null?"":name, Normalizer.Form.NFKC).strip()
                .replaceAll("(?U)\\s+", " ").toLowerCase(Locale.ROOT);
    }
    private static String email(String value) { return value==null?"":value.strip().toLowerCase(Locale.ROOT); }
    private static String digits(String value) { return value==null?"":value.replaceAll("[^0-9]", ""); }
    static boolean contactMatches(StudentProfileInput.GuardianInput incoming, StudentGuardian saved) {
        String mail=email(incoming.email()), phone=digits(incoming.phone());
        return !mail.isEmpty() && mail.equals(email(saved.getEmail()))
                || !phone.isEmpty() && phone.equals(digits(saved.getPhone()));
    }
    @Transactional(propagation=Propagation.MANDATORY)
    public void requireNewIdentity(String name, StudentProfileInput profile) {
        // Inference finishes before this lock. Keep the check and final account/guardian insert atomic.
        if (em.find(StudentSignupGate.class, 1, LockModeType.PESSIMISTIC_WRITE)==null)
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Signup is unavailable. Contact the school.");
        var candidates=em.createQuery("select s from Student s where s.dateOfBirth=:birth and s.approvalStatus<>'REJECTED'",Student.class)
                .setParameter("birth",profile.dateOfBirth()).getResultList();
        if(candidates.isEmpty()) return;
        var contacts=em.createQuery("select g from StudentGuardian g where g.studentId in :ids",StudentGuardian.class)
                .setParameter("ids",candidates.stream().map(Student::getId).toList()).getResultList();
        String normalized=normalizedName(name);
        for(var student:candidates) {
            if(normalized.equals(normalizedName(student.getFullName())) && contacts.stream()
                    .filter(g -> g.getStudentId().equals(student.getId()))
                    .anyMatch(g -> profile.guardians().stream().anyMatch(incoming -> contactMatches(incoming,g))))
                throw new ResponseStatusException(CONFLICT,"Unable to create this signup. Contact the school for help.");
        }
    }
}
