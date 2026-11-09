#import <Foundation/Foundation.h>

// Captured strongly by each completion block, so a callback after a timeout
// never writes into a returned stack frame or freed Rust/Objective-C memory.
@interface FTNotificationCompletion : NSObject
- (void)finish:(NSDictionary *)result;
- (NSDictionary *)waitUntil:(dispatch_time_t)deadline;
@end
