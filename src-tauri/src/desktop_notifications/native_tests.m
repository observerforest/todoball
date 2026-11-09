#import "delegate.h"
#import "native.h"
#import "service.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

// This fake never instantiates UNUserNotificationCenter. Creating request and
// content value objects does not schedule or send notifications.
@interface FTTestDesktopNotificationSettings : NSObject
@property UNAuthorizationStatus authorizationStatus;
@property UNNotificationSetting alertSetting;
@end
@implementation FTTestDesktopNotificationSettings
@end

@interface FTTestDesktopNotificationCenter : NSObject <FTDesktopNotificationCenter>
@property (weak) id<UNUserNotificationCenterDelegate> delegate;
@property (strong) FTTestDesktopNotificationSettings *settings;
@property (strong) UNNotificationRequest *request;
@property (strong) NSError *error;
@property NSUInteger calls;
@property BOOL deferCompletion;
@property BOOL deferStatus;
@property (copy) void (^completion)(NSError *);
@property (copy) void (^statusCompletion)(UNNotificationSettings *);
@end

@implementation FTTestDesktopNotificationCenter
- (instancetype)init {
    self = [super init];
    if (self) {
        _settings = [[FTTestDesktopNotificationSettings alloc] init];
        _settings.authorizationStatus = UNAuthorizationStatusAuthorized;
        // Disabled banners must not prevent delivery into Notification Center.
        _settings.alertSetting = UNNotificationSettingDisabled;
    }
    return self;
}
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(UNNotificationSettings *))completion {
    if (self.deferStatus) self.statusCompletion = completion;
    else completion((UNNotificationSettings *)self.settings);
}
- (void)addNotificationRequest:(UNNotificationRequest *)request
        withCompletionHandler:(void (^)(NSError *))completion {
    self.calls += 1;
    self.request = request;
    if (self.deferCompletion) self.completion = completion;
    else completion(self.error);
}
@end

static dispatch_time_t FTTestDeadline(void) {
    return dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC);
}

int main(void) {
    @autoreleasepool {
        FTTestDesktopNotificationCenter *center = [[FTTestDesktopNotificationCenter alloc] init];
        NSDictionary *payload = @{@"id":@"synthetic-task:123", @"title":@"Synthetic title", @"body":@"Synthetic body"};
        NSDictionary *result = FTSendDesktopNotification(center, payload, FTTestDeadline());
        assert([result[@"error"] isEqual:@"notification_delegate_unavailable"] && center.calls == 0);

        @autoreleasepool {
            result = FTInitializeDesktopNotificationCenter(center);
            assert([result[@"ok"] isEqual:@YES]);
        }
        assert(center.delegate == FTDesktopNotificationDelegate.sharedDelegate);
        __block NSUInteger presented = 0;
        [center.delegate userNotificationCenter:(UNUserNotificationCenter *)center
            willPresentNotification:(UNNotification *)NSNull.null
            withCompletionHandler:^(UNNotificationPresentationOptions options) {
                presented += 1;
                assert(options == (UNNotificationPresentationOptionBanner |
                                   UNNotificationPresentationOptionList |
                                   UNNotificationPresentationOptionSound));
            }];
        assert(presented == 1);
        __block NSUInteger responses = 0;
        [center.delegate userNotificationCenter:(UNUserNotificationCenter *)center
            didReceiveNotificationResponse:(UNNotificationResponse *)NSNull.null
            withCompletionHandler:^{ responses += 1; }];
        assert(responses == 1);

        for (NSNumber *authorization in @[@(UNAuthorizationStatusNotDetermined), @(UNAuthorizationStatusDenied), @(UNAuthorizationStatusProvisional)]) {
            center.settings.authorizationStatus = authorization.integerValue;
            result = FTSendDesktopNotification(center, payload, FTTestDeadline());
            assert([result[@"error"] isEqual:@"notification_permission_required"] && center.calls == 0);
        }
        center.settings.authorizationStatus = UNAuthorizationStatusAuthorized;
        center.deferStatus = YES;
        result = FTSendDesktopNotification(center, payload, dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_MSEC));
        assert([result[@"error"] isEqual:@"notification_send_timeout"] && center.calls == 0);
        center.statusCompletion((UNNotificationSettings *)center.settings);
        center.statusCompletion = nil;
        center.deferStatus = NO;

        result = FTSendDesktopNotification(center, payload, FTTestDeadline());
        assert([result[@"ok"] isEqual:@YES] && center.calls == 1);
        assert([center.request.identifier isEqual:payload[@"id"]]);
        assert([center.request.content.title isEqual:payload[@"title"]]);
        assert([center.request.content.body isEqual:payload[@"body"]]);
        assert(center.request.trigger == nil && center.request.content.sound != nil);
        if (@available(macOS 12.0, *)) {
            assert(center.request.content.interruptionLevel != UNNotificationInterruptionLevelCritical);
            assert(center.request.content.interruptionLevel != UNNotificationInterruptionLevelTimeSensitive);
        }

        center.error = [NSError errorWithDomain:UNErrorDomain code:7 userInfo:nil];
        result = FTSendDesktopNotification(center, payload, FTTestDeadline());
        assert([result[@"error"] isEqual:@"notification_send_failed"]);
        assert([result[@"nativeCode"] isEqual:@7] && result[@"ok"] == nil);

        NSUInteger priorCalls = center.calls;
        result = FTSendDesktopNotification(center, @{@"id":@"", @"title":@"", @"body":@""}, FTTestDeadline());
        assert([result[@"error"] isEqual:@"notification_invalid_request"] && center.calls == priorCalls);
        result = FTSendDesktopNotification(center, payload, dispatch_time(DISPATCH_TIME_NOW, 0));
        assert([result[@"error"] isEqual:@"notification_send_timeout"] && center.calls == priorCalls);

        center.error = nil;
        center.deferCompletion = YES;
        result = FTSendDesktopNotification(center, payload, dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_MSEC));
        assert([result[@"error"] isEqual:@"notification_send_timeout"]);
        // The waiter has returned; the OS-owned completion can still arrive.
        center.completion(nil);
        center.completion = nil;
        assert(center.calls == priorCalls + 1);

        // No bundle => no singleton access, permission request, or OS send.
        char *json = todoball_desktop_notifications_initialize("com.threavity.todoball");
        assert(json && strstr(json, "notification_app_bundle_required"));
        todoball_desktop_notifications_free(json);
        json = todoball_desktop_notifications_send("com.threavity.todoball", "{}");
        assert(json && strstr(json, "notification_app_bundle_required"));
        todoball_desktop_notifications_free(json);
        puts("desktop notification native tests passed (mock center; no real notifications)");
    }
    return 0;
}
