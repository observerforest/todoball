#import "native.h"
#import "service.h"
#include <stdlib.h>
#include <string.h>

static NSDictionary *FTNotificationCall(const char *identifier, bool request) {
    NSString *expected = identifier ? [NSString stringWithUTF8String:identifier] : nil;
    NSBundle *bundle = NSBundle.mainBundle;
    // notify-rust can swizzle bundleIdentifier. Verify the actual bundle's
    // Info.plist as well as its effective identity before using the shared center.
    if (![bundle.bundleURL.pathExtension.lowercaseString isEqual:@"app"]) {
        return @{@"error":@"notification_app_bundle_required"};
    }
    NSString *actual = bundle.infoDictionary[@"CFBundleIdentifier"];
    if (expected.length == 0 || ![actual isEqual:expected] || ![bundle.bundleIdentifier isEqual:expected]) {
        return @{@"error":@"notification_bundle_identity_mismatch"};
    }
    id<FTNotificationCenter> center = (id<FTNotificationCenter>)UNUserNotificationCenter.currentNotificationCenter;
    dispatch_time_t deadline = dispatch_time(DISPATCH_TIME_NOW, (request ? 60 : 5) * NSEC_PER_SEC);
    return request ? FTRequestNotificationPermission(center, deadline) : FTReadNotificationSettings(center, deadline);
}

char *todoball_notification_settings(const char *identifier, bool request) {
    @autoreleasepool {
        NSDictionary *result;
        @try {
            result = FTNotificationCall(identifier, request);
        } @catch (NSException *exception) {
            (void)exception;
            result = @{@"error":@"notification_native_error"};
        }
        NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
        NSString *json = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
        return strdup((json ?: @"{\"error\":\"notification_native_error\"}").UTF8String);
    }
}

void todoball_notification_settings_free(char *value) { free(value); }
