package io.github.huijingmen.softeng789.classroommonitoring.service;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
class AttendanceRosterPolicyTest {
    @Test void historicalRecordsWithUnissuedIdsSortAfterIssuedIdsForSameName() {
        var session=mock(ClassroomSession.class);when(session.getId()).thenReturn(UUID.randomUUID());
        var issued=student("260101001");var pending=student(null);var otherPending=student(null);
        var records=List.of(record(session,pending),record(session,issued),record(session,otherPending));
        assertThat(AttendanceRosterPolicy.roster(session,List.of(),records)).containsExactly(issued,pending,otherPending);
    }
    Student student(String number) {
        var s=mock(Student.class);when(s.getId()).thenReturn(UUID.randomUUID());
        when(s.getLastName()).thenReturn("Student");when(s.getFirstName()).thenReturn("Sample");
        when(s.getStudentNumber()).thenReturn(number);return s;
    }
    AttendanceRecord record(ClassroomSession session, Student student) {
        var r=mock(AttendanceRecord.class);when(r.getSession()).thenReturn(session);when(r.getStudent()).thenReturn(student);return r;
    }
}
