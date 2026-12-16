package io.github.huijingmen.softeng789.classroommonitoring.vision.clip;

import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import io.github.huijingmen.softeng789.classroommonitoring.service.StaffAccessService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static org.springframework.http.HttpStatus.*;

/** Ephemeral staff-only pilot: one deliberately selected adult or synthetic clip. */
@RestController
@RequestMapping("/api/vision/sessions/{id}/clip-analysis")
public class LessonClipController {
    private final SessionAuthService auth;
    private final StaffAccessService access;
    private final LessonClipGateway gateway;

    public LessonClipController(SessionAuthService auth, StaffAccessService access, LessonClipGateway gateway) {
        this.auth = auth; this.access = access; this.gateway = gateway;
    }

    @ModelAttribute void noCache(HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    public record Availability(boolean enabled) {}

    @GetMapping
    public Availability availability(@PathVariable UUID id,
            @RequestHeader(value = "Authorization", required = false) String token) {
        authorize(id, token);
        return new Availability(gateway.enabled());
    }

    @PostMapping(path = "/{mode}", consumes = "video/mp4")
    public JsonNode analyze(@PathVariable UUID id, @PathVariable String mode,
            @RequestHeader(value = "Authorization", required = false) String token,
            @RequestHeader(value = "X-Adult-Or-Synthetic-Clip", defaultValue = "false") boolean approved,
            HttpServletRequest request) throws IOException {
        authorize(id, token);
        if (!gateway.enabled()) throw new ResponseStatusException(SERVICE_UNAVAILABLE, "Local clip analysis is not enabled.");
        var analysis = switch (mode) {
            case "actions" -> LessonClipGateway.Analysis.ACTIONS;
            case "scene" -> LessonClipGateway.Analysis.SCENE;
            default -> throw new ResponseStatusException(NOT_FOUND, "Unknown clip analysis mode.");
        };
        if (!approved) throw new ResponseStatusException(BAD_REQUEST,
                "Confirm this is a synthetic clip or everyone shown is a consenting adult.");
        if (request.getContentLengthLong() > LessonClipGateway.MAX_BYTES) throw tooLarge();
        // Raw media avoids multipart temp files and is bounded even with chunked transfer.
        byte[] content = request.getInputStream().readNBytes(LessonClipGateway.MAX_BYTES + 1);
        if (content.length > LessonClipGateway.MAX_BYTES) throw tooLarge();
        if (content.length == 0) throw new ResponseStatusException(BAD_REQUEST, "Choose an MP4 clip.");
        return gateway.analyze(analysis, content);
    }

    private void authorize(UUID id, String token) {
        access.requireSessionAccess(auth.requireTeacher(token), id);
    }

    private static ResponseStatusException tooLarge() {
        return new ResponseStatusException(PAYLOAD_TOO_LARGE, "Choose a clip no larger than 8 MB.");
    }
}
