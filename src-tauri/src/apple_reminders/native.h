#ifndef FLOAT_TODO_APPLE_REMINDERS_H
#define FLOAT_TODO_APPLE_REMINDERS_H

// Called only from the Rust command's serialized background worker. The result
// is a malloc-owned UTF-8 JSON object; free with float_todo_reminders_free.
char *float_todo_reminders_call(const char *request_json);
void float_todo_reminders_free(char *value);

#endif
