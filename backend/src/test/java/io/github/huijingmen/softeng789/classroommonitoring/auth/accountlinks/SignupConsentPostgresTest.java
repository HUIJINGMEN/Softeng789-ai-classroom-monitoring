package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import java.sql.DriverManager;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import static org.assertj.core.api.Assertions.*;

/** Real V15 DDL; opt-in disposable PostgreSQL harness only. */
@EnabledIfSystemProperty(named="schemaCheck.url",matches="jdbc:postgresql://127[.]0[.]0[.]1:.*classlens_schema_.*")
class SignupConsentPostgresTest {
    @Test void additiveEvidencePreservesStudentsAndRejectsIncompleteAcceptance() throws Exception {
        try(var connection=DriverManager.getConnection(System.getProperty("schemaCheck.url"),"postgres","schema-test-only")) {
            connection.setAutoCommit(false);
            try(var sql=connection.createStatement()) {
                String schema="signup_"+UUID.randomUUID().toString().replace("-","");
                sql.execute("CREATE SCHEMA "+schema);sql.execute("SET LOCAL search_path TO "+schema);
                sql.execute("CREATE TABLE students (id uuid PRIMARY KEY, approval_status text)");
                sql.execute("CREATE TABLE teachers (id uuid PRIMARY KEY)");
                ScriptUtils.executeSqlScript(connection,new ClassPathResource("db/migration/V5__registration_faces.sql"));
                String id=UUID.randomUUID().toString();
                sql.execute("INSERT INTO students VALUES ('"+id+"','APPROVED')");
                sql.execute("INSERT INTO cv_registration_faces(student_id,attendance_mode,state,submitted_at,expires_at) "
                        +"VALUES ('"+id+"','MANUAL','PENDING',now(),now())");
                ScriptUtils.executeSqlScript(connection,new ClassPathResource("db/migration/V15__signup_consent_flow.sql"));
                try(var rs=sql.executeQuery("SELECT count(*) FROM signup_consents")) {rs.next();assertThat(rs.getInt(1)).isZero();}
                try(var rs=sql.executeQuery("SELECT approval_status FROM students")) {rs.next();assertThat(rs.getString(1)).isEqualTo("APPROVED");}
                try(var rs=sql.executeQuery("SELECT attendance_mode FROM cv_registration_faces")) {
                    rs.next(); assertThat(rs.getString(1)).isEqualTo("MANUAL");
                }
                sql.execute("UPDATE cv_registration_faces SET attendance_mode='FACE_LATER'");
                var point=connection.setSavepoint();
                assertThatThrownBy(() -> sql.execute("UPDATE cv_registration_faces SET attendance_mode='UNKNOWN'"))
                        .isInstanceOf(java.sql.SQLException.class);
                connection.rollback(point);
                for (String field : new String[]{"face_withdrawn_at","guardian_attested_at"}) {
                    assertThatThrownBy(() -> sql.execute("INSERT INTO signup_consents(student_id,"+field+") VALUES ('"+id+"',now())"))
                            .isInstanceOf(java.sql.SQLException.class);
                    connection.rollback(point);
                }
                assertThatThrownBy(() -> sql.execute("INSERT INTO signup_consents (student_id,terms_version) VALUES ('"+id+"','terms-v1')"))
                    .isInstanceOf(java.sql.SQLException.class);
                connection.rollback(point);
                sql.execute("INSERT INTO signup_consents (student_id,terms_version,privacy_version,accepted_at,face_consented_at,face_notice_version) "
                    +"VALUES ('"+id+"','terms-v1','privacy-v1',now(),now(),'minor-face-local-v1')");
                sql.execute("UPDATE signup_consents SET face_withdrawn_at=now() WHERE student_id='"+id+"'");
                try(var rs=sql.executeQuery("SELECT face_withdrawn_at IS NOT NULL FROM signup_consents")) {rs.next();assertThat(rs.getBoolean(1)).isTrue();}
            } finally {connection.rollback();}
        }
    }
}
