#import "native.h"
#import "policy.h"
#import <EventKit/EventKit.h>
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

#ifndef FT_NEW_REMINDER
#define FT_NEW_REMINDER(store) [EKReminder reminderWithEventStore:store]
#endif

static NSString *FTAuthorization(void) {
    EKAuthorizationStatus value = [EKEventStore authorizationStatusForEntityType:EKEntityTypeReminder];
    if (@available(macOS 14.0, *)) {
        if (value == EKAuthorizationStatusFullAccess) return @"authorized";
    } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        if (value == EKAuthorizationStatusAuthorized) return @"authorized";
#pragma clang diagnostic pop
    }
    if (value == EKAuthorizationStatusNotDetermined) return @"notDetermined";
    if (value == EKAuthorizationStatusRestricted) return @"restricted";
    return @"denied";
}

static BOOL FTUsableSource(EKSource *source) {
    if (source.sourceType != EKSourceTypeCalDAV) return NO;
    if (@available(macOS 13.0, *)) { if (source.isDelegate) return NO; }
    return YES;
}

static BOOL FTUsableCalendar(EKCalendar *calendar) {
    return calendar && calendar.allowsContentModifications && FTUsableSource(calendar.source)
        && (calendar.allowedEntityTypes & EKEntityMaskReminder);
}

static NSMutableDictionary *FTStatus(EKEventStore *store) {
    NSMutableDictionary *out = [@{@"authorization":FTAuthorization(), @"calendars":@[], @"sources":@[]} mutableCopy];
    if (![out[@"authorization"] isEqual:@"authorized"]) return out;
    NSMutableArray *sources = [NSMutableArray array];
    NSMutableArray *calendars = [NSMutableArray array];
    for (EKSource *source in store.sources) {
        if (FTUsableSource(source)) {
            [sources addObject:@{@"id":source.sourceIdentifier, @"title":source.title ?: @""}];
        }
    }
    for (EKCalendar *calendar in [store calendarsForEntityType:EKEntityTypeReminder]) {
        if (FTUsableCalendar(calendar)) {
            [calendars addObject:@{@"id":calendar.calendarIdentifier, @"title":calendar.title ?: @"",
                @"sourceId":calendar.source.sourceIdentifier, @"sourceTitle":calendar.source.title ?: @""}];
        }
    }
    out[@"sources"] = sources; out[@"calendars"] = calendars;
    return out;
}

static NSString *FTRequestAccess(EKEventStore *store) {
    if (![FTAuthorization() isEqual:@"notDetermined"]) return nil;
    dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    __block BOOL granted = NO;
    void (^completion)(BOOL, NSError *) = ^(BOOL value, NSError *error) {
        (void)error; granted = value; dispatch_semaphore_signal(semaphore);
    };
    if (@available(macOS 14.0, *)) {
        [store requestFullAccessToRemindersWithCompletion:completion];
    } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        [store requestAccessToEntityType:EKEntityTypeReminder completion:completion];
#pragma clang diagnostic pop
    }
    if (dispatch_semaphore_wait(semaphore, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC)) != 0) {
        return @"permission_timeout";
    }
    return granted ? nil : @"permission_denied";
}

