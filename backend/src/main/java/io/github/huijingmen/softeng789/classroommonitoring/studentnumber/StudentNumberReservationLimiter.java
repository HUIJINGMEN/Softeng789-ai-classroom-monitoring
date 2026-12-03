package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

/**
 * Stops one client from using up the day's 999 student IDs. The browser reuses its reservation
 * across reloads, so a genuine student needs only one per day.
 */
@Component
public class StudentNumberReservationLimiter {
    static final int PER_ADDRESS_PER_HOUR = 60;
    private static final long HOUR = 3_600_000;
    private record Window(long started, int count) { }
    private final Map<String, Window> clients = new HashMap<>();
    private final Clock clock;

    public StudentNumberReservationLimiter() { this(Clock.systemUTC()); }
    StudentNumberReservationLimiter(Clock clock) { this.clock = clock; }

    synchronized void acquire(String address) {
        long now = clock.millis();
        clients.entrySet().removeIf(entry -> now - entry.getValue().started() >= HOUR);
        Window client = clients.getOrDefault(address, new Window(now, 0));
        if (client.count() >= PER_ADDRESS_PER_HOUR || (!clients.containsKey(address) && clients.size() >= 4096))
            throw new ResponseStatusException(TOO_MANY_REQUESTS, "Too many student ID requests. Please wait and try again later.");
        clients.put(address, new Window(client.started(), client.count() + 1));
    }
}
