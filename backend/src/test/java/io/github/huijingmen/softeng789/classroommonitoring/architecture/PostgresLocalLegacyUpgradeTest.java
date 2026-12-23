package io.github.huijingmen.softeng789.classroommonitoring.architecture;

import java.nio.file.*;
import java.sql.*;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import static org.assertj.core.api.Assertions.*;

/** Runs only on a disposable restore, never against the development database. */
@EnabledIfSystemProperty(named = "schemaCheck.url", matches = "jdbc:postgresql://127\\.0\\.0\\.1:.*classlens_schema_locallegacy")
class PostgresLocalLegacyUpgradeTest {
    @Test void historicalV7RemainsValidatedAndKioskMigrationsPreserveEveryExistingRow() throws Exception {
        String url = System.getProperty("schemaCheck.url");
        Path overlay = Path.of(System.getProperty("schemaCheck.localMigrationDir")).toRealPath();
        assertThat(overlay.getFileName().toString()).startsWith("classlens-local-flyway-");
        assertThat(Files.isRegularFile(overlay.resolve("V7__live_camera_attendance.sql"))).isTrue();
        var flyway = Flyway.configure().dataSource(url, "postgres", "schema-test-only")
                .locations("filesystem:" + overlay).validateOnMigrate(true).baselineOnMigrate(false)
                .cleanDisabled(true).outOfOrder(false).load();
        try (var connection = DriverManager.getConnection(url, "postgres", "schema-test-only")) {
            Map<String, String> before = fingerprints(connection);
            assertThat(before).containsKeys("students", "attendance_records", "cv_face_profiles");
            int installed = Integer.parseInt(flyway.info().current().getVersion().getVersion());
            assertThat(installed).isBetween(9, 13);
            assertThat(flyway.migrate().migrationsExecuted).isEqualTo(16 - installed);
            assertThat(flyway.migrate().migrationsExecuted).isZero();
            flyway.validate();
            assertThat(flyway.info().current().getVersion().getVersion()).isEqualTo("16");
            var after = fingerprints(connection);
            before.remove("student_number_reservations"); // Explicitly retired by V13.
            before.forEach((table, digest) -> assertThat(after.get(table)).as(table).isEqualTo(digest));
            assertThat(after).containsKeys("kiosk_sessions", "kiosk_attempts", "kiosk_evidence", "kiosk_review_items", "student_parent_contacts", "student_guardians", "student_number_issuer", "signup_consents");
            try (var sql = connection.createStatement(); var row = sql.executeQuery(
                    "SELECT script, checksum FROM flyway_schema_history WHERE version = '7'")) {
                assertThat(row.next()).isTrue();
                assertThat(row.getString(1)).isEqualTo("V7__live_camera_attendance.sql");
                assertThat(row.getInt(2)).isEqualTo(-368779965);
            }
            assertThatThrownBy(flyway::clean).hasMessageContaining("cleanDisabled");
        }
    }
    private Map<String, String> fingerprints(Connection connection) throws SQLException {
        List<String> names = new ArrayList<>();
        try (var sql = connection.createStatement(); var rows = sql.executeQuery(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'flyway_schema_history'")) {
            while (rows.next()) names.add(rows.getString(1));
        }
        Map<String, String> result = new TreeMap<>();
        for (String name : names) {
            if (!name.matches("[a-z_]+")) throw new IllegalStateException("Unexpected table identifier");
            // Newly added nullable registration metadata is not part of a historical student's data.
            String value = name.equals("students")
                    ? "(to_jsonb(t) - 'registration_contact_policy_version' - 'registration_contact_policy_accepted_at' - 'date_of_birth' - 'school_name' - 'address' - 'phone' - 'contact_email' - 'signup_checks_required' - 'email_verified_at' - 'profile_revision')"
                    : name.equals("account_links") ? "(to_jsonb(t) - 'subject_id' - 'subject_revision')" : "to_jsonb(t)";
            try (var sql = connection.createStatement(); var row = sql.executeQuery(
                    "SELECT count(*) || ':' || md5(coalesce(string_agg(md5(" + value + "::text), '' "
                    + "ORDER BY md5(" + value + "::text)), '')) FROM public.\"" + name + "\" t")) {
                row.next(); result.put(name, row.getString(1));
            }
        }
        return result;
    }
}
