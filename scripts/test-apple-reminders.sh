#!/bin/bash
set -euo pipefail
test_directory="$(mktemp -d "${TMPDIR:-/tmp}/float-todo-native.XXXXXX")"
test_binary="$test_directory/reminders-tests"
trap 'rm -f -- "$test_binary"; rmdir "$test_directory"' EXIT
clang -fobjc-arc -fblocks -mmacosx-version-min=11.0 -Wall -Wextra -Werror \
  -framework Foundation -framework EventKit \
  src-tauri/src/apple_reminders/native_tests.m src-tauri/src/apple_reminders/policy.m \
  -o "$test_binary"
"$test_binary"
