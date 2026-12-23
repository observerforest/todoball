// The real reconciliation function runs against in-memory doubles here. No
// EventKit store is constructed, permissions are not requested, and no user's
// calendars or reminders are read or changed.
#import <Foundation/Foundation.h>
#import <EventKit/EventKit.h>
#include <assert.h>

@interface FTFakeSource : NSObject
@property(strong) NSString *sourceIdentifier;
@property EKSourceType sourceType;
@property BOOL isDelegate;
@end
@implementation FTFakeSource
@end

@interface FTFakeCalendar : NSObject
@property(strong) NSString *calendarIdentifier;
@property BOOL allowsContentModifications;
@property EKEntityMask allowedEntityTypes;
@property(strong) FTFakeSource *source;
@end
@implementation FTFakeCalendar
@end

@interface FTFakeReminder : NSObject
@property(strong) NSString *calendarItemIdentifier;
@property(strong) NSString *title;
@property(strong) NSURL *URL;
@property(strong) NSString *notes;
@property(getter=isCompleted) BOOL completed;
@property(strong) NSDateComponents *startDateComponents;
@property(strong) NSDateComponents *dueDateComponents;
@property(strong) NSArray *alarms;
@property(strong) FTFakeCalendar *calendar;
@end
@implementation FTFakeReminder
@end

@interface FTFakeStore : NSObject
@property(strong) FTFakeCalendar *calendar;
@property(strong) NSMutableArray<FTFakeReminder *> *reminders;
@property(strong) FTFakeReminder *moved;
@property NSUInteger lookups;
@property NSUInteger saves;
@property NSUInteger removals;
@property BOOL failSave;
@property BOOL uncertainSave;
@property BOOL loseIdentifier;
@property BOOL replaceIdentifier;
@end
@implementation FTFakeStore
- (id)calendarItemWithIdentifier:(NSString *)identifier {
    self.lookups++;
    return [self.moved.calendarItemIdentifier isEqual:identifier] ? self.moved : nil;
}
- (id)calendarWithIdentifier:(NSString *)identifier { return [identifier isEqual:@"test-list"] ? self.calendar : nil; }
- (NSPredicate *)predicateForRemindersInCalendars:(NSArray *)calendars { (void)calendars; return [NSPredicate predicateWithValue:YES]; }
- (id)fetchRemindersMatchingPredicate:(NSPredicate *)predicate completion:(void (^)(NSArray *))completion {
    (void)predicate; completion([self.reminders copy]); return @"synthetic-fetch";
}
- (BOOL)saveReminder:(FTFakeReminder *)reminder commit:(BOOL)commit error:(NSError **)error {
    assert(commit); if (self.failSave) return NO;
    if (self.uncertainSave) *error = [NSError errorWithDomain:@"test" code:1 userInfo:nil];
    if (!reminder.calendarItemIdentifier) reminder.calendarItemIdentifier = @"synthetic-item";
    if (self.loseIdentifier) reminder.calendarItemIdentifier = nil;
    if (self.replaceIdentifier) reminder.calendarItemIdentifier = @"different-item";
    self.saves++; if (![self.reminders containsObject:reminder]) [self.reminders addObject:reminder]; return YES;
}
- (BOOL)removeReminder:(FTFakeReminder *)reminder commit:(BOOL)commit error:(NSError **)error {
    assert(commit); if (self.failSave) return NO;
    if (self.uncertainSave) *error = [NSError errorWithDomain:@"test" code:1 userInfo:nil];
    self.removals++; [self.reminders removeObject:reminder]; return YES;
}
@end

static NSTimeInterval (^FTSyntheticClock)(void) = nil;
#define FT_NOW_MS() (FTSyntheticClock ? FTSyntheticClock() : NSDate.date.timeIntervalSince1970 * 1000.0)
#define FT_IS_REMINDER(value) [(value) isKindOfClass:FTFakeReminder.class]
#define FT_NEW_REMINDER(store) ((EKReminder *)[[FTFakeReminder alloc] init])
#include "native.m"

