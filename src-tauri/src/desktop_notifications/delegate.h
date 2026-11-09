#import <UserNotifications/UserNotifications.h>

@interface FTDesktopNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
+ (instancetype)sharedDelegate;
@end
