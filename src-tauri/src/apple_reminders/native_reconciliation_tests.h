// Included after the synthetic store definitions in native_tests.m.
static void FTTestSameOccurrence(void) {
    NSNumber *future = @((long long)((NSDate.date.timeIntervalSince1970 + 3600) * 1000));
    NSDictionary *item = FTTestItem(@"sample", future);
    NSMutableDictionary *edited = [item mutableCopy];
    edited[@"text"] = @"Edited title";
    FTFakeStore *store = FTTestStore();
    NSDictionary *missing = FTRun(store, edited, FTSignature(item), YES);
    assert(store.saves == 0 && store.reminders.count == 0);
    assert([missing[@"managedReminders"] count] == 1);

    NSDictionary *past = FTTestItem(@"sample", @1);
    edited = [past mutableCopy];
    edited[@"text"] = @"Past title";
    assert([FTRun(store, edited, FTSignature(past), YES)[@"managedReminders"] count] == 1);
    assert(store.saves == 0);
    assert([FTRun(store, past, nil, NO)[@"managedReminders"] count] == 0);

    FTRun(store, item, nil, NO);
    FTFakeReminder *known = store.reminders.firstObject;
    known.alarms = @[];
    edited = [item mutableCopy];
    edited[@"text"] = @"Changed again";
    NSDictionary *afterClear = FTRun(store, edited, FTSignature(item), YES);
    assert(known.alarms.count == 0 && [afterClear[@"managedReminders"] count] == 1);

    [store.reminders removeAllObjects];
    edited[@"remindAt"] = @(future.doubleValue + 60000);
    FTRun(store, edited, FTSignature(item), YES);
    assert(store.reminders.count == 1 && FTHasMatchingAlarm((EKReminder *)store.reminders.firstObject, edited[@"remindAt"]));
}

static void FTTestReadOnly(void) {
    NSNumber *future = @((long long)((NSDate.date.timeIntervalSince1970 + 3600) * 1000));
    NSDictionary *item = FTTestItem(@"sample", future);
    FTFakeStore *store = FTTestStore();
    NSDictionary *entry = @{@"item":item,@"signature":FTSignature(item),@"previouslyManaged":@NO};
    FTSync((EKEventStore *)store, @{@"calendarId":@"test-list",@"entries":@[entry],@"retry":@YES});
    assert(store.saves == 0 && store.removals == 0 && store.reminders.count == 0);
    FTFakeReminder *match = [[FTFakeReminder alloc] init];
    match.calendar = store.calendar; match.calendarItemIdentifier = @"match-item";
    match.URL = [NSURL URLWithString:FTItemURL(@"sample")];
    [store.reminders addObject:match];
    NSMutableDictionary *removed = [item mutableCopy];
    removed[@"deleted"] = @YES;
    FTSync((EKEventStore *)store, @{@"calendarId":@"test-list",@"entries":@[
        @{@"item":removed, @"signature":FTSignature(removed), @"previouslyManaged":@NO}],@"retry":@YES});
    assert(store.saves == 0 && store.removals == 0 && store.reminders.count == 1);
}

static void FTTestMoved(void) {
    FTFakeStore *store = FTTestStore();
    NSNumber *future = @((long long)((NSDate.date.timeIntervalSince1970 + 3600) * 1000));
    NSDictionary *item = FTTestItem(@"sample", future);
    NSDictionary *first = FTRun(store, item, nil, NO);
    assert([first[@"appleItemIds"][@"sample"] isEqual:@"synthetic-item"]);
    store.moved = store.reminders.firstObject;
    [store.reminders removeAllObjects];
    FTFakeStore *other = FTTestStore();
    other.calendar.calendarIdentifier = @"second-list";
    store.moved.calendar = other.calendar;
    NSDictionary *entry = @{@"item":item,@"signature":FTSignature(item),@"previousSignature":FTSignature(item),@"previouslyManaged":@YES};
    NSMutableDictionary *request = [@{@"calendarId":@"test-list",@"entries":@[entry]} mutableCopy];
    FTSync((EKEventStore *)store, request);
    assert(store.lookups == 0);
    request[@"appleItemIds"] = first[@"appleItemIds"];
    for (NSNumber *retry in @[@NO, @YES]) {
        request[@"retry"] = retry;
        NSDictionary *moved = FTSync((EKEventStore *)store, request);
        assert([moved[@"movedReminders"] count] == 1 && [moved[@"managedReminders"] count] == 1);
        assert([moved[@"movedReminders"][0][@"at"] isEqual:future]);
        assert(store.saves == 1 && store.removals == 0 && store.reminders.count == 0);
    }
    other.calendar.source.sourceIdentifier = @"different-account";
    assert([FTSync((EKEventStore *)store, request)[@"movedReminders"] count] == 0);
    other.calendar.source.sourceIdentifier = @"test-account";
    store.moved.completed = YES;
    assert([FTSync((EKEventStore *)store, request)[@"movedReminders"] count] == 0);
    store.moved.completed = NO;
    store.moved.URL = [NSURL URLWithString:FTItemURL(@"other")];
    assert([FTSync((EKEventStore *)store, request)[@"movedReminders"] count] == 0);
    store.moved.URL = [NSURL URLWithString:FTItemURL(@"sample")];
    other.calendar.calendarIdentifier = @"test-list";
    assert([FTSync((EKEventStore *)store, request)[@"movedReminders"] count] == 0);
    other.calendar.calendarIdentifier = @"second-list";
    store.moved.alarms = @[];
    assert([FTSync((EKEventStore *)store, request)[@"movedReminders"] count] == 0);
    store.moved = nil;
    assert([FTSync((EKEventStore *)store, request)[@"movedReminders"] count] == 0);
    assert(store.saves == 1 && store.removals == 0 && store.reminders.count == 0);
}

