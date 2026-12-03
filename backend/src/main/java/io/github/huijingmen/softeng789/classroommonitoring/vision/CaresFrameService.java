package io.github.huijingmen.softeng789.classroommonitoring.vision;

import java.util.UUID;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Supplier;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static org.springframework.http.HttpStatus.*;

/** Ephemeral CARES requests only: no attendance, health-event or behaviour-event writes. */
@Service
public class CaresFrameService {
    private final VisionGateway gateway;
    private final VisionProviderPolicy provider;
    private final Map<UUID, AccountSlot> slots = new HashMap<>();
    /** Per-account admission state: at most one request in flight and one per second. */
    private static final class AccountSlot {
        boolean busy;
        long lastUsed;
    }

    public CaresFrameService(VisionGateway gateway, VisionProviderPolicy provider) {
        this.gateway = gateway; this.provider = provider;
    }

    /**
     * A student's own webcam frame: face boxes plus body keypoints. While CARES is unreachable the local
     * backup supplies the face boxes and pose is null, because there is no local pose model.
     * The result's "provider" field says which model produced the boxes.
     */
    public JsonNode analyzeStudentFrame(UUID studentId, byte[] image) {
        requireCaresAndImage(image);
        return withAccountLimit(studentId, () -> {
            JsonNode result = gateway.frame(image);
            if (result == null) throw invalid();
            // With the local backup, pose is null whenever the laboratory pose call was skipped or failed.
            JsonNode pose = result.path("pose");
            if (!(provider.hasLocalBackup() && pose.isNull()) && !validPose(pose)) throw invalid();
            int count = result.path("count").asInt();
            if (!result.path("count").isIntegralNumber() || count < 0 || count > 30
                    || !result.path("boxes").isArray() || result.path("boxes").size() != count) throw invalid();
            return result;
        });
    }

    /** A teacher's classroom capture: body keypoints only. */
    public JsonNode analyzeClassroomPose(UUID teacherId, byte[] image) {
        requireCaresAndImage(image);
        return withAccountLimit(teacherId, () -> {
            JsonNode pose = gateway.pose(image);
            if (pose == null || !validPose(pose)) throw invalid();
            return pose;
        });
    }

    private void requireCaresAndImage(byte[] image) {
        gateway.requireEnabled();
        if (!provider.isCares()) throw new ResponseStatusException(SERVICE_UNAVAILABLE,
                "Laboratory analysis is not selected. No local fallback was used.");
        if (image.length == 0 || image.length > 7 * 1024 * 1024)
            throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "Use an image of at most 7 MB.");
    }

    /** CARES returns keypoints only; any event classification would be invented, so it is rejected. */
    private static boolean validPose(JsonNode pose) {
        return VisionProviderPolicy.CARES.equals(pose.path("provider").asText()) && pose.path("keypoints").isArray()
                && pose.path("events").isArray() && pose.path("events").isEmpty();
    }

    private JsonNode withAccountLimit(UUID account, Supplier<JsonNode> operation) {
        long now = System.nanoTime();
        AccountSlot slot;
        synchronized (slots) {
            // Selection, expiry and admission are atomic; network I/O is outside this lock.
            slots.entrySet().removeIf(e -> !e.getValue().busy && now - e.getValue().lastUsed > 60_000_000_000L);
            if (slots.size() >= 512 && !slots.containsKey(account))
                throw new ResponseStatusException(TOO_MANY_REQUESTS, "Visual service is busy. Retry later.");
            slot = slots.computeIfAbsent(account, ignored -> new AccountSlot());
            if (slot.busy) throw new ResponseStatusException(TOO_MANY_REQUESTS, "A visual request is already running.");
            if (slot.lastUsed != 0 && now - slot.lastUsed < 1_000_000_000L)
                throw new ResponseStatusException(TOO_MANY_REQUESTS, "Wait before sending another frame.");
            slot.lastUsed = now; slot.busy = true;
        }
        try { return operation.get(); }
        finally { synchronized (slots) { slot.busy = false; } }
    }

    private ResponseStatusException invalid() {
        return new ResponseStatusException(BAD_GATEWAY, "Invalid laboratory pose response. No records were changed.");
    }
}
