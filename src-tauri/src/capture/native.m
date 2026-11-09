#import <AppKit/AppKit.h>
#import "native.h"

uintptr_t todoball_capture_target(void) {
    if (![NSThread isMainThread]) return 0;
    NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
    if (!front || front.terminated || front.processIdentifier == NSProcessInfo.processInfo.processIdentifier) return 0;
    return (uintptr_t)CFBridgingRetain(front);
}

bool todoball_capture_owns_focus(void) {
    if (![NSThread isMainThread]) return false;
    NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
    return front && front.processIdentifier == NSProcessInfo.processInfo.processIdentifier;
}

bool todoball_capture_finish(uintptr_t handle, bool restore) {
    if (!handle || ![NSThread isMainThread]) return false;
    NSRunningApplication *target = CFBridgingRelease((void *)handle);
    // Do not activate an exited application, or undo the user's own app switch.
    if (!restore || target.terminated || !todoball_capture_owns_focus()) return false;
    if (@available(macOS 14.0, *)) {
        [NSApp yieldActivationToApplication:target];
        return [target activateFromApplication:NSRunningApplication.currentApplication options:0];
    }
    return [target activateWithOptions:0];
}
