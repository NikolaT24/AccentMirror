#!/usr/bin/env bash
# Run in a fresh directory with generate.py and voice-models.sha256.
set -euo pipefail

revision=97f2183611472245675bc257b5849a85ad0e853e
base="https://huggingface.co/rhasspy/piper-voices/resolve/$revision/en"

download_voice() {
  local locale=$1 speaker=$2 model=$1-$2-medium
  for filename in "$model.onnx.json" "$model.onnx"; do
    curl -fsSL --retry 2 --max-time 240 "$base/$locale/$speaker/medium/$filename" -o "$filename"
  done
}

download_voice en_US ljspeech
download_voice en_GB vctk
sha256sum --check voice-models.sha256
