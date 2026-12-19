#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIBS_DIR="$ROOT_DIR/android/app/libs"
AAR_PATH="$LIBS_DIR/sherpa-onnx.aar"
MODEL_DIR="$ROOT_DIR/android/app/src/bundled/assets/asr-zh"

MODEL_ARCHIVE_NAME="sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20"
MODEL_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODEL_ARCHIVE_NAME}.tar.bz2"

mkdir -p "$LIBS_DIR" "$MODEL_DIR"

# 1. Fetch official Sherpa-ONNX Android AAR
if [ ! -f "$AAR_PATH" ] || ! unzip -tq "$AAR_PATH" >/dev/null 2>&1; then
  echo "[fetch-offline-asr] Resolving latest official sherpa-onnx Android AAR..."
  AUTH_HEADER=()
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    AUTH_HEADER=(-H "Authorization: Bearer ${GITHUB_TOKEN}")
  fi

  AAR_URL="$(curl -fsSL "${AUTH_HEADER[@]}" \
    -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/k2-fsa/sherpa-onnx/releases?per_page=15" \
    | node -e '
      const fs = require("fs");
      const releases = JSON.parse(fs.readFileSync(0, "utf8"));
      for (const rel of releases) {
        if (!Array.isArray(rel.assets)) continue;
        const asset = rel.assets.find((a) => /^sherpa-onnx-[0-9]+\.[0-9]+\.[0-9]+\.aar$/.test(a.name));
        if (asset && asset.browser_download_url) {
          process.stdout.write(asset.browser_download_url);
          process.exit(0);
        }
      }
      process.exit(1);
    ')"

  echo "[fetch-offline-asr] Downloading AAR from: $AAR_URL"
  curl -fL --retry 3 --retry-delay 2 -o "$AAR_PATH" "$AAR_URL"
  unzip -tq "$AAR_PATH" >/dev/null
  ls -lh "$AAR_PATH"
else
  echo "[fetch-offline-asr] Reusing existing valid $AAR_PATH"
fi

# 2. Fetch quantized Chinese-English Streaming Zipformer model (int8)
if [ ! -f "$MODEL_DIR/encoder.int8.onnx" ] || [ ! -f "$MODEL_DIR/decoder.onnx" ] || [ ! -f "$MODEL_DIR/joiner.int8.onnx" ] || [ ! -f "$MODEL_DIR/tokens.txt" ]; then
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT

  echo "[fetch-offline-asr] Downloading quantized Chinese streaming ASR model..."
  curl -fL --retry 3 --retry-delay 2 -o "$TMP_DIR/model.tar.bz2" "$MODEL_URL"
  tar -xjf "$TMP_DIR/model.tar.bz2" -C "$TMP_DIR"

  SRC="$TMP_DIR/$MODEL_ARCHIVE_NAME"
  cp "$SRC/encoder-epoch-99-avg-1.int8.onnx" "$MODEL_DIR/encoder.int8.onnx"
  cp "$SRC/decoder-epoch-99-avg-1.onnx" "$MODEL_DIR/decoder.onnx"
  cp "$SRC/joiner-epoch-99-avg-1.int8.onnx" "$MODEL_DIR/joiner.int8.onnx"
  cp "$SRC/tokens.txt" "$MODEL_DIR/tokens.txt"

  echo "[fetch-offline-asr] Bundled offline Chinese ASR model files:"
  ls -lh "$MODEL_DIR"
else
  echo "[fetch-offline-asr] Reusing existing bundled model in $MODEL_DIR"
fi
