package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import java.nio.file.*;
import java.sql.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import static org.assertj.core.api.Assertions.*;

/** Actual V14 DDL, only in the disposable schema harness; H2 cannot validate partial indexes. */
@EnabledIfSystemProperty(named="schemaCheck.url",matches="jdbc:postgresql://127\\.0\\.0\\.1:.*classlens_schema_.*")
class GuardianFacePostgresTest {
    @Test void migrationKeepsConsentSeparateAndEnforcesHistoryChecksAndCascade() throws Exception {
        try(var c=DriverManager.getConnection(System.getProperty("schemaCheck.url"),"postgres","schema-test-only")) {
            c.setAutoCommit(false);
            try(var sql=c.createStatement()) {
                String schema="guardian_face_"+UUID.randomUUID().toString().replace("-","");
                sql.execute("CREATE SCHEMA "+schema);sql.execute("SET LOCAL search_path TO "+schema);
                sql.execute("CREATE TABLE students(id uuid PRIMARY KEY,date_of_birth date,approval_status varchar(20),consent_given boolean)");
                sql.execute("CREATE TABLE account_links(purpose varchar(32), CONSTRAINT account_links_purpose_check CHECK(purpose IN "
                        +"('STUDENT_REGISTRATION','STAFF_ACTIVATION','PASSWORD_RESET','STUDENT_EMAIL','GUARDIAN_VERIFICATION')))");
                UUID student=UUID.randomUUID();
                sql.execute("INSERT INTO students VALUES ('"+student+"','2015-01-01','APPROVED',true)");
                sql.execute(Files.readString(Path.of("src/main/resources/db/migration/V14__identity_and_guardian_face_consent.sql")));
                try(var rows=sql.executeQuery("SELECT count(*) FROM guardian_face_consents")){rows.next();assertThat(rows.getInt(1)).isZero();}
                try(var rows=sql.executeQuery("SELECT id FROM student_signup_gate")){assertThat(rows.next()).isTrue();assertThat(rows.getInt(1)).isEqualTo(1);assertThat(rows.next()).isFalse();}
                sql.execute("INSERT INTO account_links VALUES ('GUARDIAN_FACE_CONSENT'),('GUARDIAN_FACE_WITHDRAWAL')");
                var point=c.setSavepoint();
                assertThatThrownBy(() -> sql.execute("INSERT INTO guardian_face_consents(id,student_id,notice_version) VALUES ('"
                        +UUID.randomUUID()+"','"+student+"','test')")).isInstanceOf(SQLException.class);
                c.rollback(point);
                UUID grant=UUID.randomUUID();
                sql.execute("INSERT INTO guardian_face_consents(id,student_id,guardian_revision,notice_version,granted_at,grant_method) VALUES ('"
                        +grant+"','"+student+"','"+UUID.randomUUID()+"','guardian-face-local-v1',now(),'GUARDIAN_LINK')");
                point=c.setSavepoint();
                assertThatThrownBy(() -> sql.execute("UPDATE guardian_face_consents SET withdrawn_at=now() WHERE id='"+grant+"'"))
                        .isInstanceOf(SQLException.class);
                c.rollback(point);
                sql.execute("UPDATE guardian_face_consents SET withdrawn_at=now(),withdrawal_method='STUDENT' WHERE id='"+grant+"'");
                try(var rows=sql.executeQuery("SELECT granted_at IS NOT NULL AND grant_method='GUARDIAN_LINK' FROM guardian_face_consents"))
                {rows.next();assertThat(rows.getBoolean(1)).isTrue();}
                try(var rows=sql.executeQuery("SELECT indexdef FROM pg_indexes WHERE schemaname='"+schema+"' AND indexname='idx_guardian_face_current'"))
                {rows.next();assertThat(rows.getString(1)).contains("WHERE","withdrawn_at IS NULL");}
                sql.execute("DELETE FROM students WHERE id='"+student+"'");
                try(var rows=sql.executeQuery("SELECT count(*) FROM guardian_face_consents")){rows.next();assertThat(rows.getInt(1)).isZero();}
            } finally {c.rollback();}
        }
    }
}
