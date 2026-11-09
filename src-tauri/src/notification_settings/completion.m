#import "completion.h"

@implementation FTNotificationCompletion {
    NSLock *_lock;
    dispatch_semaphore_t _semaphore;
    NSDictionary *_result;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _lock = [[NSLock alloc] init];
        _semaphore = dispatch_semaphore_create(0);
    }
    return self;
}

- (void)finish:(NSDictionary *)result {
    [_lock lock];
    _result = [result copy];
    [_lock unlock];
    dispatch_semaphore_signal(_semaphore);
}

- (NSDictionary *)waitUntil:(dispatch_time_t)deadline {
    if (dispatch_semaphore_wait(_semaphore, deadline) != 0) return nil;
    [_lock lock];
    NSDictionary *result = _result;
    [_lock unlock];
    return result;
}
@end
