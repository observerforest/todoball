#import "delegate.h"

@implementation FTDesktopNotificationDelegate
+ (instancetype)sharedDelegate {
    // UNUserNotificationCenter.delegate is weak; keep one strong owner for the
    // lifetime of the application, independent of the setup stack frame.
    static FTDesktopNotificationDelegate *delegate;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ delegate = [[self alloc] init]; });
    return delegate;
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
      willPresentNotification:(UNNotification *)notification
        withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completionHandler {
    (void)center;
    (void)notification;
    // This opts into ordinary foreground presentation. It does not request
    // critical/time-sensitive delivery or override Focus, alerts, or sound settings.
    completionHandler(UNNotificationPresentationOptionBanner |
                      UNNotificationPresentationOptionList |
                      UNNotificationPresentationOptionSound);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
        withCompletionHandler:(void (^)(void))completionHandler {
    (void)center;
    (void)response;
    completionHandler();
}
@end
