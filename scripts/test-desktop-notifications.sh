#!/bin/bash
set -euo pipefail
test_directory="$(mktemp -d "${TMPDIR:-/tmp}/todoball-notifications.XXXXXX")"
test_binary="$test_directory/notifications-tests"
trap 'rm -f -- "$test_binary"; rmdir "$test_directory"' EXIT
clang -fobjc-arc -fblocks -mmacosx-version-min=11.0 -Wall -Wextra -Werror \
  -framework Foundation -framework UserNotifications \
  src-tauri/src/desktop_notifications/native_tests.m \
  src-tauri/src/desktop_notifications/native.m \
  src-tauri/src/desktop_notifications/service.m \
  src-tauri/src/desktop_notifications/delegate.m \
  src-tauri/src/notification_settings/completion.m \
  -o "$test_binary"
"$test_binary"
