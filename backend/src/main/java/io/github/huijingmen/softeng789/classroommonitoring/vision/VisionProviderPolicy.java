package io.github.huijingmen.softeng789.classroommonitoring.vision;

import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Provider selection is independent of account/attendance decisions. The only automatic switch is the
 * local backup for CARES, on by default (`cv.fallback-provider=none` turns it off): the AI service uses
 * the local model while the laboratory is unreachable.
 */
@Component
public class VisionProviderPolicy {
    /** The CARES laboratory-hosted face/pose service (the `cv.provider` config value). */
    public static final String CARES = "cares";
    /** The retained on-device YuNet/SFace model (the `cv.provider` config value). */
    public static final String LOCAL = "local";
    /** The private HTTP service running the OpenVINO identity model. */
    public static final String OPENVINO = "openvino";
    static final String OPENVINO_VERSION = "openvino-yunet-retail-0095-v1";
    public static final String CARES_VERSION = "cares-face-v1";
    /** A profile with a CARES reference and local backup templates: "cares-face-v1+<local model version>". */
    static final String COMBINED_PREFIX = CARES_VERSION + "+";
    private final String provider;
    private final boolean localBackup;

    /** The default backup setting: on with CARES, off with the local provider. */
    public VisionProviderPolicy(String provider) { this(provider, ""); }

    @Autowired
    public VisionProviderPolicy(@Value("${cv.provider:openvino}") String provider,
            @Value("${cv.fallback-provider:}") String fallback) {
        if (!Set.of(CARES, LOCAL, OPENVINO).contains(provider))
            throw new IllegalArgumentException("CV provider must be cares, local or openvino.");
        String backup = fallback == null ? "" : fallback.strip();
        if (!Set.of("", LOCAL, "none").contains(backup))
            throw new IllegalArgumentException("CV fallback provider must be local or none.");
        if (LOCAL.equals(backup) && !CARES.equals(provider))
            throw new IllegalArgumentException("The local backup requires cares as the main provider.");
        this.provider = provider;
        this.localBackup = CARES.equals(provider) && !"none".equals(backup);
    }

    public String provider() { return provider; }
    public boolean isCares() { return CARES.equals(provider); }
    /** True when CARES is the main provider and the local model takes over while it is unreachable. */
    public boolean hasLocalBackup() { return localBackup; }

    public boolean supports(String version) {
        if (version == null || version.isBlank()) return false;
        if (OPENVINO.equals(provider)) return OPENVINO_VERSION.equals(version);
        if (!isCares()) return isLegacyLocal(version);
        return CARES_VERSION.equals(version) || localBackup && (isCombined(version) || isLegacyLocal(version));
    }

    private static boolean isLegacyLocal(String version) {
        return !version.startsWith("cares-") && !version.startsWith("openvino-");
    }

    static boolean isCombined(String version) {
        return version != null && version.startsWith(COMBINED_PREFIX) && version.length() > COMBINED_PREFIX.length()
                && isLegacyLocal(version.substring(COMBINED_PREFIX.length()));
    }

    /**
     * Whether a student enrolled under {@code subjectVersion} can be matched by a result from {@code resultVersion}.
     * A combined result merges CARES matches with local matches for students who have no CARES reference.
     */
    static boolean canMatch(String subjectVersion, String resultVersion) {
        if (subjectVersion == null || resultVersion == null) return false;
        if (isCombined(resultVersion)) return canMatch(subjectVersion, CARES_VERSION)
                || canMatch(subjectVersion, resultVersion.substring(COMBINED_PREFIX.length()));
        if (subjectVersion.equals(resultVersion)) return true;
        if (!isCombined(subjectVersion)) return false;
        return CARES_VERSION.equals(resultVersion) || subjectVersion.equals(COMBINED_PREFIX + resultVersion);
    }
}
