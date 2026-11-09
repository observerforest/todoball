#import "native.h"
#import "service.h"
#include <stdlib.h>
#include <string.h>

static NSDictionary *FTDesktopNotificationIdentityError(const char *identifier) {
    NSString *expected = identifier ? [NSString stringWithUTF8String:identifier] : nil;
    NSBundle *bundle = NSBundle.mainBundle;
    if (![bundle.bundleURL.pathExtension.lowercaseString isEqual:@"app"]) {
        return @{@"error":@"notification_app_bundle_required"};
    }
    NSString *actual = bundle.infoDictionary[@"CFBundleIdentifier"];
    if (expected.length == 0 || ![actual isEqual:expected] || ![bundle.bundleIdentifier isEqual:expected]) {
        return @{@"error":@"notification_bundle_identity_mismatch"};
    }
    return nil;
}

static char *FTDesktopNotificationJSON(NSDictionary *result) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
    NSString *json = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
    return strdup((json ?: @"{\"error\":\"notification_native_error\"}").UTF8String);
}

char *todoball_desktop_notifications_initialize(const char *identifier) {
    @autoreleasepool {
        @try {
            NSDictionary *identityError = FTDesktopNotificationIdentityError(identifier);
            if (identityError) return FTDesktopNotificationJSON(identityError);
            if (!NSThread.isMainThread) {
                return FTDesktopNotificationJSON(@{@"error":@"notification_initialize_requires_main_thread"});
            }
            id<FTDesktopNotificationCenter> center = (id<FTDesktopNotificationCenter>)UNUserNotificationCenter.currentNotificationCenter;
            return FTDesktopNotificationJSON(FTInitializeDesktopNotificationCenter(center));
        } @catch (NSException *exception) {
            (void)exception;
            return FTDesktopNotificationJSON(@{@"error":@"notification_native_error"});
        }
    }
}

char *todoball_desktop_notifications_send(const char *identifier, const char *request) {
    @autoreleasepool {
        @try {
            NSDictionary *identityError = FTDesktopNotificationIdentityError(identifier);
            if (identityError) return FTDesktopNotificationJSON(identityError);
            if (NSThread.isMainThread) {
                return FTDesktopNotificationJSON(@{@"error":@"notification_send_requires_background_thread"});
            }
            NSString *json = request ? [NSString stringWithUTF8String:request] : nil;
            NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
            id payload = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            if (![payload isKindOfClass:NSDictionary.class]) {
                return FTDesktopNotificationJSON(@{@"error":@"notification_invalid_request"});
            }
            id<FTDesktopNotificationCenter> center = (id<FTDesktopNotificationCenter>)UNUserNotificationCenter.currentNotificationCenter;
            return FTDesktopNotificationJSON(FTSendDesktopNotification(center, payload,
                dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)));
        } @catch (NSException *exception) {
            (void)exception;
            return FTDesktopNotificationJSON(@{@"error":@"notification_native_error"});
        }
    }
}

void todoball_desktop_notifications_free(char *value) { free(value); }
