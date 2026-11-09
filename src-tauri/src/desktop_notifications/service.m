#import "delegate.h"
#import "service.h"
#import "../notification_settings/completion.h"

NSDictionary *FTInitializeDesktopNotificationCenter(id<FTDesktopNotificationCenter> center) {
    center.delegate = FTDesktopNotificationDelegate.sharedDelegate;
    return center.delegate == FTDesktopNotificationDelegate.sharedDelegate
        ? @{@"ok":@YES} : @{@"error":@"notification_delegate_unavailable"};
}

NSDictionary *FTSendDesktopNotification(id<FTDesktopNotificationCenter> center,
                                       NSDictionary *request,
                                       dispatch_time_t deadline) {
    NSString *identifier = request[@"id"];
    NSString *title = request[@"title"];
    NSString *body = request[@"body"];
    if (![identifier isKindOfClass:NSString.class] || identifier.length == 0 ||
        ![title isKindOfClass:NSString.class] || ![body isKindOfClass:NSString.class]) {
        return @{@"error":@"notification_invalid_request"};
    }
    if (center.delegate != FTDesktopNotificationDelegate.sharedDelegate) {
        return @{@"error":@"notification_delegate_unavailable"};
    }
    if (dispatch_time(DISPATCH_TIME_NOW, 0) >= deadline) {
        return @{@"error":@"notification_send_timeout"};
    }
    FTNotificationCompletion *permission = [[FTNotificationCompletion alloc] init];
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        [permission finish:settings
            ? @{@"authorized":@(settings.authorizationStatus == UNAuthorizationStatusAuthorized)}
            : @{@"error":@"notification_status_unavailable"}];
    }];
    NSDictionary *status = [permission waitUntil:deadline];
    if (!status) return @{@"error":@"notification_send_timeout"};
    if (status[@"error"]) return status;
    if (![status[@"authorized"] boolValue]) {
        return @{@"error":@"notification_permission_required"};
    }
    // An allowed app may have banners or sounds disabled while Notification
    // Center delivery remains useful. Leave those individual choices to macOS.
    UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
    content.title = title;
    content.body = body;
    content.sound = UNNotificationSound.defaultSound;
    UNNotificationRequest *notification = [UNNotificationRequest requestWithIdentifier:identifier
        content:content trigger:nil];
    if (dispatch_time(DISPATCH_TIME_NOW, 0) >= deadline) {
        return @{@"error":@"notification_send_timeout"};
    }
    FTNotificationCompletion *completion = [[FTNotificationCompletion alloc] init];
    [center addNotificationRequest:notification withCompletionHandler:^(NSError *error) {
        [completion finish:error
            ? @{@"error":@"notification_send_failed", @"nativeCode":@(error.code)}
            : @{@"ok":@YES}];
    }];
    // The completion object is retained by the OS block after a timeout; a late
    // callback never writes into a returned stack frame. It cannot prove display.
    return [completion waitUntil:deadline] ?: @{@"error":@"notification_send_timeout"};
}
