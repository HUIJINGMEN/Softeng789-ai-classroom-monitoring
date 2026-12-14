package io.github.huijingmen.softeng789.classroommonitoring.vision.clip;

import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import io.github.huijingmen.softeng789.classroommonitoring.service.StaffAccessService;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import static org.mockito.Mockito.*;
import static org.springframework.http.HttpStatus.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class LessonClipControllerTest {
    private final UUID session = UUID.randomUUID();
    private final UUID staff = UUID.randomUUID();
    private final String path = "/api/vision/sessions/" + session + "/clip-analysis";
    private final SessionAuthService auth = mock(SessionAuthService.class);
    private final StaffAccessService access = mock(StaffAccessService.class);
    private final LessonClipGateway gateway = mock(LessonClipGateway.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new LessonClipController(auth, access, gateway)).build();
    private final byte[] clip = {1, 2, 3};

    @BeforeEach void setUp() {
        when(auth.requireTeacher(null)).thenThrow(new ResponseStatusException(UNAUTHORIZED));
        when(auth.requireTeacher("student")).thenThrow(new ResponseStatusException(FORBIDDEN));
        when(auth.requireTeacher("staff")).thenReturn(staff);
        when(gateway.enabled()).thenReturn(true);
    }

    @Test void unauthenticatedStudentAndUnassignedTeacherCannotAnalyze() throws Exception {
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(post(path + "/scene").contentType("video/mp4").content(clip).header("Authorization", "student"))
                .andExpect(status().isForbidden());
        doThrow(new ResponseStatusException(FORBIDDEN)).when(access).requireSessionAccess(staff, session);
        mvc.perform(post(path + "/actions").contentType("video/mp4").content(clip).header("Authorization", "staff")
                .header("X-Adult-Or-Synthetic-Clip", true)).andExpect(status().isForbidden());
        verifyNoInteractions(gateway);
    }

    @Test void requiresConfirmationAndRejectsUnsupportedTypesAndOversizedClips() throws Exception {
        mvc.perform(post(path + "/actions").contentType("video/mp4").header("Authorization", "staff").content(clip))
                .andExpect(status().isBadRequest());
        mvc.perform(post(path + "/actions").contentType("image/jpeg").header("Authorization", "staff").content(clip))
                .andExpect(status().isUnsupportedMediaType());
        mvc.perform(post(path + "/scene").contentType("video/mp4").header("Authorization", "staff")
                .header("X-Adult-Or-Synthetic-Clip", true).content(new byte[LessonClipGateway.MAX_BYTES + 1]))
                .andExpect(status().isPayloadTooLarge());
        verify(gateway, never()).analyze(any(), any());
    }

    @Test void returnsLocalResultWithoutCachingAndUsesOnlyNamedModes() throws Exception {
        when(gateway.analyze(LessonClipGateway.Analysis.ACTIONS, clip))
                .thenReturn(JsonMapper.builder().build().readTree("{\"provider\":\"mmaction2\",\"scope\":\"clip\"}"));
        mvc.perform(post(path + "/actions").contentType("video/mp4").header("Authorization", "staff")
                .header("X-Adult-Or-Synthetic-Clip", true).content(clip))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.provider").value("mmaction2"));
        mvc.perform(post(path + "/gemini").contentType("video/mp4").header("Authorization", "staff")
                .header("X-Adult-Or-Synthetic-Clip", true).content(clip)).andExpect(status().isNotFound());
        verify(gateway).analyze(LessonClipGateway.Analysis.ACTIONS, clip);
    }
}
