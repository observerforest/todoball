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
    generation: u64,
}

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
}

#[derive(Default)]
pub struct Queue {
    entries: BTreeMap<String, Entry>,
    generation: u64,
}

impl Queue {
    /// Preserve attempts and receipts across page redraws. Removing an alarm
    /// cancels it; rescheduling also invalidates any old in-flight completion.
    pub fn replace(&mut self, reminders: Vec<Reminder>) {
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
        let mut due = Vec::new();
        for entry in self.entries.values_mut() {
            if !entry.accepted && !entry.in_flight &&
                entry.next_attempt.is_some_and(|at| at <= now) {
                entry.in_flight = true;
                entry.attempts += 1;
                due.push(Attempt { reminder: entry.reminder.clone(), generation: entry.generation });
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
        self.entries.values().filter(|entry| entry.accepted)
            .map(|entry| Receipt { id: entry.reminder.id.clone(), at: entry.reminder.at }).collect()
    }
}

#[cfg(test)]
#[path = "queue_tests.rs"]
mod tests;
