#import "completion.h"
#import "service.h"

static NSString *FTAuthorizationName(UNAuthorizationStatus status) {
    switch (status) {
        case UNAuthorizationStatusNotDetermined: return @"notDetermined";
        case UNAuthorizationStatusAuthorized: return @"authorized";
        case UNAuthorizationStatusDenied: return @"denied";
        // Provisional authorization does not grant normal alert delivery.
        default: return @"unknown";
    }
}

static id FTNotificationEnabled(UNNotificationSetting setting) {
    if (setting == UNNotificationSettingEnabled) return @YES;
    if (setting == UNNotificationSettingDisabled) return @NO;
    return NSNull.null;
}

NSDictionary *FTReadNotificationSettings(id<FTNotificationCenter> center, dispatch_time_t deadline) {
    FTNotificationCompletion *completion = [[FTNotificationCompletion alloc] init];
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        if (!settings) {
            [completion finish:@{@"error":@"notification_native_error"}];
            return;
        }
        [completion finish:@{
            @"authorization":FTAuthorizationName(settings.authorizationStatus),
            @"alerts":FTNotificationEnabled(settings.alertSetting),
            @"sound":FTNotificationEnabled(settings.soundSetting),
            @"canOpenSettings":@YES, @"platform":@"macos"
        }];
    }];
    return [completion waitUntil:MIN(deadline, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC))]
        ?: @{@"error":@"notification_status_timeout"};
}

// The pending flag remains set even if a waiter times out. A second click must
// not start another request while the first OS prompt is still outstanding.
static BOOL FTRequestPending = NO;

NSDictionary *FTRequestNotificationPermission(id<FTNotificationCenter> center, dispatch_time_t deadline) {
    NSDictionary *initial = FTReadNotificationSettings(center, deadline);
    if (![initial[@"authorization"] isEqual:@"notDetermined"]) return initial;
    if (dispatch_time(DISPATCH_TIME_NOW, 0) >= deadline) {
        return @{@"error":@"notification_permission_timeout"};
    }
    @synchronized(FTNotificationCompletion.class) {
        if (FTRequestPending) return @{@"error":@"notification_permission_busy"};
        FTRequestPending = YES;
    }
    FTNotificationCompletion *completion = [[FTNotificationCompletion alloc] init];
    @try {
        [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
                             completionHandler:^(BOOL granted, NSError *error) {
            (void)granted;
            @synchronized(FTNotificationCompletion.class) { FTRequestPending = NO; }
            [completion finish:error ? @{@"error":@"notification_permission_failed"} : @{}];
        }];
    } @catch (NSException *exception) {
        (void)exception;
        @synchronized(FTNotificationCompletion.class) { FTRequestPending = NO; }
        return @{@"error":@"notification_native_error"};
    }
    NSDictionary *result = [completion waitUntil:deadline];
    if (!result) return @{@"error":@"notification_permission_timeout"};
    if (result[@"error"]) return result;
    // The callback's boolean is not a settings snapshot: read the real flags
    // again after the OS has recorded the user's decision.
    return FTReadNotificationSettings(center, deadline);
}
