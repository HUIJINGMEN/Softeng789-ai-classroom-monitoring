package io.github.huijingmen.softeng789.classroommonitoring.vision;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import static org.junit.jupiter.api.Assertions.*;

class OpenVinoFaceContractTest {
    private static final String OPENVINO = VisionProviderPolicy.OPENVINO_VERSION;
    private static final String SFACE = "opencv-yunet-2023mar-sface-2021dec-v1";

    @Test
    void apiModelAcceptsOnlyItsOwnVersionAndCannotUseLocalBackup() {
        var api = new VisionProviderPolicy("openvino", "none");
        assertTrue(api.supports(OPENVINO));
        assertFalse(api.hasLocalBackup());
        assertFalse(api.supports(SFACE));
        assertFalse(api.supports(VisionProviderPolicy.CARES_VERSION));
        assertThrows(IllegalArgumentException.class, () -> new VisionProviderPolicy("openvino", "local"));
        assertFalse(new VisionProviderPolicy("local").supports(OPENVINO));
        assertFalse(new VisionProviderPolicy("cares").supports(OPENVINO));
        assertFalse(VisionProviderPolicy.canMatch(SFACE, OPENVINO));
    }

    @Test
    void apiEnrollmentRequiresSevenNormalized256DimensionalEmbeddings() {
        assertTrue(FaceEnrollmentContract.valid(enrollment(OPENVINO, 256)));
        assertFalse(FaceEnrollmentContract.valid(enrollment(OPENVINO, 128)));
        assertTrue(FaceEnrollmentContract.valid(enrollment(SFACE, 128)));
        assertFalse(FaceEnrollmentContract.valid(enrollment(SFACE, 256)));
    }

    private ObjectNode enrollment(String version, int dimensions) {
        var payload = new ObjectMapper().createObjectNode();
        payload.put("qualityPassed", true).put("modelVersion", version);
        var templates = payload.putArray("templates");
        for (int capture = 0; capture < 7; capture++) {
            var vector = templates.addArray().add(1);
            for (int i = 1; i < dimensions; i++) vector.add(0);
        }
        return payload;
    }
}
