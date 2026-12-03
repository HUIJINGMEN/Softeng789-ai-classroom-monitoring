package io.github.huijingmen.softeng789.classroommonitoring.support.service;

import io.github.huijingmen.softeng789.classroommonitoring.entity.ClassroomSession;
import java.time.Duration;
import java.time.Instant;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

final class LeaveRequestNotice {
    private static final Duration MINIMUM_NOTICE = Duration.ofHours(48);

    private LeaveRequestNotice() {
    }

    static void validate(ClassroomSession session, Instant now) {
        Instant startsAt = session.getStartTime();
        if (session.getStatus() != ClassroomSession.SessionStatus.SCHEDULED || !startsAt.isAfter(now)) {
            throw new ResponseStatusException(BAD_REQUEST, "Leave can only be requested for an upcoming lesson.");
        }
        if (now.isAfter(startsAt.minus(MINIMUM_NOTICE))) {
            throw new ResponseStatusException(BAD_REQUEST, "Request leave at least 48 hours before the lesson starts.");
        }
    }
}
