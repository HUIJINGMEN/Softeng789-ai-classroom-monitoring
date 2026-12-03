#!/usr/bin/env python3
"""Private, verified source/config/model backup before an integration.

Regenerable dependency/build directories are excluded. Git refs and the running
PostgreSQL database get independent backups. Never prints credential values.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent.parent
SKIP = {'.git', 'node_modules', '.venv', 'target', 'dist', '__pycache__', '.pytest_cache', '.mypy_cache'}


def run(*args):
    return subprocess.run(args, cwd=ROOT, check=True, capture_output=True).stdout


def digest(stream):
    value = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024*1024), b''):
        value.update(chunk)
    return value.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--parent', type=Path, required=True)
    args = parser.parse_args()
    destination = Path(tempfile.mkdtemp(prefix='ClassLens_integration_backup_20261128_', dir=args.parent))
    destination.chmod(0o700)
    for filename, command in [
        ('git-status.txt', ['git','status','--porcelain=v1','--branch']),
        ('tracked-changes.patch', ['git','diff','--binary','HEAD']),
        ('staged-changes.patch', ['git','diff','--binary','--cached']),
        ('head.txt', ['git','rev-parse','HEAD']),
    ]:
        (destination/filename).write_bytes(run(*command))
    run('git','bundle','create',str(destination/'repository.bundle'),'--all')
    print('Backup directory:', destination, flush=True)
    manifest = {}
    archive = destination/'workspace.tar.gz'
    with tarfile.open(archive, 'w:gz', compresslevel=3, dereference=False) as tar:
        for current, directories, files in os.walk(ROOT, followlinks=False):
            directories[:] = sorted(d for d in directories if d not in SKIP)
            here = Path(current)
            for name in list(directories):
                path = here/name
                if path.is_symlink():
                    tar.add(path, arcname=str(path.relative_to(ROOT)), recursive=False)
                    manifest[str(path.relative_to(ROOT))] = {'symlink': os.readlink(path)}
                    directories.remove(name)
            for name in sorted(files):
                path = here/name
                relative = str(path.relative_to(ROOT))
                if not path.is_file() and not path.is_symlink():
                    continue
                tar.add(path, arcname=relative, recursive=False)
    with tarfile.open(archive, 'r:gz') as tar:
        for entry in tar:
            if entry.isfile():
                with tar.extractfile(entry) as stream:
                    manifest[entry.name] = {'size':entry.size, 'mode':entry.mode, 'sha256':digest(stream)}
            elif entry.issym():
                manifest[entry.name] = {'symlink':entry.linkname}
    for required in ['.env','data/local-cv/service.key','data/local-cv/encryption.key']:
        assert required in manifest, 'Missing required private configuration: '+required
    assert any(name.startswith('models/') for name in manifest), 'Model backup missing'
    (destination/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    # pg_dump is transaction-consistent; source the existing environment only in a
    # private child process. Do not expose passwords in arguments or logs.
    command = ['bash','-c', 'set -eu; set -a; source .env; set +a; '
               'TASK_DB_NAME="${DATABASE_URL##*/}"; TASK_DB_NAME="${TASK_DB_NAME%%\\?*}"; '
               'exec docker exec classroom-monitoring-postgres pg_dump -Fc -U "$POSTGRES_USER" -d "$TASK_DB_NAME"']
    with (destination/'database.dump').open('wb') as output:
        subprocess.run(command,cwd=ROOT,stdout=output,stderr=subprocess.PIPE,check=True)
    run('git','bundle','verify',str(destination/'repository.bundle'))
    assert (destination/'database.dump').stat().st_size>0
    hashes = {}
    for file in destination.iterdir():
        file.chmod(0o600)
        if file.is_file():
            with file.open('rb') as stream: hashes[file.name]=digest(stream)
    (destination/'backup-checksums.json').write_text(json.dumps(hashes,indent=2)+'\n')
    (destination/'backup-checksums.json').chmod(0o600)
    print('Verified archived paths:',len(manifest),flush=True)
    print('Source/config/models, Git bundle and PostgreSQL dump preserved. Academic materials are stored separately.',flush=True)


if __name__=='__main__':
    main()