static FTFakeStore *FTTestStore(void) {
    FTFakeStore *store = [[FTFakeStore alloc] init];
    store.reminders = [NSMutableArray array]; store.calendar = [[FTFakeCalendar alloc] init];
    store.calendar.calendarIdentifier = @"test-list";
    store.calendar.allowsContentModifications = YES; store.calendar.allowedEntityTypes = EKEntityMaskReminder;
    store.calendar.source = [[FTFakeSource alloc] init]; store.calendar.source.sourceType = EKSourceTypeCalDAV;
    store.calendar.source.sourceIdentifier = @"test-account";
    return store;
}

static NSDictionary *FTTestItem(NSString *identifier, NSNumber *at) {
    return @{@"id":identifier,@"text":@"Synthetic reminder",@"remindAt":at ?: NSNull.null,
        @"status":@"todo",@"deleted":@NO,@"appleReminder":@NO};
}

static NSString *FTSignature(NSDictionary *item) {
    return [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:item options:NSJSONWritingSortedKeys error:nil] encoding:NSUTF8StringEncoding];
}

static NSDictionary *FTRun(FTFakeStore *store, NSDictionary *item, NSString *previous, BOOL managed) {
    return FTSync((EKEventStore *)store, @{@"calendarId":@"test-list",@"entries":@[@{
        @"item":item,@"signature":FTSignature(item),@"previousSignature":previous ?: NSNull.null,@"previouslyManaged":@(managed)}]});
}

#include "native_reconciliation_tests.h"

