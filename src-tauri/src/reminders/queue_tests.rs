use super::*;

fn alarm(at: i64) -> Reminder {
    Reminder { id: "test-task".into(), text: "Example task".into(), at }
}

#[test]
fn acceptance_repeats_receipt_but_not_notification_until_frontend_acknowledges() {
    let mut queue = Queue::default();
    queue.replace(vec![alarm(100)], 0);
    assert!(queue.due(99).is_empty());
    let attempt = queue.due(100).remove(0);
    queue.replace(vec![alarm(100)], 0);
    assert!(queue.due(200).is_empty());
    queue.complete(&attempt, Outcome::Accepted, 200);
    for _ in 0..3 {
        queue.replace(vec![alarm(100)], 0);
        assert!(queue.due(500).is_empty());
        assert_eq!(queue.receipts(), vec![Receipt { id: "test-task".into(), at: 100 }]);
    }
    queue.replace(vec![], 0);
    assert!(queue.receipts().is_empty());
}

#[test]
fn rejection_never_acknowledges_and_retries_are_bounded_despite_redraws() {
    let mut queue = Queue::default();
    queue.replace(vec![alarm(100)], 0);
    for now in [100, 5_100, 35_100] {
        let attempt = queue.due(now).remove(0);
        queue.complete(&attempt, Outcome::Rejected, now);
        queue.replace(vec![alarm(100)], 0);
        assert!(queue.receipts().is_empty());
        assert!(queue.due(now + 1).is_empty());
    }
    assert!(queue.due(i64::MAX).is_empty());
}

#[test]
fn unknown_result_is_not_retried_or_falsely_acknowledged() {
    let mut queue = Queue::default();
    queue.replace(vec![alarm(100)], 0);
    let attempt = queue.due(100).remove(0);
    queue.complete(&attempt, Outcome::Unknown, 100);
    queue.replace(vec![alarm(100)], 0);
    assert!(queue.receipts().is_empty());
    assert!(queue.due(i64::MAX).is_empty());
}

#[test]
fn reschedule_cancellation_and_recreation_ignore_old_completions() {
    for replacement in [vec![], vec![alarm(500)]] {
        let mut queue = Queue::default();
        queue.replace(vec![alarm(100)], 0);
        let old = queue.due(100).remove(0);
        queue.replace(replacement, 0);
        assert!(!queue.is_current(&old));
        queue.complete(&old, Outcome::Accepted, 200);
        assert!(queue.receipts().is_empty());
        queue.replace(vec![], 0);
        queue.replace(vec![alarm(100)], 0);
        queue.complete(&old, Outcome::Accepted, 300);
        assert!(queue.receipts().is_empty());
        assert_eq!(queue.due(300).len(), 1);
    }
}

#[test]
fn edits_keep_retry_state_and_use_latest_text_on_next_attempt() {
    let mut queue = Queue::default();
    queue.replace(vec![alarm(100)], 0);
    let attempt = queue.due(100).remove(0);
    queue.complete(&attempt, Outcome::Rejected, 100);
    let mut edited = alarm(100);
    edited.text = "Edited task".into();
    queue.replace(vec![edited], 0);
    assert!(queue.due(5_099).is_empty());
    assert_eq!(queue.due(5_100)[0].reminder.text, "Edited task");
}

#[test]
fn late_wake_collects_each_alarm_and_acknowledges_only_successes() {
    let mut queue = Queue::default();
    let mut other = alarm(200);
    other.id = "second-task".into();
    queue.replace(vec![other, alarm(100)], 0);
    let attempts = queue.due(1_000);
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0].reminder.at, 100);
    queue.complete(&attempts[0], Outcome::Rejected, 1_000);
    queue.complete(&attempts[1], Outcome::Accepted, 1_000);
    assert_eq!(queue.receipts(), vec![Receipt { id: "second-task".into(), at: 200 }]);
}
