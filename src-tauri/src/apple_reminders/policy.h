#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Exact, percent-encoded app-owned URL. A title, calendar name, or partial
/// notes match is never sufficient proof that a reminder belongs to this app.
NSString *FTItemURL(NSString *identifier);
BOOL FTItemActive(NSDictionary *item);
BOOL FTItemCanCreate(NSDictionary *item, NSTimeInterval nowMilliseconds);
BOOL FTItemHasFutureAlarm(NSDictionary *item, NSTimeInterval nowMilliseconds);
BOOL FTShouldApply(NSDictionary *item, NSString * _Nullable previousSignature, NSString *signature);

NS_ASSUME_NONNULL_END
