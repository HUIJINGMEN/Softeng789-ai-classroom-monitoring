package io.github.huijingmen.softeng789.classroommonitoring.vision;

import java.util.concurrent.Semaphore;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

/** Process-wide admission control, independent of persistence and recognition providers. */
@Component
public class VisionInferenceGate {
    private final Semaphore permit = new Semaphore(1);

    public <T> T execute(Supplier<T> action) {
        if (!permit.tryAcquire())
            throw new ResponseStatusException(TOO_MANY_REQUESTS, "The CPU recognizer is busy. Retry shortly.");
        try { return action.get(); }
        finally { permit.release(); }
    }
}
