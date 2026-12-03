package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import io.github.huijingmen.softeng789.classroommonitoring.service.StaffAccessService;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/vision")
public class CaresVisionController {
    private final SessionAuthService auth;
    private final StaffAccessService access;
    private final CaresFrameService frames;

    public CaresVisionController(SessionAuthService auth, StaffAccessService access, CaresFrameService frames) {
        this.auth = auth; this.access = access; this.frames = frames;
    }
    @ModelAttribute void noCache(HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @PostMapping(path = "/students/{id}/camera-frame", consumes = "multipart/form-data")
    public JsonNode studentFrame(@PathVariable UUID id, @RequestPart MultipartFile image,
            @RequestParam boolean adultConfirmed, @RequestParam boolean laboratoryProcessingConsent,
            @RequestHeader(value = "Authorization", required = false) String token) throws IOException {
        auth.requireStudentSelf(token, id);
        requireConsent(adultConfirmed && laboratoryProcessingConsent);
        checkSize(image);
        return frames.analyzeStudentFrame(id, image.getBytes());
    }

    @PostMapping(path = "/sessions/{id}/pose", consumes = "multipart/form-data")
    public JsonNode classroomPose(@PathVariable UUID id, @RequestPart MultipartFile image,
            @RequestParam boolean captureConsentConfirmed,
            @RequestHeader(value = "Authorization", required = false) String token) throws IOException {
        UUID teacher = auth.requireTeacher(token);
        access.requireSessionAccess(teacher, id);
        requireConsent(captureConsentConfirmed);
        checkSize(image);
        return frames.analyzeClassroomPose(teacher, image.getBytes());
    }

    private void checkSize(MultipartFile image) {
        if (image.isEmpty() || image.getSize() > 7L * 1024 * 1024)
            throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "Use a non-empty image of at most 7 MB.");
    }
    private void requireConsent(boolean consent) {
        if (!consent) throw new ResponseStatusException(BAD_REQUEST, "Confirm consent to send camera images to the laboratory AI service.");
    }
}
