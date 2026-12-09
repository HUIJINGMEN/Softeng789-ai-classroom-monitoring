package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
/** V14 seeds one row. Its transaction lock serializes the duplicate-check/insert interval. */
@Entity
@Table(name = "student_signup_gate")
public class StudentSignupGate {
    @Id private Integer id;
    protected StudentSignupGate() {}
}
