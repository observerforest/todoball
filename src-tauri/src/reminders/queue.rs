use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One alarm occurrence. Changing its time creates a different occurrence.
#[derive(Clone, Debug, Deserialize)]
pub struct Reminder {
    pub id: String,
    pub text: String,
    pub at: i64,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Receipt {
    pub id: String,
    pub at: i64,
}

pub struct Attempt {
    pub reminder: Reminder,
    pub catch_up: bool,
    generation: u64,
}

#[derive(Clone, Copy)]
pub enum Outcome {
    Accepted,
    Rejected,
    // A timed-out callback does not prove that the OS rejected the request.
    Unknown,
}

struct Entry {
    reminder: Reminder,
    generation: u64,
    attempts: u8,
    next_attempt: Option<i64>,
    in_flight: bool,
    accepted: bool,
    catch_up: bool,
}

#[derive(Default)]
pub struct Queue {
    entries: BTreeMap<String, Entry>,
    generation: u64,
    last_poll: Option<i64>,
    // One stopwatch is active at a time. Keep its accepted stop across pause
    // cancellation until the frontend can persist the receipt. A new stop has a new ID.
    accepted_stop: Option<Receipt>,
    // A missing callback may still mean the OS showed it. Pause must not turn
    // that uncertainty into a second send, nor into a fabricated success receipt.
    uncertain_stop: Option<String>,
}

impl Queue {
    /// Preserve attempts and receipts across page redraws. Removing an alarm
    /// cancels it; rescheduling also invalidates any old in-flight completion.
    pub fn replace(&mut self, reminders: Vec<Reminder>, now: i64) {
        self.last_poll.get_or_insert(now);
        let mut previous = std::mem::take(&mut self.entries);
        for reminder in reminders {
            let id = reminder.id.clone();
            let entry = match previous.remove(&id) {
                Some(mut entry) if entry.reminder.at == reminder.at => {
                    entry.reminder = reminder;
                    entry
                }
                _ => {
                    self.generation = self.generation.wrapping_add(1);
                    Entry {
                        catch_up: is_task(&reminder) && reminder.at < now,
                        next_attempt: Some(reminder.at), reminder,
                        generation: self.generation, attempts: 0,
                        in_flight: false, accepted: false,
                    }
                }
            };
            self.entries.insert(id, entry);
        }
    }

    pub fn due(&mut self, now: i64) -> Vec<Attempt> {
        // The worker polls once a second. Allow ordinary scheduling jitter;
        // longer gaps mean missed scheduling, not necessarily system sleep.
        let missed_poll = self.last_poll.is_some_and(|last| now.saturating_sub(last) > 5_000);
        self.last_poll = Some(now);
        let mut due = Vec::new();
        for entry in self.entries.values_mut() {
            let stop_accepted = self.accepted_stop.as_ref()
                .is_some_and(|receipt| receipt.id == entry.reminder.id);
            let stop_uncertain = self.uncertain_stop.as_ref().is_some_and(|id| id == &entry.reminder.id);
            if !entry.accepted && !stop_accepted && !stop_uncertain && !entry.in_flight &&
                entry.next_attempt.is_some_and(|at| at <= now) {
                if entry.attempts == 0 && missed_poll && entry.reminder.at < now && is_task(&entry.reminder) {
                    entry.catch_up = true;
                }
                entry.in_flight = true;
                entry.attempts += 1;
                due.push(Attempt { reminder: entry.reminder.clone(), catch_up: entry.catch_up, generation: entry.generation });
            }
        }
        due.sort_by_key(|attempt| attempt.reminder.at);
        due
    }

    pub fn is_current(&self, attempt: &Attempt) -> bool {
        self.entries.get(&attempt.reminder.id)
            .is_some_and(|entry| entry.generation == attempt.generation && entry.in_flight)
    }

    pub fn complete(&mut self, attempt: &Attempt, outcome: Outcome, now: i64) {
        // An already accepted stop must not be lost when pause/resume replaces
        // its queue generation. Ordinary task/countdown cancellation is unchanged.
        if attempt.reminder.id.starts_with("stop-point:") && matches!(outcome, Outcome::Accepted) {
            self.accepted_stop = Some(Receipt { id: attempt.reminder.id.clone(), at: attempt.reminder.at });
        }
        if attempt.reminder.id.starts_with("stop-point:") && matches!(outcome, Outcome::Unknown) {
            self.uncertain_stop = Some(attempt.reminder.id.clone());
        }
        if !self.is_current(attempt) { return; }
        let entry = self.entries.get_mut(&attempt.reminder.id).unwrap();
        entry.in_flight = false;
        entry.next_attempt = None;
        match outcome {
            Outcome::Accepted => entry.accepted = true,
            Outcome::Rejected if entry.attempts < 3 => {
                let delay = if entry.attempts == 1 { 5_000 } else { 30_000 };
                entry.next_attempt = Some(now.saturating_add(delay));
            }
            // Do not retry an unknown result: it may have already been shown.
            Outcome::Unknown | Outcome::Rejected => {}
        }
    }

    /// Repeat the receipt until the frontend removes it from its pending list;
    /// a lost page event must not cause another system notification.
    pub fn receipts(&self) -> Vec<Receipt> {
        let mut receipts: Vec<_> = self.entries.values().filter(|entry| entry.accepted)
            .map(|entry| Receipt { id: entry.reminder.id.clone(), at: entry.reminder.at }).collect();
        if let Some(stop) = &self.accepted_stop {
            if !receipts.iter().any(|receipt| receipt.id == stop.id) { receipts.push(stop.clone()); }
        }
        receipts
    }
}

fn is_task(reminder: &Reminder) -> bool {
    !reminder.id.starts_with("countdown:") && !reminder.id.starts_with("stop-point:")
}

#[cfg(test)]
#[path = "queue_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "stop_point_tests.rs"]
mod stop_point_tests;

#[cfg(test)]
#[path = "catch_up_tests.rs"]
mod catch_up_tests;
