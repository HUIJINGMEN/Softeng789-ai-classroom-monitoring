package io.github.huijingmen.softeng789.classroommonitoring.vision;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** CARES with the local model as a backup: the default, or `cv.fallback-provider=local`. */
class VisionLocalBackupTest {
    private static final String LOCAL_VERSION = "opencv-test-v1";
    private static final String COMBINED_VERSION = VisionProviderPolicy.CARES_VERSION + "+" + LOCAL_VERSION;
    private final JsonMapper json = JsonMapper.builder().build();
    private final VisionProviderPolicy backup = new VisionProviderPolicy("cares", "local");
    private final VisionProviderPolicy caresOnly = new VisionProviderPolicy("cares", "none");

    @Test void backupIsOnByDefaultBehindCaresAndCanBeTurnedOff() {
        assertThat(backup.hasLocalBackup()).isTrue();
        assertThat(new VisionProviderPolicy("cares").hasLocalBackup()).isTrue();
        assertThat(new VisionProviderPolicy("cares", " ").hasLocalBackup()).isTrue();
        assertThat(caresOnly.hasLocalBackup()).isFalse();
        assertThat(new VisionProviderPolicy("local").hasLocalBackup()).isFalse();
        assertThat(new VisionProviderPolicy("local", "none").hasLocalBackup()).isFalse();
        assertThatThrownBy(() -> new VisionProviderPolicy("local", "local")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new VisionProviderPolicy("cares", "cares")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test void backupAcceptsLaboratoryCombinedAndLocalProfilesButNotOtherLaboratoryVersions() {
        for (String version : new String[] {VisionProviderPolicy.CARES_VERSION, COMBINED_VERSION, LOCAL_VERSION})
            assertThat(backup.supports(version)).as(version).isTrue();
        assertThat(backup.supports("cares-face-v2")).isFalse();
        assertThat(backup.supports(VisionProviderPolicy.CARES_VERSION + "+cares-face-v2")).isFalse();
        // Without the backup, nothing changes: only laboratory references are usable.
        assertThat(caresOnly.supports(COMBINED_VERSION)).isFalse();
        assertThat(caresOnly.supports(LOCAL_VERSION)).isFalse();
        assertThat(new VisionProviderPolicy("local").supports(COMBINED_VERSION)).isFalse();
    }

    @Test void mergedResultsMatchLaboratoryCombinedAndBackupOnlyStudents() {
        String merged = COMBINED_VERSION;
        assertThat(VisionProviderPolicy.canMatch(VisionProviderPolicy.CARES_VERSION, merged)).isTrue();
        assertThat(VisionProviderPolicy.canMatch(COMBINED_VERSION, merged)).isTrue();
        assertThat(VisionProviderPolicy.canMatch(LOCAL_VERSION, merged)).isTrue();
        assertThat(VisionProviderPolicy.canMatch("opencv-other-v2", merged)).isFalse();
    }

    @Test void combinedProfilesMatchResultsFromEitherModel() {
        assertThat(VisionProviderPolicy.canMatch(COMBINED_VERSION, VisionProviderPolicy.CARES_VERSION)).isTrue();
        assertThat(VisionProviderPolicy.canMatch(COMBINED_VERSION, LOCAL_VERSION)).isTrue();
        assertThat(VisionProviderPolicy.canMatch(COMBINED_VERSION, "opencv-other-v2")).isFalse();
        assertThat(VisionProviderPolicy.canMatch(VisionProviderPolicy.CARES_VERSION, LOCAL_VERSION)).isFalse();
        assertThat(VisionProviderPolicy.canMatch(LOCAL_VERSION, VisionProviderPolicy.CARES_VERSION)).isFalse();
    }

    @Test void combinedEnrollmentNeedsBothAValidReferenceAndSevenUnitVectors() {
        ObjectNode enrollment = combinedEnrollment();
        assertThat(FaceEnrollmentContract.valid(enrollment)).isTrue();
        ((ObjectNode) enrollment.path("templates").path("cares")).put("subjectId", "../../private");
        assertThat(FaceEnrollmentContract.valid(enrollment)).isFalse();
        enrollment = combinedEnrollment();
        ((ArrayNode) enrollment.path("templates").path("local")).remove(0);
        assertThat(FaceEnrollmentContract.valid(enrollment)).isFalse();
        enrollment = combinedEnrollment();
        ((ObjectNode) enrollment.path("templates")).put("extra", 1);
        assertThat(FaceEnrollmentContract.valid(enrollment)).isFalse();
    }

    @Test void backupResultsMayNotNameLaboratoryOnlyStudents() {
        var validator = new VisionPayloadValidator(backup);
        String combined = UUID.randomUUID().toString(), laboratoryOnly = UUID.randomUUID().toString();
        ArrayNode subjects = json.createArrayNode();
        subjects.addObject().put("studentId", combined).put("modelVersion", COMBINED_VERSION);
        subjects.addObject().put("studentId", laboratoryOnly).put("modelVersion", VisionProviderPolicy.CARES_VERSION);
        assertThatCode(() -> validator.checkRecognitionResult(localResult(combined), subjects)).doesNotThrowAnyException();
        assertThatThrownBy(() -> validator.checkRecognitionResult(localResult(laboratoryOnly), subjects))
                .isInstanceOf(ResponseStatusException.class);
        // A merged result may name laboratory-only students, including without a CARES score.
        var merged = localResult(laboratoryOnly).put("modelVersion", COMBINED_VERSION);
        ((ObjectNode) merged.path("faces").get(0).path("candidates").get(0)).putNull("similarity");
        assertThatCode(() -> validator.checkRecognitionResult(merged, subjects)).doesNotThrowAnyException();
        assertThatThrownBy(() -> new VisionPayloadValidator(caresOnly).checkRecognitionResult(merged, subjects))
                .isInstanceOf(ResponseStatusException.class);
        // Without the backup, a subject the answering model cannot match is still an invalid response.
        assertThatThrownBy(() -> new VisionPayloadValidator(caresOnly).checkRecognitionResult(localResult(combined), subjects))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test void backupCameraFramesMayOmitPoseOnlyWhenTheBackupIsEnabled() throws Exception {
        var gateway = mock(VisionGateway.class);
        JsonNode frame = json.readTree("{\"count\":0,\"boxes\":[],\"provider\":\"local\",\"pose\":null}");
        when(gateway.frame(any())).thenReturn(frame);
        assertThat(new CaresFrameService(gateway, backup).analyzeStudentFrame(UUID.randomUUID(), new byte[] {1})).isEqualTo(frame);
        assertThatThrownBy(() -> new CaresFrameService(gateway, caresOnly).analyzeStudentFrame(UUID.randomUUID(), new byte[] {1}))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test void newEnrollmentsNeedTheBackupNoticeWhileOlderLaboratoryConsentStaysUsable() {
        VisionService withBackup = visionService(backup), laboratoryOnly = visionService(caresOnly);
        assertThat(withBackup.notice()).isEqualTo(VisionService.BACKUP_NOTICE);
        assertThat(laboratoryOnly.notice()).isEqualTo(VisionService.NOTICE);
        assertThat(registrationService(backup).notice()).isEqualTo(RegistrationFaceService.BACKUP_NOTICE);
        assertThat(registrationService(caresOnly).notice()).isEqualTo(RegistrationFaceService.NOTICE);
        // The older notice never mentioned a backup template, so it cannot authorize creating one.
        assertThatThrownBy(() -> withBackup.requireEnrollmentNotice(UUID.randomUUID(), VisionService.NOTICE)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> withBackup.requireEnrollmentNotice(UUID.randomUUID(), RegistrationFaceService.NOTICE)).isInstanceOf(ResponseStatusException.class);
        assertThatCode(() -> withBackup.requireEnrollmentNotice(UUID.randomUUID(), RegistrationFaceService.BACKUP_NOTICE)).doesNotThrowAnyException();
        assertThatCode(() -> laboratoryOnly.requireEnrollmentNotice(UUID.randomUUID(), VisionService.NOTICE)).doesNotThrowAnyException();
    }

    private static VisionService visionService(VisionProviderPolicy policy) {
        return new VisionService(null, null, null, null, null, null, null, null, null, null, null, null, policy, null, null, null,
                new io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.GuardianFacePolicy(
                    mock(jakarta.persistence.EntityManager.class),policy,false),null,null);
    }

    private static RegistrationFaceService registrationService(VisionProviderPolicy policy) {
        return new RegistrationFaceService(null, null, null, null, null, null, null, null, null, policy,null,null,null);
    }

    private ObjectNode combinedEnrollment() {
        ObjectNode enrollment = json.createObjectNode().put("qualityPassed", true).put("modelVersion", COMBINED_VERSION);
        ObjectNode templates = enrollment.putObject("templates");
        templates.putObject("cares").put("provider", "cares").put("schemaVersion", 1).put("subjectId", "classlens_" + "a".repeat(32));
        ArrayNode local = templates.putArray("local");
        for (int i = 0; i < 7; i++) {
            ArrayNode vector = local.addArray();
            for (int j = 0; j < 128; j++) vector.add(j == i ? 1.0 : 0.0);
        }
        return enrollment;
    }

    private ObjectNode localResult(String studentId) {
        ObjectNode result = json.createObjectNode().put("modelVersion", LOCAL_VERSION).put("thresholdVersion", "t")
                .put("provider", "local").put("fallback", true);
        ObjectNode face = result.putArray("faces").addObject().put("faceId", "f1").put("decision", "MATCH_CANDIDATE");
        face.putObject("box").put("x", 0).put("y", 0).put("width", .5).put("height", .5);
        face.putArray("qualityReasons");
        face.putArray("candidates").addObject().put("studentId", studentId).put("similarity", .8);
        return result;
    }
}
