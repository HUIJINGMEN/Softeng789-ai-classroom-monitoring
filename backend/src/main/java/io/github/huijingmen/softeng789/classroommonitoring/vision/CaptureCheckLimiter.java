package io.github.huijingmen.softeng789.classroommonitoring.vision;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

/** Bounded, per-instance pilot budgets including failures. No images or credentials are retained. */
@Component
public class CaptureCheckLimiter {
    private record Window(long started, int count) {}
    private final Clock clock;
    private final Budget<String> checks = new Budget<>(60_000, 60, 120);
    private final Budget<UUID> pendingStudents = new Budget<>(60_000, 60, Integer.MAX_VALUE);
    private final Budget<UUID> submittingStudents = new Budget<>(3_600_000, 10, Integer.MAX_VALUE);
    private final Budget<String> submittingClients = new Budget<>(3_600_000, 30, 120);
    public CaptureCheckLimiter() { this(Clock.systemUTC()); }
    CaptureCheckLimiter(Clock clock) { this.clock = clock; }

    synchronized void acquire(String address) {
        checks.acquire(address, clock.millis());
    }

    synchronized void acquirePending(UUID student, String address) {
        long now = clock.millis();
        pendingStudents.acquire(student, now);
        // The student budget is separate from the anonymous IP map.
        checks.acquire(address, now);
    }

    synchronized void acquireSubmission(UUID student, String address) {
        long now = clock.millis();
        submittingStudents.acquire(student, now);
        submittingClients.acquire(address, now);
    }

    private static final class Budget<K> {
        private final long duration;
        private final int perClient;
        private final int global;
        private final Map<K, Window> clients = new HashMap<>();
        private Window total = new Window(0, 0);
        Budget(long duration, int perClient, int global) {
            this.duration = duration; this.perClient = perClient; this.global = global;
        }
        void acquire(K key, long now) {
            clients.entrySet().removeIf(entry -> now - entry.getValue().started() >= duration);
            if (now - total.started() >= duration) total = new Window(now, 0);
            Window client = clients.getOrDefault(key, new Window(now, 0));
            if (total.count() >= global || client.count() >= perClient || (!clients.containsKey(key) && clients.size() >= 1024))
                throw new ResponseStatusException(TOO_MANY_REQUESTS, "Too many photo requests. Wait and try again.");
            clients.put(key, new Window(client.started(), client.count() + 1));
            total = new Window(total.started(), total.count() + 1);
        }
    }
}
