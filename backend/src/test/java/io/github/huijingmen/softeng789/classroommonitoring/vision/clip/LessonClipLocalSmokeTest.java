package io.github.huijingmen.softeng789.classroommonitoring.vision.clip;

import io.github.huijingmen.softeng789.classroommonitoring.entity.ClassroomSession;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Teacher;
import io.github.huijingmen.softeng789.classroommonitoring.repository.ClassroomSessionRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.TeacherRepository;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import jakarta.servlet.http.Cookie;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import static io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Opt-in: authenticated Spring to the real loopback models, using only a synthetic test clip. */
@EnabledIfEnvironmentVariable(named = "CLASSLENS_SYNTHETIC_CLIP_SMOKE", matches = ".+")
@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:clip-local-smoke;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop",
    "cv.clip-analysis-enabled=true", "cv.service-url=http://127.0.0.1:8000"
})
@ActiveProfiles("postgres")
@AutoConfigureMockMvc
class LessonClipLocalSmokeTest {
    @Autowired MockMvc mvc;
    @Autowired SessionAuthService auth;
    @Autowired TeacherRepository teachers;
    @Autowired ClassroomSessionRepository sessions;

    @Test void authorisedStaffCanAnalyseClipWithBothPrivateModels() throws Exception {
        byte[] clip = Files.readAllBytes(Path.of(System.getenv("CLASSLENS_SYNTHETIC_CLIP_SMOKE")));
        Teacher admin = new Teacher(); admin.setName("Clip Smoke Admin"); admin.setRole("ADMIN");
        admin.setStaffNumber("CLIP-TEST"); admin.setEmail("clip-smoke@staff.test"); admin = teachers.save(admin);
        String token = auth.issueToken("ADMIN", admin.getId(), admin.getName(), admin.getEmail(), "APPROVED").token();
        ClassroomSession session = new ClassroomSession(); session.setCourse("Clip test"); session.setRoom("Test room");
        session.setTeacher(admin); session.setDate(LocalDate.now());
        session.setStartTime(Instant.now().minusSeconds(60)); session.setEndTime(Instant.now().plusSeconds(3600));
        String path = "/api/vision/sessions/" + sessions.save(session).getId() + "/clip-analysis";

        mvc.perform(get(path).with(browserSession(token)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.enabled").value(true));
        mvc.perform(post(path + "/actions").contentType("video/mp4").content(clip).cookie(new Cookie("classlens-session", token))
                .header("X-Adult-Or-Synthetic-Clip", true)).andExpect(status().isForbidden());
        mvc.perform(post(path + "/actions").contentType("video/mp4").content(clip)
                .with(browserSession(token)).header("X-Adult-Or-Synthetic-Clip", true))
                .andExpect(status().isOk()).andExpect(jsonPath("$.provider").value("mmaction2"))
                .andExpect(jsonPath("$.predictions.length()").value(3));
        mvc.perform(post(path + "/scene").contentType("video/mp4").content(clip)
                .with(browserSession(token)).header("X-Adult-Or-Synthetic-Clip", true))
                .andExpect(status().isOk()).andExpect(jsonPath("$.provider").value("ollama"))
                .andExpect(jsonPath("$.sampledFrames").value(4)).andExpect(jsonPath("$.requiresReview").value(true));
    }
}
