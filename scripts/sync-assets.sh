#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="/home/primatha/.cargo/bin:$PATH"

if command -v cargo >/dev/null 2>&1; then
  exec cargo run --quiet --manifest-path "$PROJECT_DIR/Cargo.toml" -p lessfile-sync -- --project-dir "$PROJECT_DIR" "$@"
elif command -v lessfile-sync >/dev/null 2>&1; then
  exec lessfile-sync --project-dir "$PROJECT_DIR" "$@"
elif [[ -x "$PROJECT_DIR/target/release/lessfile-sync" ]]; then
  exec "$PROJECT_DIR/target/release/lessfile-sync" --project-dir "$PROJECT_DIR" "$@"
elif [[ -x "$PROJECT_DIR/target/debug/lessfile-sync" ]]; then
  exec "$PROJECT_DIR/target/debug/lessfile-sync" --project-dir "$PROJECT_DIR" "$@"
else
  echo "Error: cargo or prebuilt lessfile-sync binary not found." >&2
  exit 1
fi
