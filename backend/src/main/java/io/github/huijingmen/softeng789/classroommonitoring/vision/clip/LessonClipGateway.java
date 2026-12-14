package io.github.huijingmen.softeng789.classroommonitoring.vision.clip;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.concurrent.Semaphore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static org.springframework.http.HttpStatus.*;

/** Uses only the two fixed private adapter paths. No cloud path or event writes. */
@Component
public class LessonClipGateway {
    static final MediaType MP4 = MediaType.valueOf("video/mp4");
    static final int MAX_BYTES = 8 * 1024 * 1024;
    enum Analysis {
        ACTIONS("/v2/actions/classify", "mmaction2", "clip", 8),
        SCENE("/v2/scene/describe", "ollama", "sampled_frames", 4);

        final String path;
        final String provider;
        final String scope;
        final int frames;

        Analysis(String path, String provider, String scope, int frames) {
            this.path = path; this.provider = provider; this.scope = scope; this.frames = frames;
        }
    }

    private final boolean enabled;
    private final String serviceKey;
    private final RestClient client;
    // The slow description request must not block attendance or action classification.
    private final Semaphore actionSlot = new Semaphore(1);
    private final Semaphore sceneSlot = new Semaphore(1);

    public LessonClipGateway(@Value("${cv.clip-analysis-enabled:false}") boolean enabled,
            @Value("${cv.service-url:http://127.0.0.1:8000}") String url,
            @Value("${cv.service-key:}") String serviceKey) {
        this.enabled = enabled;
        this.serviceKey = serviceKey;
        var http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(90));
        client = RestClient.builder().baseUrl(url).requestFactory(factory).build();
    }

    boolean enabled() { return enabled && serviceKey.length() >= 32; }

    JsonNode analyze(Analysis mode, byte[] content) {
        if (!enabled()) throw unavailable();
        var slot = mode == Analysis.ACTIONS ? actionSlot : sceneSlot;
        if (!slot.tryAcquire()) throw busy();
        try {
            JsonNode result = client.post().uri(mode.path).header("X-CV-Service-Key", serviceKey)
                    .contentType(MP4).body(content).retrieve().body(JsonNode.class);
            if (result == null || !mode.provider.equals(result.path("provider").asText())
                    || !mode.scope.equals(result.path("scope").asText())
                    || !result.path("sampledFrames").isIntegralNumber() || result.path("sampledFrames").asInt() != mode.frames
                    || result.has("events")) {
                throw new ResponseStatusException(BAD_GATEWAY, "The local model returned an invalid result.");
            }
            return result;
        } catch (RestClientResponseException error) {
            throw switch (error.getStatusCode().value()) {
                case 413 -> new ResponseStatusException(PAYLOAD_TOO_LARGE, "Choose a clip no larger than 8 MB.");
                case 422 -> new ResponseStatusException(UNPROCESSABLE_ENTITY,
                        "Use an H.264 MP4 with one video track, 0.5–12 seconds, up to 720p and 60 fps.");
                case 429 -> busy();
                case 502 -> new ResponseStatusException(BAD_GATEWAY, "The local model returned an invalid result.");
                default -> unavailable();
            };
        } catch (RestClientException error) {
            throw unavailable();
        } finally {
            slot.release();
        }
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(SERVICE_UNAVAILABLE, "Local clip analysis is unavailable.");
    }

    private static ResponseStatusException busy() {
        return new ResponseStatusException(TOO_MANY_REQUESTS, "This model is busy. Try again in a moment.");
    }
}