static NSDateComponents *FTComponents(NSNumber *milliseconds) {
    NSCalendar *calendar = [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
    calendar.timeZone = NSTimeZone.localTimeZone;
    NSDate *date = [NSDate dateWithTimeIntervalSince1970:milliseconds.doubleValue / 1000.0];
    NSDateComponents *components = [calendar components:NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay |
        NSCalendarUnitHour | NSCalendarUnitMinute | NSCalendarUnitSecond fromDate:date];
    components.calendar = calendar; components.timeZone = calendar.timeZone;
    return components;
}

static NSString *FTMarker(EKReminder *reminder) {
    NSString *url = reminder.URL.absoluteString;
    if ([url hasPrefix:@"todoball://task/"]) return url;
    // Shortcuts can also carry an exact standalone marker in Notes. Do not
    // accept substrings or interpret an arbitrary note as a command.
    NSString *notes = [reminder.notes stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if ([notes hasPrefix:@"todoball://task/"] && [notes rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location == NSNotFound) return notes;
    return nil;
}

static BOOL FTHasMatchingAlarm(EKReminder *reminder, NSNumber *at) {
    if (!at || reminder.completed) return NO;
    for (EKAlarm *alarm in reminder.alarms) {
        NSDate *date = alarm.absoluteDate;
        if (!date && reminder.dueDateComponents) {
            NSCalendar *calendar = reminder.dueDateComponents.calendar ?: [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
            date = [[calendar dateFromComponents:reminder.dueDateComponents] dateByAddingTimeInterval:alarm.relativeOffset];
        }
        // EventKit stores absolute alarm dates at second precision.
        if (date && floor(date.timeIntervalSince1970) == floor(at.doubleValue / 1000.0)) return YES;
    }
    return NO;
}

#include "reminder_lookup.h"

#ifndef FT_NOW_MS
#define FT_NOW_MS() (NSDate.date.timeIntervalSince1970 * 1000.0)
#endif

static NSDictionary *FTSync(EKEventStore *store, NSDictionary *request) {
    EKCalendar *calendar = [store calendarWithIdentifier:request[@"calendarId"]];
    if (!FTUsableCalendar(calendar) || ![calendar.calendarIdentifier isEqual:request[@"calendarId"]])
        return @{@"error":@"calendar_unavailable"};
    NSString *sourceID = [calendar.source.sourceIdentifier copy];
    dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
    __block NSArray<EKReminder *> *fetched = nil;
    id fetch = [store fetchRemindersMatchingPredicate:[store predicateForRemindersInCalendars:@[calendar]]
        completion:^(NSArray<EKReminder *> *reminders) { fetched = reminders; dispatch_semaphore_signal(semaphore); }];
    if (dispatch_semaphore_wait(semaphore, dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC)) != 0) {
        [store cancelFetchRequest:fetch];
        return @{@"error":@"fetch_timeout"};
    }
    if (fetched == nil) return @{@"error":@"fetch_failed"};
    NSMutableDictionary<NSString *, NSMutableArray<EKReminder *> *> *byMarker = [NSMutableDictionary dictionary];
    for (EKReminder *reminder in fetched) {
        NSString *marker = FTMarker(reminder);
        if (!marker) continue;
        if (!byMarker[marker]) byMarker[marker] = [NSMutableArray array];
        [byMarker[marker] addObject:reminder];
    }
    NSMutableArray *applied = [NSMutableArray array], *pending = [NSMutableArray array], *managed = [NSMutableArray array], *errors = [NSMutableArray array];
    NSMutableDictionary *appleIDs = [NSMutableDictionary dictionary];
    NSMutableArray *moved = [NSMutableArray array];
    BOOL readOnly = [request[@"retry"] boolValue];
    for (NSDictionary *entry in request[@"entries"]) {
        NSDictionary *item = entry[@"item"];
        NSString *identifier = item[@"id"], *signature = entry[@"signature"];
        NSString *previous = [entry[@"previousSignature"] isKindOfClass:NSString.class] ? entry[@"previousSignature"] : nil;
        NSString *marker = FTItemURL(identifier);
        NSArray<EKReminder *> *matches = byMarker[marker] ?: @[];
        if (matches.count > 1) { [errors addObject:@{@"id":identifier,@"code":@"duplicate_reminder"}]; continue; }
        EKReminder *reminder = matches.firstObject;
        BOOL apply = FTShouldApply(item, previous, signature);
        NSDictionary *oldItem = previous ? [NSJSONSerialization JSONObjectWithData:[previous dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil] : nil;
        BOOL previouslyManaged = [entry[@"previouslyManaged"] boolValue];
        BOOL sameOccurrence = previouslyManaged && FTItemActive(item) && FTItemActive(oldItem)
            && [oldItem[@"id"] isEqual:identifier] && [oldItem[@"remindAt"] isEqual:item[@"remindAt"]];
        BOOL changedTime = [oldItem[@"remindAt"] isKindOfClass:NSNumber.class]
            && [item[@"remindAt"] isKindOfClass:NSNumber.class] && ![oldItem[@"remindAt"] isEqual:item[@"remindAt"]];
        NSString *knownID = request[@"appleItemIds"][identifier];
        NSString *originalID = [reminder.calendarItemIdentifier copy];
        if (reminder && (!originalID.length || ![reminder.calendar.calendarIdentifier isEqual:request[@"calendarId"]]
            || ![reminder.calendar.source.sourceIdentifier isEqual:sourceID]
            || (knownID.length && ![originalID isEqual:knownID]))) {
            // A copied marker does not authorize a replacement item.
            [errors addObject:@{@"id":identifier,@"code":@"duplicate_reminder"}];
            continue;
        }
        BOOL created = NO;
        if (!reminder) {
            if (sameOccurrence) {
                // Losing a list match is not permission to rebuild a deleted
                // alarm. A moved item is read only, even when the title changes.
                NSDictionary *occurrence = @{@"id":identifier,@"at":item[@"remindAt"]};
                [managed addObject:occurrence];
                if (FTMovedOccurrence(store, calendar, knownID, marker, item[@"remindAt"])) {
                    [moved addObject:occurrence];
                    if (!readOnly) appleIDs[identifier] = knownID;
                }
                [applied addObject:@{@"id":identifier,@"signature":signature}];
                continue;
            }
            if ([item[@"appleReminder"] boolValue] && FTItemActive(item) && !previouslyManaged && !changedTime && apply) {
                [pending addObject:identifier];
                continue;
            }
            if (readOnly) continue;
            if (apply && (FTItemCanCreate(item, FT_NOW_MS()) || (changedTime && FTItemHasFutureAlarm(item, FT_NOW_MS())))) {
                reminder = FT_NEW_REMINDER(store); reminder.calendar = calendar;
                reminder.URL = [NSURL URLWithString:marker]; created = YES;
            } else {
                [applied addObject:@{@"id":identifier,@"signature":signature}]; continue;
            }
        }
        if (readOnly) {
            BOOL matched = FTItemActive(item) && FTHasMatchingAlarm(reminder, item[@"remindAt"]);
            if (sameOccurrence || matched) {
                [managed addObject:@{@"id":identifier,@"at":item[@"remindAt"]}];
                if (matched && reminder.calendarItemIdentifier.length
                    && [reminder.calendar.calendarIdentifier isEqual:calendar.calendarIdentifier]) {
                    appleIDs[identifier] = reminder.calendarItemIdentifier;
                }
            }
            continue;
        }
        NSError *error = nil;
        // Cache loss and a first Mac import can occur after the phone's alarm
        // already fired. Capture proven ownership before clearing expired
        // alarms below, so the desktop fallback does not deliver it again.
        BOOL matchedExistingAlarm = FTItemActive(item) && FTHasMatchingAlarm(reminder, item[@"remindAt"]);
        if (apply) {
            if ([item[@"deleted"] boolValue]) {
                if (![store removeReminder:reminder commit:YES error:&error] || error != nil) {
                    [errors addObject:@{@"id":identifier,@"code":@"save_failed"}]; break;
                }
                [applied addObject:@{@"id":identifier,@"signature":signature}]; continue;
            }
            BOOL terminal = [item[@"status"] isEqual:@"done"] || [item[@"status"] isEqual:@"cancelled"];
            // A UUID phone capture may precede its alarm receipt. A null time
            // on an item that never owned a reminder is not a request to clear it.
            if (!terminal && !previouslyManaged && ![item[@"appleReminder"] boolValue]
                && ![item[@"remindAt"] isKindOfClass:NSNumber.class]
                && ![oldItem[@"remindAt"] isKindOfClass:NSNumber.class]
                && [[NSUUID alloc] initWithUUIDString:identifier] != nil) {
                [applied addObject:@{@"id":identifier,@"signature":signature}];
                continue;
            }
            reminder.title = item[@"text"];
            reminder.URL = [NSURL URLWithString:marker];
            // A phone completion is left untouched until TodoBall explicitly
            // transitions its own completed/cancelled task back to active.
            if (terminal) reminder.completed = YES;
            else if (created || [oldItem[@"status"] isEqual:@"done"] || [oldItem[@"status"] isEqual:@"cancelled"]) reminder.completed = NO;
            NSNumber *at = [item[@"remindAt"] isKindOfClass:NSNumber.class] ? item[@"remindAt"] : nil;
            if (!sameOccurrence) {
                NSDateComponents *components = at ? FTComponents(at) : nil;
                reminder.startDateComponents = components; reminder.dueDateComponents = components;
                reminder.alarms = FTItemHasFutureAlarm(item, FT_NOW_MS()) && !reminder.completed
                    ? @[[EKAlarm alarmWithAbsoluteDate:[NSDate dateWithTimeIntervalSince1970:at.doubleValue / 1000.0]]]
                    : @[];
            }
            if (created && !FTItemHasFutureAlarm(item, FT_NOW_MS())) {
                [applied addObject:@{@"id":identifier,@"signature":signature}];
                continue;
            }
            if (!sameOccurrence && !created && reminder.alarms.count && !FTItemHasFutureAlarm(item, FT_NOW_MS())) {
                reminder.alarms = @[];
            }
            if (![store saveReminder:reminder commit:YES error:&error] || error != nil
                || !reminder.calendarItemIdentifier.length
                || (originalID && ![originalID isEqual:reminder.calendarItemIdentifier])
                || ![reminder.calendar.calendarIdentifier isEqual:request[@"calendarId"]]
                || ![reminder.calendar.source.sourceIdentifier isEqual:sourceID]
                || ![FTMarker(reminder) isEqual:marker]) {
                [errors addObject:@{@"id":identifier,@"code":@"save_failed"}]; break;
            }
        }
        [applied addObject:@{@"id":identifier,@"signature":signature}];
        // An already-delivered alarm remains owned by Apple. Dropping it just
        // because its date passed would make the desktop fallback fire twice.
        if (FTItemActive(item) && (matchedExistingAlarm || sameOccurrence || FTHasMatchingAlarm(reminder, item[@"remindAt"]))) {
            [managed addObject:@{@"id":identifier,@"at":item[@"remindAt"]}];
            if (reminder.calendarItemIdentifier.length) appleIDs[identifier] = reminder.calendarItemIdentifier;
        }
    }
    NSMutableDictionary *out = [@{@"applied":applied,@"pendingIds":pending,@"managedReminders":managed,@"errors":errors,
        @"appleItemIds":appleIDs,@"movedReminders":moved} mutableCopy];
    // Duplicate markers were skipped before writing. No other failure can
    // authorize a follow-up, even when it occurs after a duplicate.
    BOOL onlyDuplicates = YES;
    for (NSDictionary *error in errors) {
        if (![error[@"code"] isEqual:@"duplicate_reminder"]) { onlyDuplicates = NO; break; }
    }
    if (pending.count && onlyDuplicates && (readOnly || applied.count + pending.count + errors.count == [request[@"entries"] count])
        && FTUsableCalendar(calendar) && [calendar.calendarIdentifier isEqual:request[@"calendarId"]]
        && sourceID.length && [calendar.source.sourceIdentifier isEqual:sourceID]) {
        out[@"error"] = @"pending_read_only";
    }
    return out;
}

static NSDictionary *FTCall(NSDictionary *request) {
    NSString *operation = request[@"operation"];
    NSString *authorization = FTAuthorization();
    if (![operation isEqual:@"connect"] && ![authorization isEqual:@"authorized"]) {
        NSMutableDictionary *result = [@{@"authorization":authorization,@"calendars":@[],@"sources":@[]} mutableCopy];
        if (![operation isEqual:@"status"]) result[@"error"] = @"permission_denied";
        return result;
    }
    EKEventStore *store = [[EKEventStore alloc] init];
    if ([operation isEqual:@"connect"]) {
        NSString *error = FTRequestAccess(store);
        NSMutableDictionary *result = FTStatus(store);
        if (error) result[@"error"] = error;
        return result;
    }
    if ([operation isEqual:@"status"]) return FTStatus(store);
    if ([operation isEqual:@"createList"]) {
        EKSource *source = [store sourceWithIdentifier:request[@"sourceId"]];
        if (!source || !FTUsableSource(source)) return @{@"error":@"source_unavailable"};
        NSMutableArray<EKCalendar *> *matches = [NSMutableArray array];
        for (EKCalendar *candidate in [source calendarsForEntityType:EKEntityTypeReminder]) {
            if ([candidate.title isEqual:@"TodoBall"] && FTUsableCalendar(candidate)) [matches addObject:candidate];
        }
        if (matches.count > 1) return @{@"error":@"ambiguous_calendar"};
        EKCalendar *calendar = matches.firstObject;
        if (!calendar) {
            calendar = [EKCalendar calendarForEntityType:EKEntityTypeReminder eventStore:store];
            calendar.title = @"TodoBall"; calendar.source = source;
            NSError *error = nil;
            if (![store saveCalendar:calendar commit:YES error:&error]) return @{@"error":@"calendar_create_failed"};
        }
        NSMutableDictionary *result = FTStatus(store); result[@"createdCalendarId"] = calendar.calendarIdentifier; return result;
    }
    if ([operation isEqual:@"sync"]) return FTSync(store, request);
    return @{@"error":@"invalid_operation"};
}

char *todoball_reminders_call(const char *request_json) {
    @autoreleasepool {
        NSDictionary *result;
        @try {
            NSData *data = request_json ? [[NSString stringWithUTF8String:request_json] dataUsingEncoding:NSUTF8StringEncoding] : nil;
            NSDictionary *request = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            result = [request isKindOfClass:NSDictionary.class] ? FTCall(request) : @{@"error":@"invalid_request"};
        } @catch (NSException *exception) {
            (void)exception; result = @{@"error":@"native_error"};
        }
        NSData *encoded = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
        NSString *text = encoded ? [[NSString alloc] initWithData:encoded encoding:NSUTF8StringEncoding] : @"{\"error\":\"native_error\"}";
        return strdup(text.UTF8String);
    }
}

void todoball_reminders_free(char *value) { free(value); }
