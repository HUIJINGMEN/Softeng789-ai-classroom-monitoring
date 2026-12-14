package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import java.time.LocalDate;
import java.nio.file.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class GuardianFacePolicyTest {
    @Test void ageUsesEighteenthBirthdayIncludingLeapDayAndUnknownBirth() {
        assertThat(GuardianFacePolicy.minor(null,LocalDate.of(2026,12,10))).isFalse();
        assertThat(GuardianFacePolicy.minor(LocalDate.of(2008,12,10),LocalDate.of(2026,12,10))).isFalse();
        assertThat(GuardianFacePolicy.minor(LocalDate.of(2008,12,11),LocalDate.of(2026,12,10))).isTrue();
        assertThat(GuardianFacePolicy.minor(LocalDate.of(2008,2,29),LocalDate.of(2026,2,28))).isFalse();
    }
    @Test void teamAndProductionDefaultsRemainExplicitlyDifferent() throws Exception {
        assertThat(Files.readString(Path.of("src/main/resources/application.yml"))).contains("minor-face-enabled: ${MINOR_FACE_ENABLED:true}");
        assertThat(Files.readString(Path.of("src/main/resources/application-production.yml"))).contains("minor-face-enabled: ${MINOR_FACE_ENABLED:false}");
    }
}