static void FTTestDeadline(void) {
    __block NSUInteger now = 0;
    FTSyntheticClock = ^NSTimeInterval { return ++now < 3 ? 1000 : 2000; };
    FTFakeStore *store = FTTestStore();
    NSDictionary *result = FTRun(store, FTTestItem(@"due", @2000), nil, NO);
    assert(store.saves == 0 && store.reminders.count == 0);
    assert([result[@"managedReminders"] count] == 0);
    FTSyntheticClock = nil;
}

static void FTTestPending(void) {
    FTFakeStore *store = FTTestStore();
    NSNumber *future = @((long long)((NSDate.date.timeIntervalSince1970 + 3600) * 1000));
    NSMutableDictionary *phone = [FTTestItem(@"phone", future) mutableCopy];
    phone[@"appleReminder"] = @YES;
    assert([FTRun(store, phone, nil, NO)[@"error"] isEqual:@"pending_read_only"]);
    for (NSDictionary *change in @[@{@"deleted":@YES}, @{@"status":@"done"},
                                    @{@"status":@"cancelled"}, @{@"remindAt":NSNull.null}]) {
        NSMutableDictionary *stopped = [phone mutableCopy];
        [stopped addEntriesFromDictionary:change];
        NSDictionary *ended = FTRun(store, stopped, FTSignature(phone), YES);
        assert([ended[@"pendingIds"] count] == 0 && [ended[@"applied"] count] == 1 && !ended[@"error"]);
        assert(store.saves == 0 && store.removals == 0 && store.lookups == 0);
    }
    NSDictionary *other = FTTestItem(@"desktop", future);
    NSDictionary *request = @{@"calendarId":@"test-list",@"entries":@[
        @{@"item":phone, @"signature":FTSignature(phone), @"previouslyManaged":@NO},
        @{@"item":other, @"signature":FTSignature(other), @"previouslyManaged":@NO}
    ]};
    NSDictionary *result = FTSync((EKEventStore *)store, request);
    assert(store.saves == 1 && [result[@"error"] isEqual:@"pending_read_only"] && [result[@"pendingIds"] count] == 1);
    assert([result[@"applied"][0][@"id"] isEqual:@"desktop"] && [result[@"pendingIds"][0] isEqual:@"phone"]);
    NSMutableDictionary *retry = [request mutableCopy];
    retry[@"retry"] = @YES;
    FTSync((EKEventStore *)store, retry);
    FTSync((EKEventStore *)store, retry);
    assert(store.saves == 1 && store.removals == 0);

    FTFakeStore *mixed = FTTestStore();
    FTRun(mixed, other, nil, NO);
    FTFakeReminder *copy = [[FTFakeReminder alloc] init];
    copy.URL = mixed.reminders.firstObject.URL;
    [mixed.reminders addObject:copy];
    for (NSDictionary *pass in @[request, retry]) {
        NSDictionary *partial = FTSync((EKEventStore *)mixed, pass);
        assert([partial[@"error"] isEqual:@"pending_read_only"]);
        assert([partial[@"pendingIds"] isEqual:@[@"phone"]]);
        assert([partial[@"errors"] count] == 1 && [partial[@"errors"][0][@"code"] isEqual:@"duplicate_reminder"]);
        assert(mixed.saves == 1 && mixed.removals == 0);
    }
    NSDictionary *extra = FTTestItem(@"extra", future);
    mixed.failSave = YES;
    NSDictionary *failed = FTSync((EKEventStore *)mixed, @{@"calendarId":@"test-list",
        @"entries":[request[@"entries"] arrayByAddingObject:@{@"item":extra, @"signature":FTSignature(extra), @"previouslyManaged":@NO}]});
    assert(!failed[@"error"] && [failed[@"errors"] count] == 2);

    for (int failure = 0; failure < 4; failure++) {
        FTFakeStore *invalid = FTTestStore();
        invalid.failSave = failure == 0;
        invalid.uncertainSave = failure == 1;
        invalid.loseIdentifier = failure == 2;
        if (failure == 3) {
            FTRun(invalid, other, nil, NO);
            invalid.replaceIdentifier = YES;
        }
        result = FTSync((EKEventStore *)invalid, request);
        assert(result[@"error"] == nil && [result[@"errors"] count] == 1);
    }
    NSMutableDictionary *deleted = [other mutableCopy]; deleted[@"deleted"] = @YES;
    store.uncertainSave = YES;
    result = FTSync((EKEventStore *)store, @{@"calendarId":@"test-list",@"entries":@[
        request[@"entries"][0], @{@"item":deleted,@"signature":FTSignature(deleted),@"previouslyManaged":@NO}
    ]});
    assert(store.removals == 1 && result[@"error"] == nil && [result[@"errors"] count] == 1);
}

