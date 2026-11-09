#import "completion.h"
#import "native.h"
#import "service.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

// These doubles never instantiate UNUserNotificationCenter. All state belongs
// to this test process; no OS permission, setting, task, or notification changes.
@interface FTTestNotificationSettings : NSObject
@property UNAuthorizationStatus authorizationStatus;
@property UNNotificationSetting alertSetting;
@property UNNotificationSetting soundSetting;
@end
@implementation FTTestNotificationSettings
@end

@interface FTTestNotificationCenter : NSObject <FTNotificationCenter>
@property (strong) FTTestNotificationSettings *settings;
@property NSUInteger reads;
@property NSUInteger requests;
@property UNAuthorizationOptions options;
@property BOOL deferRead;
@property BOOL deferRequest;
@property UNAuthorizationStatus nextAuthorization;
@property (copy) void (^readCallback)(UNNotificationSettings *);
@property (copy) void (^requestCallback)(BOOL, NSError *);
@end

@implementation FTTestNotificationCenter
- (instancetype)init {
    self = [super init];
    if (self) {
        _settings = [[FTTestNotificationSettings alloc] init];
        _settings.authorizationStatus = UNAuthorizationStatusNotDetermined;
        _settings.alertSetting = UNNotificationSettingEnabled;
        _settings.soundSetting = UNNotificationSettingDisabled;
        _nextAuthorization = UNAuthorizationStatusAuthorized;
    }
    return self;
}
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(UNNotificationSettings *))completion {
    self.reads += 1;
    if (self.deferRead) self.readCallback = completion;
    else completion((UNNotificationSettings *)self.settings);
}
- (void)requestAuthorizationWithOptions:(UNAuthorizationOptions)options
                     completionHandler:(void (^)(BOOL, NSError *))completion {
    self.requests += 1;
    self.options = options;
    if (self.deferRequest) self.requestCallback = completion;
    else {
        self.settings.authorizationStatus = self.nextAuthorization;
        // Deliberately not authoritative: the implementation must re-read.
        completion(YES, nil);
    }
}
@end

static dispatch_time_t FTTestDeadline(void) {
    return dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC);
}

int main(void) {
    @autoreleasepool {
        FTTestNotificationCenter *center = [[FTTestNotificationCenter alloc] init];
        NSDictionary *result = FTReadNotificationSettings(center, FTTestDeadline());
        assert([result[@"authorization"] isEqual:@"notDetermined"]);
        assert(center.requests == 0);

        center.settings.authorizationStatus = UNAuthorizationStatusDenied;
        result = FTRequestNotificationPermission(center, FTTestDeadline());
        assert([result[@"authorization"] isEqual:@"denied"]);
        assert(center.requests == 0);

        center = [[FTTestNotificationCenter alloc] init];
        result = FTRequestNotificationPermission(center, FTTestDeadline());
        assert([result[@"authorization"] isEqual:@"authorized"]);
        assert([result[@"alerts"] isEqual:@YES] && [result[@"sound"] isEqual:@NO]);
        assert(center.requests == 1 && center.reads == 2);
        assert(center.options == (UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge));

        center = [[FTTestNotificationCenter alloc] init];
        center.nextAuthorization = UNAuthorizationStatusDenied;
        result = FTRequestNotificationPermission(center, FTTestDeadline());
        assert([result[@"authorization"] isEqual:@"denied"]);

        center.settings.authorizationStatus = UNAuthorizationStatusAuthorized;
        center.settings.alertSetting = UNNotificationSettingDisabled;
        center.settings.soundSetting = UNNotificationSettingNotSupported;
        result = FTReadNotificationSettings(center, FTTestDeadline());
        assert([result[@"authorization"] isEqual:@"authorized"]);
        assert([result[@"alerts"] isEqual:@NO] && result[@"sound"] == NSNull.null);
        center.settings.authorizationStatus = UNAuthorizationStatusProvisional;
        result = FTRequestNotificationPermission(center, FTTestDeadline());
        assert([result[@"authorization"] isEqual:@"unknown"] && center.requests == 1);

        center = [[FTTestNotificationCenter alloc] init];
        center.deferRead = YES;
        result = FTReadNotificationSettings(center, dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_MSEC));
        assert([result[@"error"] isEqual:@"notification_status_timeout"]);
        // An asynchronous result arriving after its waiter returned is safe.
        center.readCallback((UNNotificationSettings *)center.settings);
        center.readCallback = nil;

        // Exercise completion/timeout races on separate threads, including
        // callbacks whose only remaining owner is the dispatched block.
        dispatch_group_t callbacks = dispatch_group_create();
        for (NSUInteger index = 0; index < 100; index++) {
            FTNotificationCompletion *completion = [[FTNotificationCompletion alloc] init];
            dispatch_group_async(callbacks, dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
                [completion finish:@{@"finished":@YES}];
            });
            (void)[completion waitUntil:dispatch_time(DISPATCH_TIME_NOW, 0)];
        }
        assert(dispatch_group_wait(callbacks, FTTestDeadline()) == 0);

        center = [[FTTestNotificationCenter alloc] init];
        center.deferRequest = YES;
        result = FTRequestNotificationPermission(center, dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_MSEC));
        assert([result[@"error"] isEqual:@"notification_permission_timeout"]);
        result = FTRequestNotificationPermission(center, FTTestDeadline());
        assert([result[@"error"] isEqual:@"notification_permission_busy"]);
        assert(center.requests == 1);
        center.requestCallback(NO, nil);
        center.requestCallback = nil;
        center.deferRequest = NO;
        result = FTRequestNotificationPermission(center, FTTestDeadline());
        assert([result[@"authorization"] isEqual:@"authorized"] && center.requests == 2);

        for (int request = 0; request <= 1; request++) {
            char *json = todoball_notification_settings("com.threavity.todoball", request != 0);
            assert(json && strstr(json, "notification_app_bundle_required"));
            todoball_notification_settings_free(json);
        }
        puts("notification settings native tests passed (mock service; no system changes)");
    }
    return 0;
}
