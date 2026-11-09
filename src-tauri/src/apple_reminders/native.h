#ifndef TODOBALL_APPLE_REMINDERS_H
#define TODOBALL_APPLE_REMINDERS_H

// Called only from the Rust command's serialized background worker. The result
// is a malloc-owned UTF-8 JSON object; free with todoball_reminders_free.
char *todoball_reminders_call(const char *request_json);
void todoball_reminders_free(char *value);

#endif
