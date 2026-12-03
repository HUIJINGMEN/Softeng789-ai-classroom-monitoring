package io.github.huijingmen.softeng789.classroommonitoring.vision;

import java.util.*;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static org.springframework.http.HttpStatus.*;

/** Validates untrusted adapter payloads. It never reads or changes application records. */
@Component
public class VisionPayloadValidator {
    private final VisionProviderPolicy provider;

    public VisionPayloadValidator(VisionProviderPolicy provider) { this.provider = provider; }

    public void checkImages(List<byte[]> images) {
        long total = images.stream().mapToLong(b -> b.length).sum();
        if (total > 7 * 1024 * 1024 || images.stream().anyMatch(b -> b.length == 0))
            throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "Use non-empty JPEG or PNG images totaling at most 7 MB.");
    }

    public void checkEnrollmentResult(JsonNode result) {
        if (!FaceEnrollmentContract.valid(result) || !provider.supports(result.path("modelVersion").asText()))
            throw invalidService();
    }

    public void checkRecognitionResult(JsonNode result, JsonNode subjects) {
        if (result == null || !result.path("faces").isArray() || result.path("faces").size() > 30
                || result.path("thresholdVersion").asText().isBlank()) throw invalidService();
        String resultVersion = result.path("modelVersion").asText();
        if (!provider.supports(resultVersion)) throw invalidService();
        // Candidates may only name students the answering model can match. With the local backup, a
        // laboratory-only student is simply unmatchable in a backup result; otherwise any mismatch is invalid.
        Set<String> ids = new HashSet<>();
        subjects.forEach(subject -> {
            if (VisionProviderPolicy.canMatch(subject.path("modelVersion").asText(), resultVersion))
                ids.add(subject.path("studentId").asText());
            else if (!provider.hasLocalBackup()) throw invalidService();
        });
        Set<String> faceIds = new HashSet<>();
        for (JsonNode face : result.path("faces")) {
            if (face.path("faceId").asText().isBlank() || !faceIds.add(face.path("faceId").asText())
                    || !face.path("box").isObject() || face.path("box").size() != 4) throw invalidService();
            for (String key : List.of("x", "y", "width", "height")) {
                JsonNode value = face.path("box").path(key);
                if (!value.isNumber() || !Double.isFinite(value.asDouble()) || value.asDouble() < 0 || value.asDouble() > 1)
                    throw invalidService();
            }
            if (!Set.of("MATCH_CANDIDATE", "UNCERTAIN", "UNKNOWN", "LOW_QUALITY").contains(face.path("decision").asText())
                    || !face.path("qualityReasons").isArray() || !face.path("candidates").isArray()
                    || face.path("candidates").size() > 3) throw invalidService();
            Set<String> candidates = new HashSet<>();
            for (JsonNode candidate : face.path("candidates")) {
                JsonNode score = candidate.path("similarity");
                boolean validScore = score.isNumber() && Double.isFinite(score.asDouble()) && score.asDouble() >= -1 && score.asDouble() <= 1;
                // CARES may name a student without a score; merged results can contain those candidates too.
                boolean laboratoryWithoutScore = (VisionProviderPolicy.CARES_VERSION.equals(resultVersion)
                        || VisionProviderPolicy.isCombined(resultVersion)) && score.isNull();
                if (!ids.contains(candidate.path("studentId").asText()) || !candidates.add(candidate.path("studentId").asText())
                        || !validScore && !laboratoryWithoutScore) throw invalidService();
            }
        }
    }

    private ResponseStatusException invalidService() {
        return new ResponseStatusException(BAD_GATEWAY, "The recognizer returned an invalid response. No attendance was changed.");
    }
}
