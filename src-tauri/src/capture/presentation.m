#import <AppKit/AppKit.h>
#import "presentation.h"

@interface TodoBallCapturePresentation : NSObject
@property (weak) NSWindow *window;
@property NSInteger level;
@property NSWindowCollectionBehavior behavior;
@end
@implementation TodoBallCapturePresentation
@end

uintptr_t todoball_capture_present(void *handle) {
    if (!handle || ![NSThread isMainThread]) return 0;
    NSWindow *window = (__bridge NSWindow *)handle;
    TodoBallCapturePresentation *state = [TodoBallCapturePresentation new];
    state.window = window;
    state.level = window.level;
    state.behavior = window.collectionBehavior;
    NSWindowCollectionBehavior behavior = state.behavior;
    behavior &= ~(NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenPrimary | NSWindowCollectionBehaviorFullScreenNone);
    behavior |= NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
    if (@available(macOS 13.0, *)) {
        behavior &= ~(NSWindowCollectionBehaviorPrimary | NSWindowCollectionBehaviorAuxiliary);
        behavior |= NSWindowCollectionBehaviorCanJoinAllApplications;
    }
    window.collectionBehavior = behavior;
    window.level = MAX(state.level, NSFloatingWindowLevel);
    return (uintptr_t)CFBridgingRetain(state);
}

void todoball_capture_restore_presentation(uintptr_t handle) {
    if (!handle || ![NSThread isMainThread]) return;
    TodoBallCapturePresentation *state = CFBridgingRelease((void *)handle);
    state.window.collectionBehavior = state.behavior;
    state.window.level = state.level;
}

void todoball_capture_restore_companion(void *handle) {
    if (!handle || ![NSThread isMainThread]) return;
    NSWindow *window = (__bridge NSWindow *)handle;
    [window orderFront:nil]; // Keep the original level and Space; never make key or activate.
}
