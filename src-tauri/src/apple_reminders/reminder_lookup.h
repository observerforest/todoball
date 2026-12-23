// Read one previously matched reminder. Never enumerate the destination list.
#ifndef FT_IS_REMINDER
#define FT_IS_REMINDER(value) [(value) isKindOfClass:EKReminder.class]
#endif

static BOOL FTMovedOccurrence(EKEventStore *store, EKCalendar *origin, NSString *knownID,
                              NSString *marker, NSNumber *at) {
    if (![knownID isKindOfClass:NSString.class] || !knownID.length) return NO;
    EKCalendarItem *candidate = [store calendarItemWithIdentifier:knownID];
    if (!FT_IS_REMINDER(candidate) || ![candidate.calendarItemIdentifier isEqual:knownID]) return NO;
    EKReminder *reminder = (EKReminder *)candidate;
    EKCalendar *destination = reminder.calendar;
    if (!destination.calendarIdentifier.length || !origin.calendarIdentifier.length
        || [destination.calendarIdentifier isEqual:origin.calendarIdentifier]
        || !origin.source.sourceIdentifier.length
        || ![destination.source.sourceIdentifier isEqual:origin.source.sourceIdentifier]) return NO;
    return [FTMarker(reminder) isEqual:marker] && FTHasMatchingAlarm(reminder, at);
}
