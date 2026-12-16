package io.github.huijingmen.softeng789.classroommonitoring.vision;

import tools.jackson.databind.JsonNode;

/**
 * Encrypted profile payloads hold versioned local vectors, an opaque laboratory reference, or both
 * ({@code {"cares": reference, "local": vectors}}) when the local backup is enabled.
 */
final class FaceEnrollmentContract {
    private FaceEnrollmentContract() {}

    static boolean valid(JsonNode n) {
        if (n == null || !n.path("qualityPassed").isBoolean() || !n.path("qualityPassed").asBoolean()
                || !n.path("modelVersion").isTextual() || n.path("modelVersion").asText().isBlank()
                || n.path("modelVersion").asText().length() > 255) return false;
        String version = n.path("modelVersion").asText();
        JsonNode payload = n.path("templates");
        if (VisionProviderPolicy.CARES_VERSION.equals(version)) return laboratoryReference(payload);
        if (VisionProviderPolicy.isCombined(version))
            return payload.isObject() && payload.size() == 2
                    && laboratoryReference(payload.path("cares")) && vectors(payload.path("local"), 128);
        return vectors(payload, VisionProviderPolicy.OPENVINO_VERSION.equals(version) ? 256 : 128);
    }

    private static boolean laboratoryReference(JsonNode payload) {
        return payload.isObject() && payload.size() == 3 && VisionProviderPolicy.CARES.equals(payload.path("provider").asText())
                && payload.path("schemaVersion").isIntegralNumber() && payload.path("schemaVersion").asInt() == 1
                && payload.path("subjectId").isTextual()
                && payload.path("subjectId").asText().matches("classlens_[0-9a-f]{32}");
    }

    private static boolean vectors(JsonNode payload, int dimensions) {
        if (!payload.isArray() || payload.size() != 7) return false;
        for (JsonNode vector : payload) {
            if (!vector.isArray() || vector.size() != dimensions) return false;
            double norm = 0;
            for (JsonNode number : vector) {
                if (!number.isNumber() || !Double.isFinite(number.asDouble())) return false;
                norm += number.asDouble() * number.asDouble();
            }
            if (Math.abs(norm - 1) > .01) return false;
        }
        return true;
    }
}
