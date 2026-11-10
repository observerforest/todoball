use super::*;

fn task(id: &str, at: i64) -> Reminder {
    Reminder { id: id.into(), at, text: format!("Private content for {id}") }
}

#[test]
fn expired_tasks_loaded_on_start_or_sync_are_catch_up_but_future_tasks_are_not() {
    let mut queue = Queue::default();
    queue.replace(vec![task("old", 100), task("future", 2_000)], 1_000);
    let old = queue.due(1_001).remove(0);
    assert!(old.catch_up);
    queue.complete(&old, Outcome::Accepted, 1_001);
    queue.replace(vec![task("future", 2_000), task("synced", 500)], 1_500);
    let synced = queue.due(1_501).remove(0);
    assert!(synced.catch_up);
    queue.complete(&synced, Outcome::Accepted, 1_501);
    assert!(!queue.due(2_300)[0].catch_up); // Ordinary sub-second polling delay.
}

#[test]
fn a_long_clock_gap_collects_missed_tasks_without_collecting_timers() {
    let mut queue = Queue::default();
    queue.replace(vec![task("first", 10_000), task("second", 20_000),
        task("countdown:one", 10_000), task("stop-point:one", 10_000)], 0);
    assert!(queue.due(1_000).is_empty());
    let attempts = queue.due(60_000);
    assert_eq!(attempts.iter().filter(|attempt| attempt.catch_up).count(), 2);
    assert!(attempts.iter().filter(|attempt| attempt.reminder.id.contains(':')).all(|attempt| !attempt.catch_up));
}

#[test]
fn timers_loaded_after_their_deadline_keep_their_individual_behavior() {
    let mut queue = Queue::default();
    queue.replace(vec![task("countdown:one", 100), task("stop-point:one", 100)], 10_000);
    assert!(queue.due(10_001).iter().all(|attempt| !attempt.catch_up));
}

#[test]
fn redraws_and_retries_preserve_the_original_delivery_kind() {
    let mut queue = Queue::default();
    queue.replace(vec![task("on-time", 1_000), task("late", 100)], 500);
    let late = queue.due(600).remove(0);
    queue.complete(&late, Outcome::Rejected, 600);
    let on_time = queue.due(1_001).remove(0);
    assert!(!on_time.catch_up);
    queue.complete(&on_time, Outcome::Rejected, 1_001);
    queue.replace(vec![task("on-time", 1_000), task("late", 100)], 10_000);
    let retry = queue.due(10_001);
    assert!(retry.iter().find(|attempt| attempt.reminder.id == "late").unwrap().catch_up);
    assert!(!retry.iter().find(|attempt| attempt.reminder.id == "on-time").unwrap().catch_up);
}

#[test]
fn rescheduling_an_overdue_task_into_the_future_restores_an_individual_alarm() {
    let mut queue = Queue::default();
    queue.replace(vec![task("edited", 100)], 1_000);
    queue.replace(vec![task("edited", 3_000)], 1_500);
    assert!(!queue.due(3_001)[0].catch_up);
}

#[test]
fn startup_delay_and_clock_gap_boundaries_are_explicit() {
    for (delay, catch_up) in [(5_000, false), (5_001, true)] {
        let mut queue = Queue::default();
        queue.replace(vec![task("future", 1_000)], 0);
        assert_eq!(queue.due(delay)[0].catch_up, catch_up);
    }
    let mut queue = Queue::default();
    assert!(queue.due(1_000).is_empty());
    queue.replace(vec![task("at-last-poll", 1_000)], 1_000);
    assert!(queue.due(7_000)[0].catch_up);

    let mut queue = Queue::default();
    queue.replace(vec![task("at-now", 1_000)], 1_000);
    assert!(!queue.due(1_001)[0].catch_up);
}

#[test]
fn a_clock_rollback_does_not_create_a_catch_up_or_send_a_future_alarm_early() {
    let mut queue = Queue::default();
    queue.replace(vec![task("future", 10_000)], 9_000);
    assert!(queue.due(8_000).is_empty());
    assert!(!queue.due(10_000)[0].catch_up);
}
