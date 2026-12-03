package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Stable registration recovery code; the displayed explanation can change independently. */
public final class StudentNumberProblem extends ResponseStatusException {
    public static final String RESERVATION_INVALID = "STUDENT_NUMBER_RESERVATION_INVALID";

    public StudentNumberProblem() {
        super(HttpStatus.CONFLICT,
                "Your student ID reservation is no longer valid. Reload the page to get a new student ID.");
        getBody().setProperty("code", RESERVATION_INVALID);
    }
}
