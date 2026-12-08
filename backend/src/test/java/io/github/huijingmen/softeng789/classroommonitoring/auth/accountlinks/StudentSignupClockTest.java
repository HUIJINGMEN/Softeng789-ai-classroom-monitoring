package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import io.github.huijingmen.softeng789.classroommonitoring.dto.StudentProfileInput;
import java.time.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class StudentSignupClockTest {
    StudentSignupProfiles profiles(String instant) {
        return new StudentSignupProfiles(null,null,null,null,Clock.fixed(Instant.parse(instant),ZoneOffset.UTC));
    }
    @Test void eighteenthBirthdayStartsAtAucklandMidnight() {
        var birth=LocalDate.of(2008,12,9);
        assertThat(profiles("2026-12-08T10:59:59Z").minor(birth)).isTrue();
        assertThat(profiles("2026-12-08T11:00:00Z").minor(birth)).isFalse();
    }
    @Test void leapDayBirthdayUsesLocalDatePlusYearsClamping() {
        var birth=LocalDate.of(2008,2,29);
        assertThat(profiles("2026-02-27T10:59:59Z").minor(birth)).isTrue();
        assertThat(profiles("2026-02-27T11:00:00Z").minor(birth)).isFalse();
    }
    @Test void pastDobUsesSchoolDayRatherThanUtcDay() {
        var input=new StudentProfileInput(LocalDate.of(2026,12,8),null,null,null,null,null);
        assertThatThrownBy(() -> profiles("2026-12-08T10:59:59Z").validateRegistration(input,"MANUAL",false))
                .hasMessageContaining("past");
        assertThatCode(() -> profiles("2026-12-08T11:00:00Z").validateRegistration(input,"MANUAL",false)).doesNotThrowAnyException();
    }
}
