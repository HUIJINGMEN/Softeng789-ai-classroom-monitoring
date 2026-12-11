package io.github.huijingmen.softeng789.classroommonitoring.architecture;
import java.nio.file.*;
import java.sql.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class SignupGuardiansMigrationTest {
    @Test void v13CopiesFirstThreeContactsWithoutChangingLegacyRowsAndDropsReservations() throws Exception {
        try(var connection=DriverManager.getConnection("jdbc:h2:mem:v13-migration;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE","sa","");var sql=connection.createStatement()) {
            sql.execute("CREATE TABLE students(id uuid PRIMARY KEY,student_number varchar(255) NOT NULL UNIQUE)");
            sql.execute("CREATE TABLE teachers(id uuid PRIMARY KEY)");
            sql.execute("CREATE TABLE student_parent_contacts(student_id uuid,contact_order integer,phone varchar(32),email varchar(254))");
            sql.execute("CREATE TABLE student_number_reservations(student_number varchar(32) PRIMARY KEY)");
            sql.execute("CREATE TABLE account_links(purpose varchar(32), CONSTRAINT account_links_purpose_check CHECK(purpose IN ('STUDENT_REGISTRATION','STAFF_ACTIVATION','PASSWORD_RESET')))");
            var student=UUID.randomUUID();sql.execute("INSERT INTO students VALUES ('"+student+"','LEGACY')");
            for(int i=0;i<4;i++) sql.execute("INSERT INTO student_parent_contacts VALUES ('"+student+"',"+i+",'021000000',' Parent"+i+"@Example.Test ')");
            var migration=Files.readString(Path.of("src/main/resources/db/migration/V13__student_signup_guardians.sql"));
            org.h2.tools.RunScript.execute(connection,new java.io.StringReader(migration));
            try(var rows=sql.executeQuery("SELECT position,name,relationship,email,revision FROM student_guardians ORDER BY position")) {
                for(int i=1;i<=3;i++) {assertThat(rows.next()).isTrue();assertThat(rows.getInt(1)).isEqualTo(i);
                    assertThat(rows.getString(2)).isNull();assertThat(rows.getString(3)).isNull();
                    assertThat(rows.getString(4)).isEqualTo("parent"+(i-1)+"@example.test");assertThat(rows.getObject(5)).isNull();}
                assertThat(rows.next()).isFalse();
            }
            try(var rows=sql.executeQuery("SELECT count(*) FROM student_parent_contacts")){rows.next();assertThat(rows.getInt(1)).isEqualTo(4);}
            assertThatThrownBy(() -> sql.executeQuery("SELECT * FROM student_number_reservations")).isInstanceOf(SQLException.class);
            sql.execute("INSERT INTO students(id) VALUES ('"+UUID.randomUUID()+"'),('"+UUID.randomUUID()+"')");
            sql.execute("INSERT INTO account_links(purpose) VALUES ('STUDENT_EMAIL'),('GUARDIAN_VERIFICATION')");
        }
    }
}
