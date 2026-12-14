package io.github.huijingmen.softeng789.classroommonitoring.vision;

import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class CaresFrameServiceTest {
    @Test void classroomPoseCanSelectRtmPoseWithoutAnyCaresFacePath() throws Exception {
        var gateway = mock(VisionGateway.class);
        var service = new CaresFrameService(gateway, new VisionProviderPolicy("openvino"), "rtmpose");
        var mapper = JsonMapper.builder().build();
        var pose = mapper.readTree("{\"provider\":\"rtmpose\",\"schema\":\"coco17-normalized-v1\",\"width\":640,\"height\":480,\"people\":[],\"events\":[]}");
        when(gateway.pose(any())).thenReturn(pose);
        assertThat(service.analyzeClassroomPose(UUID.randomUUID(), new byte[]{1})).isEqualTo(pose);
        assertThatThrownBy(() -> service.analyzeStudentFrame(UUID.randomUUID(), new byte[]{1}))
                .isInstanceOf(ResponseStatusException.class);
        verify(gateway, never()).frame(any());

        var invalid = mapper.readTree("{\"provider\":\"rtmpose\",\"schema\":\"coco17-normalized-v1\",\"width\":640,\"height\":480,\"people\":[{\"keypoints\":[]}],\"events\":[]}");
        when(gateway.pose(any())).thenReturn(invalid);
        assertThatThrownBy(() -> service.analyzeClassroomPose(UUID.randomUUID(), new byte[]{1}))
                .isInstanceOf(ResponseStatusException.class);
    }
    @Test void serializesSameAccountAndDoesNotInventEvents() throws Exception {
        var gateway = mock(VisionGateway.class);
        var service = new CaresFrameService(gateway, new VisionProviderPolicy("cares"));
        var pose = JsonMapper.builder().build().readTree("{\"provider\":\"cares\",\"keypoints\":[],\"events\":[]}");
        var started = new CountDownLatch(1); var finish = new CountDownLatch(1);
        when(gateway.pose(any())).thenAnswer(call -> { started.countDown(); assertThat(finish.await(5, TimeUnit.SECONDS)).isTrue(); return pose; });
        UUID id = UUID.randomUUID();
        try (var executor = Executors.newSingleThreadExecutor()) {
            var first = executor.submit(() -> service.analyzeClassroomPose(id, new byte[]{1}));
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> service.analyzeClassroomPose(id, new byte[]{1})).isInstanceOf(ResponseStatusException.class);
            finish.countDown(); assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo(pose);
        } finally { finish.countDown(); }
        verify(gateway, times(1)).pose(any());
    }

    @Test void wrongProviderInvalidImagesAndInvalidResponsesFailClosed() {
        var gateway = mock(VisionGateway.class);
        var local = new CaresFrameService(gateway, new VisionProviderPolicy("local"));
        assertThatThrownBy(() -> local.analyzeClassroomPose(UUID.randomUUID(), new byte[]{1})).isInstanceOf(ResponseStatusException.class);
        var cares = new CaresFrameService(gateway, new VisionProviderPolicy("cares"));
        assertThatThrownBy(() -> cares.analyzeClassroomPose(UUID.randomUUID(), new byte[0])).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> cares.analyzeClassroomPose(UUID.randomUUID(), new byte[]{1})).isInstanceOf(ResponseStatusException.class);
    }
}
