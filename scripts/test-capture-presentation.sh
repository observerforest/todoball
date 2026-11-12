#!/bin/bash
set -euo pipefail
test_directory="$(mktemp -d "${TMPDIR:-/tmp}/todoball-capture.XXXXXX")"
test_binary="$test_directory/capture-tests"
trap 'rm -f -- "$test_binary"; rmdir "$test_directory"' EXIT
clang -fobjc-arc -mmacosx-version-min=11.0 -Wall -Wextra -Werror -framework AppKit \
  src-tauri/src/capture/presentation_tests.m src-tauri/src/capture/presentation.m -o "$test_binary"
"$test_binary"