int main(void) {
    @autoreleasepool {
        FTTestSameOccurrence();
        FTTestIdentityReplacement();
        FTTestDelayedPairing();
        FTTestReadOnly();
        FTTestMoved();
        FTTestDeadline();
        FTTestPending();
        NSNumber *future = @((NSDate.date.timeIntervalSince1970 + 3600) * 1000);
        NSNumber *later = @(future.doubleValue + 3600000);
        NSDictionary *item = FTTestItem(@"synthetic-id", future);
        FTFakeStore *store = FTTestStore();
        NSDictionary *first = FTRun(store, item, nil, NO);
        assert(store.reminders.count == 1 && store.saves == 1);
        assert([first[@"managedReminders"] count] == 1);
        assert([store.reminders[0].URL.absoluteString isEqual:@"todoball://task/synthetic-id"]);

        FTRun(store, item, FTSignature(item), YES);
        assert(store.saves == 1); // A periodic pass neither rearms nor duplicates.
        FTRun(store, item, nil, NO);
        assert(store.reminders.count == 1); // A lost cache still locates the stable URL.

        NSMutableDictionary *changed = [item mutableCopy]; changed[@"remindAt"] = later;
        FTRun(store, changed, FTSignature(item), YES);
        assert(store.reminders.count == 1 && FTHasMatchingAlarm((EKReminder *)store.reminders[0], later));
        NSMutableDictionary *cleared = [changed mutableCopy]; cleared[@"remindAt"] = NSNull.null;
        NSDictionary *clearResult = FTRun(store, cleared, FTSignature(changed), YES);
        assert(store.reminders[0].alarms.count == 0 && store.reminders[0].dueDateComponents == nil);
        assert([clearResult[@"managedReminders"] count] == 0);

        NSMutableDictionary *done = [changed mutableCopy]; done[@"status"] = @"done";
        FTRun(store, done, FTSignature(cleared), NO);
        assert(store.reminders[0].completed && store.reminders[0].alarms.count == 0);
        FTRun(store, changed, FTSignature(done), NO);
        assert(!store.reminders[0].completed && store.reminders[0].alarms.count == 1);

        store.reminders[0].completed = YES; NSUInteger before = store.saves;
        FTRun(store, changed, FTSignature(changed), YES);
        assert(store.reminders[0].completed && store.saves == before); // Phone completion untouched.

        FTFakeReminder *unrelated = [[FTFakeReminder alloc] init]; unrelated.title = @"Synthetic reminder";
        [store.reminders addObject:unrelated];
        NSMutableDictionary *deleted = [changed mutableCopy]; deleted[@"deleted"] = @YES;
        FTRun(store, deleted, FTSignature(changed), YES);
        assert(store.reminders.count == 1 && store.reminders[0] == unrelated && store.removals == 1);

        NSMutableDictionary *phone = [item mutableCopy]; phone[@"appleReminder"] = @YES;
        NSDictionary *waiting = FTRun(store, phone, nil, NO);
        assert([waiting[@"pendingIds"] count] == 1 && store.reminders.count == 1);
        phone[@"status"] = @"done";
        waiting = FTRun(store, phone, nil, NO);
        assert([waiting[@"pendingIds"] count] == 0 && !waiting[@"error"]); // A completed task cannot start another check.
        FTFakeReminder *delivered = [[FTFakeReminder alloc] init]; delivered.notes = @"todoball://task/synthetic-id";
        delivered.calendar = store.calendar; delivered.calendarItemIdentifier = @"phone-item";
        [store.reminders addObject:delivered];
        FTRun(store, phone, nil, NO);
        assert(delivered.completed && delivered.alarms.count == 0 && delivered.URL != nil);

        FTFakeReminder *duplicate = [[FTFakeReminder alloc] init]; duplicate.URL = delivered.URL;
        [store.reminders addObject:duplicate]; before = store.saves;
        NSDictionary *conflict = FTRun(store, phone, nil, NO);
        assert([conflict[@"errors"] count] == 1 && store.saves == before);

        FTFakeStore *failing = FTTestStore(); failing.failSave = YES;
        NSDictionary *failed = FTRun(failing, item, nil, NO);
        assert([failed[@"applied"] count] == 0 && [failed[@"managedReminders"] count] == 0);
        assert([failed[@"errors"] count] == 1);

        // The phone and EventKit can reach the Mac before the success receipt.
        FTFakeStore *earlyStore = FTTestStore();
        NSString *phoneID = @"11111111-1111-4111-8111-111111111111";
        FTFakeReminder *early = [[FTFakeReminder alloc] init];
        early.calendar = earlyStore.calendar; early.calendarItemIdentifier = @"early-item";
        early.URL = [NSURL URLWithString:FTItemURL(phoneID)];
        early.alarms = @[[EKAlarm alarmWithAbsoluteDate:[NSDate dateWithTimeIntervalSinceNow:3600]]];
        [earlyStore.reminders addObject:early];
        NSDictionary *base = FTTestItem(phoneID, nil);
        FTRun(earlyStore, base, nil, NO);
        assert(early.alarms.count == 1 && earlyStore.saves == 0);
        NSMutableDictionary *renamedBase = [base mutableCopy]; renamedBase[@"text"] = @"Edited task";
        FTRun(earlyStore, renamedBase, FTSignature(base), NO);
        assert(early.alarms.count == 1 && earlyStore.saves == 0);

        NSDictionary *past = FTTestItem(@"past", @1);
        FTFakeStore *pastStore = FTTestStore();
        FTRun(pastStore, past, nil, NO);
        assert(pastStore.reminders.count == 0); // An old task is never newly armed.
        NSDictionary *owned = FTRun(pastStore, past, FTSignature(past), YES);
        assert([owned[@"managedReminders"] count] == 1); // Already-delivered ownership stays stable.
        NSMutableDictionary *pastPhone = [past mutableCopy]; pastPhone[@"appleReminder"] = @YES;
        FTFakeReminder *alreadyFired = [[FTFakeReminder alloc] init];
        alreadyFired.calendar = pastStore.calendar; alreadyFired.calendarItemIdentifier = @"past-item";
        alreadyFired.URL = [NSURL URLWithString:FTItemURL(@"past")];
        alreadyFired.alarms = @[[EKAlarm alarmWithAbsoluteDate:[NSDate dateWithTimeIntervalSince1970:0.001]]];
        [pastStore.reminders addObject:alreadyFired];
        NSDictionary *firstAfterDue = FTRun(pastStore, pastPhone, nil, NO);
        assert([firstAfterDue[@"managedReminders"] count] == 1 && alreadyFired.alarms.count == 0);
        NSDictionary *afterDueAgain = FTRun(pastStore, pastPhone, FTSignature(pastPhone), YES);
        assert([afterDueAgain[@"managedReminders"] count] == 1);
        assert([FTItemURL(@"a/b #?") isEqual:@"todoball://task/a%2Fb%20%23%3F"]);
        puts("Apple Reminders reconciliation: synthetic create, update, clear, complete, restore, delete, dedup, delayed phone, failure and delivered-alarm checks passed.");
    }
    return 0;
}
