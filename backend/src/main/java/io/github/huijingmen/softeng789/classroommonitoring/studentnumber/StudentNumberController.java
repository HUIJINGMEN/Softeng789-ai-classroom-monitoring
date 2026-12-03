package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import static org.springframework.http.HttpStatus.CREATED;

@RestController
public class StudentNumberController {
    private final StudentNumberService numbers;
    private final StudentNumberReservationLimiter limiter;

    public StudentNumberController(StudentNumberService numbers, StudentNumberReservationLimiter limiter) {
        this.numbers = numbers;
        this.limiter = limiter;
    }

    @ModelAttribute
    void noCache(HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    /** Reserves the student ID shown on the registration form. Public, like registration itself. */
    @PostMapping("/api/auth/student-number-reservations")
    @ResponseStatus(CREATED)
    public StudentNumberService.Reservation reserve(HttpServletRequest request) {
        // Do not trust caller-provided forwarding headers as a rate-limit identity.
        limiter.acquire(request.getRemoteAddr());
        return numbers.reserve();
    }
}
