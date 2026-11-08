#import "policy.h"

NSString *FTItemURL(NSString *identifier) {
    NSCharacterSet *safe = [NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    return [@"floattodo://task/" stringByAppendingString:[identifier stringByAddingPercentEncodingWithAllowedCharacters:safe]];
}

BOOL FTItemActive(NSDictionary *item) {
    return ![item[@"deleted"] boolValue] &&
        ([item[@"status"] isEqual:@"todo"] || [item[@"status"] isEqual:@"pending"]) &&
        [item[@"remindAt"] isKindOfClass:NSNumber.class];
}

BOOL FTItemHasFutureAlarm(NSDictionary *item, NSTimeInterval nowMilliseconds) {
    return FTItemActive(item) && [item[@"remindAt"] doubleValue] > nowMilliseconds;
}

BOOL FTItemCanCreate(NSDictionary *item, NSTimeInterval nowMilliseconds) {
    // A phone capture already owns an Apple reminder. Its inbox record can
    // arrive before EventKit's iCloud sync: wait instead of creating a twin.
    return ![item[@"appleReminder"] boolValue] && FTItemHasFutureAlarm(item, nowMilliseconds);
}

BOOL FTShouldApply(NSDictionary *item, NSString *previousSignature, NSString *signature) {
    (void)item;
    return previousSignature == nil || ![previousSignature isEqualToString:signature];
}
