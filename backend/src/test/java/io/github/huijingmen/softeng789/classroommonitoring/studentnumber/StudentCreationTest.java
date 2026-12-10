package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;

import io.github.huijingmen.softeng789.classroommonitoring.dto.CreateStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.entity.StudentLevel;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Teacher;
import io.github.huijingmen.softeng789.classroommonitoring.repository.StudentRepository;
import io.github.huijingmen.softeng789.classroommonitoring.repository.TeacherRepository;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionAuthService;
import io.github.huijingmen.softeng789.classroommonitoring.service.StudentService;
import jakarta.persistence.EntityManager;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static io.github.huijingmen.softeng789.classroommonitoring.auth.BrowserTestSession.browserSession;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:student-creation-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa",
    "spring.datasource.password=", "spring.jpa.hibernate.ddl-auto=create-drop"
})
@ActiveProfiles("postgres")
@AutoConfigureMockMvc
@Import(StudentCreationTest.FixedIssuer.class)
class StudentCreationTest {
    @TestConfiguration(proxyBeanMethods = false)
    static class FixedIssuer {
        @Bean @Primary
        StudentNumberService fixedStudentNumbers(StudentRepository students, EntityManager em,
                PlatformTransactionManager manager) {
            // Jan 1 in UTC, just after midnight on Jan 2 in Auckland.
            return new StudentNumberService(students, em, manager,
                    Clock.fixed(Instant.parse("2035-01-01T11:00:01Z"), ZoneOffset.UTC));
        }
    }

    @Autowired StudentService service;
    @Autowired StudentRepository students;
    @Autowired TeacherRepository teachers;
    @Autowired SessionAuthService sessions;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    @BeforeEach void cleanStudents() { students.deleteAll(); }

    CreateStudentRequest request(String email) {
        return new CreateStudentRequest(email, "Sample", "Student", "Test course", List.of("Test course"),
                "A1", "Test programme", false, StudentLevel.LEVEL_1);
    }

    Student seed(String number) {
        var student = new Student();
        student.setStudentNumber(number);
        student.setUniversityEmail(number + "@creation.test");
        student.setFirstName("Existing"); student.setLastName("Student");
        student.setCourse("Test course"); student.setSeat("A1"); student.setProgramme("Test programme");
        return student;
    }

    String staffSession(String role) {
        String suffix = UUID.randomUUID().toString();
        var teacher = new Teacher();
        teacher.setStaffNumber(suffix); teacher.setEmail(suffix + "@staff.test");
        teacher.setName("Creation test staff"); teacher.setRole(role);
        teacher = teachers.saveAndFlush(teacher);
        return sessions.issueToken(role, teacher.getId(), teacher.getName(), teacher.getEmail(), "APPROVED").token();
    }

    @Test void createsWithAucklandDateAndNextFreeNumber() {
        students.saveAllAndFlush(List.of(seed("350102001"), seed("350102003")));
        var first = service.createStudent(request("first@creation.test"));
        var second = service.createStudent(request("second@creation.test"));
        assertThat(first.studentNumber()).isEqualTo("350102002");
        assertThat(second.studentNumber()).isEqualTo("350102004");
        assertThat(students.findById(first.id()).orElseThrow().getStudentNumber()).isEqualTo("350102002");
        assertThat(students.findById(second.id()).orElseThrow().getStudentNumber()).isEqualTo("350102004");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void httpCreationIssuesAnIdWithOrWithoutALegacyStudentNumber(boolean includeLegacyNumber) throws Exception {
        var body = json.createObjectNode().put("universityEmail", "http@creation.test")
                .put("firstName", "Sample").put("lastName", "Student").put("course", "Test course")
                .put("seat", "A1").put("programme", "Test programme")
                .put("consentGiven", false).put("level", "LEVEL_1");
        if (includeLegacyNumber) body.put("studentNumber", "MANUALLY-CHOSEN");
        var result = mvc.perform(post("/api/students").with(browserSession(staffSession("ADMIN")))
                .contentType("application/json").content(body.toString()))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.studentNumber").value("350102001"))
                .andReturn();
        UUID id = UUID.fromString(json.readTree(result.getResponse().getContentAsString()).get("id").asText());
        assertThat(students.findById(id).orElseThrow().getStudentNumber()).isEqualTo("350102001");
        assertThat(students.count()).isEqualTo(1);
    }

    @Test void httpCreationStillRequiresAnAdmin() throws Exception {
        mvc.perform(post("/api/students").with(browserSession(staffSession("TEACHER")))
                .contentType("application/json").content(json.writeValueAsString(request("denied@creation.test"))))
                .andExpect(status().isForbidden());
        assertThat(students.count()).isZero();
    }

    @Test void exhaustedDayReturns503WithoutCreatingAStudent() throws Exception {
        var existing = new ArrayList<Student>();
        for (int i = 1; i <= 999; i++) existing.add(seed("350102" + String.format(Locale.ROOT, "%03d", i)));
        students.saveAllAndFlush(existing);
        mvc.perform(post("/api/students").with(browserSession(staffSession("ADMIN")))
                .contentType("application/json").content(json.writeValueAsString(request("full@creation.test"))))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.detail").value(
                        "All of today's student IDs have been assigned. Please try again tomorrow or contact the school."));
        assertThat(students.count()).isEqualTo(999);
        assertThat(students.findByUniversityEmailIgnoreCase("full@creation.test")).isEmpty();
    }
}
