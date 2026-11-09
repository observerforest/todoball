#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

// Tests supply a fake center. No authorization API is present in this contract.
@protocol FTDesktopNotificationCenter <NSObject>
@property (weak) id<UNUserNotificationCenterDelegate> delegate;
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(UNNotificationSettings *))completion;
- (void)addNotificationRequest:(UNNotificationRequest *)request
        withCompletionHandler:(void (^)(NSError *))completion;
@end

NSDictionary *FTInitializeDesktopNotificationCenter(id<FTDesktopNotificationCenter> center);
NSDictionary *FTSendDesktopNotification(id<FTDesktopNotificationCenter> center,
                                       NSDictionary *request,
                                       dispatch_time_t deadline);
