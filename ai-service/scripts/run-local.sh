#!/usr/bin/env bash
# Private local adapter. Keep model paths and service credentials out of command arguments.
set -euo pipefail

ai_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
project_dir=$(dirname -- "$ai_dir")
venv_dir="$ai_dir/.venv"
python="$venv_dir/bin/python"

if [[ ! -x "$python" ]]; then
    printf '%s\n' 'Create ai-service/.venv and install the AI adapter dependencies first.' >&2
    exit 1
fi

if [[ -f "$project_dir/.env" ]]; then
    set -a
    source "$project_dir/.env"
    set +a
fi
cv_key_file="$project_dir/data/local-cv/service.key"
if [[ -r "$cv_key_file" ]]; then
    CV_SERVICE_KEY="$(<"$cv_key_file")"
    export CV_SERVICE_KEY
fi
export CV_MODEL_DIR="${CV_MODEL_DIR:-$project_dir/models}"

# Prefer the venv's shared NumPy and headless OpenCV over copies that optional providers bundle.
provider_paths=$("$python" -c 'import sysconfig; print(sysconfig.get_path("purelib"))')
for layer in openvino-provider mediapipe-provider mmaction2-1.2.0 mmaction-provider; do
    if [[ -d "$venv_dir/$layer" ]]; then
        provider_paths="$provider_paths:$venv_dir/$layer"
    fi
done
export PYTHONPATH="$provider_paths${PYTHONPATH:+:$PYTHONPATH}"

cd "$ai_dir"
case "${1:-}" in
    --check)
        if [[ $# -ne 1 ]]; then
            printf '%s\n' 'Usage: bash ai-service/scripts/run-local.sh [--check | --port PORT]' >&2
            exit 2
        fi
        exec "$python" -m scripts.check_local_runtime
        ;;
    "")
        port=8000
        ;;
    --port)
        if [[ $# -ne 2 || ! "$2" =~ ^[0-9]{1,5}$ ]] || (( 10#$2 < 1 || 10#$2 > 65535 )); then
            printf '%s\n' 'Choose a loopback port between 1 and 65535.' >&2
            exit 2
        fi
        port=$((10#$2))
        ;;
    *)
        printf '%s\n' 'Usage: bash ai-service/scripts/run-local.sh [--check | --port PORT]' >&2
        exit 2
        ;;
esac
exec "$python" -m uvicorn app.main:app --host 127.0.0.1 --port "$port" --no-access-log --log-level warning
