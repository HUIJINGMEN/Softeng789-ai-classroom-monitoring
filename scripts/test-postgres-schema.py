#!/usr/bin/env python3
"""Disposable PostgreSQL: fresh schema and a real pre-billing schema upgraded through the migrations.

Owns a new container with a random ID and loopback-only random port. Never targets the project's DB.
"""
from pathlib import Path
import os
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent
BASELINE = "a97150b"


def run(*args, data=None):
    result = subprocess.run(args, input=data, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr[-8000:] or result.stdout[-8000:])
    return result.stdout.strip()


def migration_sql(migration):
    contents = migration.read_text()
    lines = []
    for line in contents.splitlines():
        if line.startswith("\\ir "):
            target = (migration.parent / line[4:]).resolve()
            canonical = (ROOT / "backend/src/main/resources/db/migration").resolve()
            if target.parent != canonical or not target.is_file():
                raise ValueError("Unexpected migration include")
            lines.append(target.read_text())
        else:
            lines.append(line)
    return "\n".join(lines)


class DisposablePostgres:
    """A new postgres:16 container with a random ID on a loopback-only random port."""

    def __init__(self):
        name = "classlens-schema-check-" + uuid.uuid4().hex[:12]
        self.container = run("docker", "run", "--detach", "--rm", "--name", name,
            "-e", "POSTGRES_PASSWORD=schema-test-only", "-p", "127.0.0.1::5432", "postgres:16")
        if not self.container or any(char not in "0123456789abcdef" for char in self.container):
            raise RuntimeError("Unexpected disposable container ID.")
        self.port = ""

    def wait_until_ready(self):
        for _ in range(60):
            # The image's temporary initialization server accepts Unix sockets only.
            # Wait for the final TCP server so readiness cannot race that restart.
            check = subprocess.run(["docker", "exec", self.container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"], capture_output=True)
            if check.returncode == 0:
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("Disposable PostgreSQL did not become ready.")
        self.port = run("docker", "port", self.container, "5432/tcp").rsplit(":", 1)[1]

    def sql(self, database, contents):
        return run("docker", "exec", "-i", self.container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
            "-h", "127.0.0.1", "-U", "postgres", "-d", database, data=contents)

    def restore(self, database, backup):
        self.sql("postgres", "CREATE DATABASE " + database)
        with backup.open("rb") as source:
            subprocess.run(["docker", "exec", "-i", self.container, "pg_restore", "--exit-on-error", "--no-owner", "--no-privileges",
                "-U", "postgres", "-d", database], stdin=source, check=True, capture_output=True)

    def stop(self):
        # --rm deletes only this newly-created test container and its anonymous data, never named project volumes.
        subprocess.run(["docker", "stop", "--time", "1", self.container], check=False, capture_output=True)


def maven_test(tests, port, database, *options):
    run("mvn", "-q", "-f", str(ROOT / "backend/pom.xml"), "-Dtest=" + tests,
        "-DschemaCheck.url=jdbc:postgresql://127.0.0.1:" + port + "/" + database, *options, "test")


def check_reference_schema_guard(db):
    """The archived schema contains destructive historical transformations. Its guard must
    reject execution, roll back the whole file and preserve an installed database."""
    guard = "classlens_schema_reference_guard"
    db.sql("postgres", "CREATE DATABASE " + guard)
    db.sql(guard, "CREATE TABLE review_sentinel (value text); INSERT INTO review_sentinel VALUES ('preserve');")
    try:
        db.sql(guard, (ROOT / "database/schema.sql").read_text())
    except RuntimeError as error:
        if "historical reference only" not in str(error):
            raise
    else:
        raise RuntimeError("Historical schema unexpectedly accepted execution.")
    if db.sql(guard, "COPY review_sentinel TO STDOUT") != "preserve":
        raise RuntimeError("Historical schema guard changed installed data.")
    if db.sql(guard, "COPY (SELECT count(*) FROM pg_tables WHERE schemaname='public') TO STDOUT") != "1":
        raise RuntimeError("Historical schema guard permitted schema changes.")


def prepare_upgrade_database(db, baseline):
    # Fresh database is deliberately empty: Flyway, not Docker init or Hibernate, owns DDL.
    db.sql("classlens_schema_upgrade", baseline)
    for migration in sorted((ROOT / "database/migrations").glob("*.sql")):
        if migration.name >= "20260926":
            db.sql("classlens_schema_upgrade", migration_sql(migration))


def backup_from_env(variable, problem):
    """An optional local backup named by an environment variable; it must be a non-empty file."""
    value = os.environ.get(variable)
    if not value:
        return None
    backup = Path(value).resolve(strict=True)
    if not backup.is_file() or backup.stat().st_size == 0:
        raise RuntimeError(problem)
    return backup


def validate_local_legacy_upgrade(db, backup):
    database = "classlens_schema_locallegacy"
    db.restore(database, backup)
    overlay = run("python3", str(ROOT / "scripts/prepare-local-legacy-webcam-migrations.py"))
    print("Validating historical local V7 and row-preserving kiosk upgrade on disposable restore", flush=True)
    maven_test("PostgresLocalLegacyUpgradeTest", db.port, database, "-DschemaCheck.localMigrationDir=" + overlay)
    maven_test("PostgresSchemaContractTest", db.port, database)


def validate_versioned_migrations(db, databases):
    for database in databases:
        print("Validating versioned migrations:", database, flush=True)
        maven_test("PostgresMigrationTest", db.port, database)
        print("Validating PostgreSQL ORM contract:", database, flush=True)
        maven_test("PostgresSchemaContractTest,PostgresSessionRestartTest,PostgresStaffAuthorizationTest,GuardianFacePostgresTest,SignupConsentPostgresTest", db.port, database)


def main():
    baseline = run("git", "-C", str(ROOT), "show", BASELINE + ":database/schema.sql")
    db = DisposablePostgres()
    try:
        db.wait_until_ready()
        databases = ["classlens_schema_fresh", "classlens_schema_upgrade", "classlens_schema_webcam_v6"]
        for database in databases:
            db.sql("postgres", "CREATE DATABASE " + database)
        check_reference_schema_guard(db)
        prepare_upgrade_database(db, baseline)
        fixture = backup_from_env("CLASSLENS_SCHEMA_FIXTURE_BACKUP", "Expected a non-empty backup fixture.")
        if fixture:
            db.restore("classlens_schema_localcopy", fixture)
            databases.append("classlens_schema_localcopy")
        legacy = backup_from_env("CLASSLENS_LEGACY_WEBCAM_BACKUP", "Expected a non-empty historical local backup.")
        if legacy:
            validate_local_legacy_upgrade(db, legacy)
        validate_versioned_migrations(db, databases)
        print("PASS: fresh/historical schema, HTTP sessions, shared login budgets, staff authorization locks and concurrent single-use account links across restarts validated on disposable PostgreSQL.")
    finally:
        db.stop()


if __name__ == "__main__":
    main()
