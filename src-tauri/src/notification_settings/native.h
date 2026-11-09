#ifndef TODOBALL_NOTIFICATION_SETTINGS_H
#define TODOBALL_NOTIFICATION_SETTINGS_H

#include <stdbool.h>

// Background-worker calls only. Returns malloc-owned JSON; the matching free
// function releases it. Neither a missing bundle nor a mismatched identity may
// reach UNUserNotificationCenter (which can throw outside an app bundle).
char *todoball_notification_settings(const char *identifier, bool request);
void todoball_notification_settings_free(char *value);

#endif
