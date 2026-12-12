package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;
public interface GuardianFaceConsentRepository extends JpaRepository<GuardianFaceConsent,UUID> {
    List<GuardianFaceConsent> findByStudentIdAndWithdrawnAtIsNull(UUID studentId);
    List<GuardianFaceConsent> findByStudentId(UUID studentId);
}
