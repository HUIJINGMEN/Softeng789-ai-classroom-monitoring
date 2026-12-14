#!/usr/bin/env bash
# Dedicated loopback Ollama for visual descriptions. Leave the text Ollama alone.
set -euo pipefail

ai_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
project_dir=$(dirname -- "$ai_dir")
if [[ -f "$project_dir/.env" ]]; then
    set -a
    source "$project_dir/.env"
    set +a
fi

port=${2:-${CV_OLLAMA_PORT:-11435}}
if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || (( 10#$port < 1 || 10#$port > 65535 || 10#$port == 11434 )); then
    printf '%s\n' 'Choose a separate loopback port for visual Ollama (not the text port 11434).' >&2
    exit 2
fi
port=$((10#$port))
export CV_OLLAMA_PORT="$port"

case "${1:-serve}" in
    serve)
        export OLLAMA_HOST="127.0.0.1:$port"
        export OLLAMA_MODELS="$project_dir/models/ollama-visual"
        export OLLAMA_NO_CLOUD=1 OLLAMA_NOPRUNE=1 OLLAMA_NUM_PARALLEL=1
        exec ollama serve
        ;;
    --check)
        cd "$ai_dir"
        exec "$ai_dir/.venv/bin/python" -m scripts.check_local_scene "${@:3}"
        ;;
    *)
        printf '%s\n' 'Usage: bash ai-service/scripts/run-local-scene.sh [serve [port] | --check [port] [--wait SECONDS]]' >&2
        exit 2
        ;;
esac
