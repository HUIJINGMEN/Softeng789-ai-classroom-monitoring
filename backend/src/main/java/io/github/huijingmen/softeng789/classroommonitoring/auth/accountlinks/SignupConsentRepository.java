package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
public interface SignupConsentRepository extends JpaRepository<SignupConsent,UUID> {}
