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


def main():
    baseline = run("git", "-C", str(ROOT), "show", BASELINE + ":database/schema.sql")
    name = "classlens-schema-check-" + uuid.uuid4().hex[:12]
    container = run("docker", "run", "--detach", "--rm", "--name", name,
        "-e", "POSTGRES_PASSWORD=schema-test-only", "-p", "127.0.0.1::5432", "postgres:16")
    if not container or any(char not in "0123456789abcdef" for char in container):
        raise RuntimeError("Unexpected disposable container ID.")
    try:
        for _ in range(60):
            # The image's temporary initialization server accepts Unix sockets only.
            # Wait for the final TCP server so readiness cannot race that restart.
            check = subprocess.run(["docker", "exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"], capture_output=True)
            if check.returncode == 0:
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("Disposable PostgreSQL did not become ready.")
        port = run("docker", "port", container, "5432/tcp").rsplit(":", 1)[1]

        def sql(database, contents):
            return run("docker", "exec", "-i", container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
                "-h", "127.0.0.1", "-U", "postgres", "-d", database, data=contents)

        for database in ("classlens_schema_fresh", "classlens_schema_upgrade", "classlens_schema_webcam_v6"):
            sql("postgres", "CREATE DATABASE " + database)
        # The archived schema contains destructive historical transformations. Its guard must
        # reject execution, roll back the whole file and preserve an installed database.
        sql("postgres", "CREATE DATABASE classlens_schema_reference_guard")
        sql("classlens_schema_reference_guard", "CREATE TABLE review_sentinel (value text); INSERT INTO review_sentinel VALUES ('preserve');")
        try:
            sql("classlens_schema_reference_guard", (ROOT / "database/schema.sql").read_text())
        except RuntimeError as error:
            if "historical reference only" not in str(error):
                raise
        else:
            raise RuntimeError("Historical schema unexpectedly accepted execution.")
        if sql("classlens_schema_reference_guard", "COPY review_sentinel TO STDOUT") != "preserve":
            raise RuntimeError("Historical schema guard changed installed data.")
        if sql("classlens_schema_reference_guard", "COPY (SELECT count(*) FROM pg_tables WHERE schemaname='public') TO STDOUT") != "1":
            raise RuntimeError("Historical schema guard permitted schema changes.")
        # Fresh database is deliberately empty: Flyway, not Docker init or Hibernate, owns DDL.
        sql("classlens_schema_upgrade", baseline)
        migrations = sorted((ROOT / "database/migrations").glob("*.sql"))
        for migration in migrations:
            if migration.name >= "20260926":
                sql("classlens_schema_upgrade", migration_sql(migration))
        databases = ["classlens_schema_fresh", "classlens_schema_upgrade", "classlens_schema_webcam_v6"]
        fixture = os.environ.get("CLASSLENS_SCHEMA_FIXTURE_BACKUP")
        if fixture:
            backup = Path(fixture).resolve(strict=True)
            if not backup.is_file() or backup.stat().st_size == 0:
                raise RuntimeError("Expected a non-empty backup fixture.")
            sql("postgres", "CREATE DATABASE classlens_schema_localcopy")
            with backup.open("rb") as source:
                subprocess.run(["docker", "exec", "-i", container, "pg_restore", "--exit-on-error", "--no-owner", "--no-privileges",
                    "-U", "postgres", "-d", "classlens_schema_localcopy"], stdin=source, check=True, capture_output=True)
            databases.append("classlens_schema_localcopy")
        legacy_backup = os.environ.get("CLASSLENS_LEGACY_WEBCAM_BACKUP")
        if legacy_backup:
            backup = Path(legacy_backup).resolve(strict=True)
            if not backup.is_file() or backup.stat().st_size == 0:
                raise RuntimeError("Expected a non-empty historical local backup.")
            sql("postgres", "CREATE DATABASE classlens_schema_locallegacy")
            with backup.open("rb") as source:
                subprocess.run(["docker", "exec", "-i", container, "pg_restore", "--exit-on-error", "--no-owner", "--no-privileges",
                    "-U", "postgres", "-d", "classlens_schema_locallegacy"], stdin=source, check=True, capture_output=True)
            overlay = run("python3", str(ROOT / "scripts/prepare-local-legacy-webcam-migrations.py"))
            print("Validating historical local V7 and row-preserving kiosk upgrade on disposable restore", flush=True)
            run("mvn", "-q", "-f", str(ROOT / "backend/pom.xml"), "-Dtest=PostgresLocalLegacyUpgradeTest",
                "-DschemaCheck.url=jdbc:postgresql://127.0.0.1:" + port + "/classlens_schema_locallegacy",
                "-DschemaCheck.localMigrationDir=" + overlay, "test")
            run("mvn", "-q", "-f", str(ROOT / "backend/pom.xml"), "-Dtest=PostgresSchemaContractTest",
                "-DschemaCheck.url=jdbc:postgresql://127.0.0.1:" + port + "/classlens_schema_locallegacy", "test")
        for database in databases:
            print("Validating versioned migrations:", database, flush=True)
            run("mvn", "-q", "-f", str(ROOT / "backend/pom.xml"), "-Dtest=PostgresMigrationTest",
                "-DschemaCheck.url=jdbc:postgresql://127.0.0.1:" + port + "/" + database, "test")
            print("Validating PostgreSQL ORM contract:", database, flush=True)
            run("mvn", "-q", "-f", str(ROOT / "backend/pom.xml"), "-Dtest=PostgresSchemaContractTest,PostgresSessionRestartTest,PostgresStaffAuthorizationTest",
                "-DschemaCheck.url=jdbc:postgresql://127.0.0.1:" + port + "/" + database, "test")
        print("PASS: fresh/historical schema, HTTP sessions, shared login budgets, staff authorization locks and concurrent single-use account links across restarts validated on disposable PostgreSQL.")
    finally:
        # --rm deletes only this newly-created test container and its anonymous data, never named project volumes.
        subprocess.run(["docker", "stop", "--time", "1", container], check=False, capture_output=True)


if __name__ == "__main__":
    main()
