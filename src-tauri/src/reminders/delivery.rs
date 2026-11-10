//! Notification delivery uses a mockable sink; tests never call the operating system.
use super::queue::{Attempt, Outcome, Queue};
use std::sync::Mutex;

/// Submit alarms without holding the queue lock during an OS callback.
/// Receipts remain tied to each original occurrence and generation.
pub fn dispatch(
    queue: &Mutex<Queue>, attempts: Vec<Attempt>, english: bool,
    mut send: impl FnMut(&str, &str) -> Outcome, now: impl Fn() -> i64,
) {
    for mut delivery in plan(attempts) {
        // Changes may arrive while an earlier OS submission is pending. Recount
        // only current members, and never acknowledge a replaced occurrence.
        match queue.lock() {
            Ok(queue) => delivery.members.retain(|attempt| queue.is_current(attempt)),
            Err(_) => continue,
        }
        let Some(first) = delivery.members.first() else { continue; };
        let body = if delivery.summary {
            let count = delivery.members.len();
            if !english { format!("有 {count} 条提醒已过期") }
            else if count == 1 { "1 reminder is overdue.".into() }
            else { format!("{count} reminders are overdue.") }
        } else { first.reminder.text.clone() };
        // Reuse an existing occurrence identifier rather than creating a new
        // persisted summary identity. Each member keeps its own receipt below.
        let id = format!("{}:{}", first.reminder.id, first.reminder.at);
        let result = send(&id, &body);
        let completed_at = now();
        if let Ok(mut queue) = queue.lock() {
            for attempt in &delivery.members { queue.complete(attempt, result, completed_at); }
        }
    }
}

struct Delivery {
    members: Vec<Attempt>,
    summary: bool,
}

fn plan(attempts: Vec<Attempt>) -> Vec<Delivery> {
    let mut deliveries = Vec::new();
    let mut overdue = Vec::new();
    let mut position = None;
    for attempt in attempts {
        if attempt.catch_up {
            position.get_or_insert(deliveries.len());
            overdue.push(attempt);
        } else {
            deliveries.push(Delivery { members: vec![attempt], summary: false });
        }
    }
    if let Some(index) = position {
        deliveries.insert(index, Delivery { members: overdue, summary: true });
    }
    deliveries
}

#[cfg(test)]
#[path = "delivery_tests.rs"]
mod tests;