static void FTTestIdentityReplacement(void) {
    NSNumber *at = @((long long)((NSDate.date.timeIntervalSince1970 + 3600) * 1000));
    NSDictionary *original = FTTestItem(@"same-task", at);
    FTFakeStore *store = FTTestStore();
    FTRun(store, original, nil, NO);
    FTFakeReminder *copy = store.reminders.firstObject;
    copy.calendarItemIdentifier = @"different-apple-id";
    NSMutableDictionary *edited = [original mutableCopy]; edited[@"text"] = @"Updated title";
    NSDictionary *entry = @{@"item":edited, @"signature":FTSignature(edited),
        @"previousSignature":FTSignature(original), @"previouslyManaged":@YES};
    for (NSNumber *readOnly in @[@NO, @YES]) {
        NSDictionary *result = FTSync((EKEventStore *)store, @{@"calendarId":@"test-list", @"entries":@[entry],
            @"appleItemIds":@{@"same-task":@"synthetic-item"}, @"retry":readOnly});
        assert(store.saves == 1 && store.removals == 0 && [copy.title isEqual:original[@"text"]]);
        assert([result[@"appleItemIds"] count] == 0 && [result[@"movedReminders"] count] == 0);
        assert([result[@"errors"] count] == 1 && [result[@"applied"] count] == 0);
    }
    edited[@"deleted"] = @YES;
    NSDictionary *deletion = @{@"item":edited, @"signature":FTSignature(edited),
        @"previousSignature":FTSignature(original), @"previouslyManaged":@YES};
    FTSync((EKEventStore *)store, @{@"calendarId":@"test-list", @"entries":@[deletion],
        @"appleItemIds":@{@"same-task":@"synthetic-item"}});
    assert(store.removals == 0 && store.reminders.count == 1);
}

static void FTTestDelayedPairing(void) {
    NSNumber *at = @((long long)((NSDate.date.timeIntervalSince1970 + 3600) * 1000));
    NSMutableDictionary *item = [FTTestItem(@"phone-item", at) mutableCopy];
    item[@"appleReminder"] = @YES;
    FTFakeStore *store = FTTestStore();
    FTFakeReminder *delivered = [[FTFakeReminder alloc] init];
    delivered.calendar = store.calendar;
    delivered.calendarItemIdentifier = @"phone-apple-id";
    delivered.URL = [NSURL URLWithString:FTItemURL(@"phone-item")];
    delivered.alarms = @[[EKAlarm alarmWithAbsoluteDate:[NSDate dateWithTimeIntervalSince1970:at.doubleValue / 1000.0]]];
    [store.reminders addObject:delivered];
    NSDictionary *entry = @{@"item":item, @"signature":FTSignature(item), @"previouslyManaged":@NO};
    NSDictionary *request = @{@"calendarId":@"test-list", @"entries":@[entry], @"retry":@YES};
    NSDictionary *verified = FTSync((EKEventStore *)store, request);
    assert([verified[@"appleItemIds"][@"phone-item"] isEqual:@"phone-apple-id"]);
    assert([verified[@"managedReminders"] count] == 1 && store.saves == 0 && store.removals == 0);
    delivered.alarms = @[];
    assert([FTSync((EKEventStore *)store, request)[@"appleItemIds"] count] == 0);
}
