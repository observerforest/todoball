#import <AppKit/AppKit.h>
#include <stdint.h>
#include <stdio.h>

#import "presentation.h"

// Property-only fake: no real window, application activation or user data.
@interface TestCaptureWindow : NSObject
@property NSInteger level;
@property NSWindowCollectionBehavior collectionBehavior;
@property BOOL orderedWithoutActivation;
@end
@implementation TestCaptureWindow
- (void)orderFront:(id)sender { self.orderedWithoutActivation = YES; }
@end

#define CHECK(condition) do { if (!(condition)) { fprintf(stderr, "Failed: %s\n", #condition); return 1; } } while (0)
int main(void) {
    @autoreleasepool {
        for (NSNumber *level in @[@(NSNormalWindowLevel), @(NSFloatingWindowLevel)]) {
            TestCaptureWindow *window = [TestCaptureWindow new];
            window.level = level.integerValue;
            NSWindowCollectionBehavior original = NSWindowCollectionBehaviorManaged | NSWindowCollectionBehaviorFullScreenNone;
            window.collectionBehavior = original;
            uintptr_t state = todoball_capture_present((__bridge void *)window);
            CHECK(window.collectionBehavior & NSWindowCollectionBehaviorCanJoinAllSpaces);
            CHECK(window.collectionBehavior & NSWindowCollectionBehaviorFullScreenAuxiliary);
            CHECK(!(window.collectionBehavior & NSWindowCollectionBehaviorFullScreenNone));
            CHECK(window.level >= NSFloatingWindowLevel);
            CHECK(state != 0);
            todoball_capture_restore_presentation(state);
            CHECK(window.collectionBehavior == original);
            CHECK(window.level == level.integerValue);
            todoball_capture_restore_companion((__bridge void *)window);
            CHECK(window.orderedWithoutActivation);
            CHECK(window.collectionBehavior == original);
            CHECK(window.level == level.integerValue);
        }
        puts("Capture presentation: temporary fullscreen access and exact restoration passed");
    }
    return 0;
}
