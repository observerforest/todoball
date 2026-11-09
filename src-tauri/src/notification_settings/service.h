#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

// A narrow protocol also permits tests to exercise request sequencing without
// contacting the real notification service or changing system permissions.
@protocol FTNotificationCenter <NSObject>
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(UNNotificationSettings *))completion;
- (void)requestAuthorizationWithOptions:(UNAuthorizationOptions)options
                     completionHandler:(void (^)(BOOL, NSError *))completion;
@end

NSDictionary *FTReadNotificationSettings(id<FTNotificationCenter> center, dispatch_time_t deadline);
NSDictionary *FTRequestNotificationPermission(id<FTNotificationCenter> center, dispatch_time_t deadline);
