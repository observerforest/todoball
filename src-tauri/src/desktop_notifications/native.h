#ifndef TODOBALL_DESKTOP_NOTIFICATIONS_H
#define TODOBALL_DESKTOP_NOTIFICATIONS_H

// Results are malloc-owned UTF-8 JSON. Initialization must run on the main
// thread; sending must run on a background thread and never requests access.
char *todoball_desktop_notifications_initialize(const char *identifier);
char *todoball_desktop_notifications_send(const char *identifier, const char *request);
void todoball_desktop_notifications_free(char *value);

#endif
