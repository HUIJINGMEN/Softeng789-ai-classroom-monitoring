package io.github.huijingmen.softeng789.classroommonitoring.support.service;

import io.github.huijingmen.softeng789.classroommonitoring.entity.ClassroomSession;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

class LeaveRequestNoticeTest {
    private static final Instant START = Instant.parse("2026-11-25T01:00:00Z");
    private static final Instant DEADLINE = START.minus(48, ChronoUnit.HOURS);

    @Test
    void acceptsSubmissionExactly48HoursBeforeTheLesson() {
        assertThatCode(() -> LeaveRequestNotice.validate(lesson(), DEADLINE)).doesNotThrowAnyException();
        assertThatCode(() -> LeaveRequestNotice.validate(lesson(), DEADLINE.minusMillis(1))).doesNotThrowAnyException();
    }

    @Test
    void rejectsSubmissionJustAfterTheDeadline() {
        assertThatThrownBy(() -> LeaveRequestNotice.validate(lesson(), DEADLINE.plusMillis(1)))
                .isInstanceOfSatisfying(ResponseStatusException.class, ex -> {
                    assertThat(ex.getStatusCode()).isEqualTo(BAD_REQUEST);
                    assertThat(ex.getReason()).contains("at least 48 hours");
                });
    }

    private ClassroomSession lesson() {
        ClassroomSession session = new ClassroomSession();
        session.setStatus(ClassroomSession.SessionStatus.SCHEDULED);
        session.setStartTime(START);
        return session;
    }
}
