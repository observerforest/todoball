#ifndef TODOBALL_CAPTURE_PRESENTATION_H
#define TODOBALL_CAPTURE_PRESENTATION_H
#include <stdint.h>
// Main-thread only. A session owns and consumes one opaque presentation snapshot.
uintptr_t todoball_capture_present(void *window);
void todoball_capture_restore_presentation(uintptr_t state);
#endif

void todoball_capture_restore_companion(void *window);
