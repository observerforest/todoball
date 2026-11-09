#ifndef TODOBALL_CAPTURE_NATIVE_H
#define TODOBALL_CAPTURE_NATIVE_H
#include <stdbool.h>
#include <stdint.h>

// All calls run on the main thread. The opaque target is a retained
// NSRunningApplication, consumed by finish even when restore is false.
uintptr_t todoball_capture_target(void);
bool todoball_capture_owns_focus(void);
bool todoball_capture_finish(uintptr_t target, bool restore);
#endif
