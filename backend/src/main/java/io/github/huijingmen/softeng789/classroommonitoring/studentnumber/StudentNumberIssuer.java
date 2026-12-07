package io.github.huijingmen.softeng789.classroommonitoring.studentnumber;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
/** One durable mutex shared by every application instance and number-writing transaction. */
@Entity @Table(name="student_number_issuer")
public class StudentNumberIssuer {
    @Id private Integer id;
    protected StudentNumberIssuer() {}
    StudentNumberIssuer(int id) { this.id=id; }
}
