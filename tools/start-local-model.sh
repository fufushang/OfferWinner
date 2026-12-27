#!/usr/bin/env bash
set -euo pipefail
runtime_dir="${OFFERWINNER_MODEL_DIR:-$HOME/interview-assistant}"
export OLLAMA_HOST=127.0.0.1:11434
export OLLAMA_NO_CLOUD=1
export OLLAMA_MODELS="$runtime_dir/models"
cd "$runtime_dir"
if ! curl -fsS --max-time 2 "http://$OLLAMA_HOST/api/tags" >/dev/null 2>&1; then
  nohup ./bin/ollama serve >>serve.log 2>&1 </dev/null &
  for _ in {1..25}; do
    sleep 1
    if curl -fsS --max-time 2 "http://$OLLAMA_HOST/api/tags" >/dev/null 2>&1; then break; fi
  done
fi
./bin/ollama list
