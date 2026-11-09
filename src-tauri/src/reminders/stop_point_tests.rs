use super::*;

fn stop(id: &str, at: i64) -> Reminder {
    Reminder { id: format!("stop-point:{id}"), text: "Example stop point".into(), at }
}

#[test]
fn pause_before_due_cancels_and_resume_uses_the_new_deadline() {
    let mut queue = Queue::default();
    queue.replace(vec![stop("one", 100)]);
    queue.replace(vec![]);
    assert!(queue.due(200).is_empty());
    queue.replace(vec![stop("one", 300)]);
    assert!(queue.due(299).is_empty());
    assert_eq!(queue.due(300).len(), 1);
}

#[test]
fn accepted_stop_receipt_survives_pause_while_send_is_in_flight() {
    let mut queue = Queue::default();
    queue.replace(vec![stop("one", 100)]);
    let attempt = queue.due(100).remove(0);
    queue.replace(vec![]);
    queue.complete(&attempt, Outcome::Accepted, 200);
    assert_eq!(queue.receipts(), vec![Receipt { id: "stop-point:one".into(), at: 100 }]);
    queue.replace(vec![stop("one", 300)]);
    assert!(queue.due(1000).is_empty());
}

#[test]
fn pause_and_resume_before_acceptance_does_not_resend_the_same_stop() {
    let mut queue = Queue::default();
    queue.replace(vec![stop("one", 100)]);
    let attempt = queue.due(100).remove(0);
    queue.replace(vec![]);
    queue.replace(vec![stop("one", 300)]);
    queue.complete(&attempt, Outcome::Accepted, 200);
    assert!(queue.due(1000).is_empty());
    assert_eq!(queue.receipts()[0].id, "stop-point:one");
}

#[test]
fn extending_gets_one_new_alarm_without_old_receipts_acknowledging_it() {
    let mut queue = Queue::default();
    queue.replace(vec![stop("old", 100)]);
    let old = queue.due(100).remove(0);
    queue.replace(vec![stop("next", 500)]);
    queue.complete(&old, Outcome::Accepted, 200);
    assert!(queue.due(499).is_empty());
    let next = queue.due(500).remove(0);
    assert_eq!(next.reminder.id, "stop-point:next");
    queue.complete(&next, Outcome::Accepted, 500);
    for _ in 0..3 {
        queue.replace(vec![stop("next", 500)]);
        assert!(queue.due(1000).is_empty());
        assert_eq!(queue.receipts(), vec![Receipt { id: "stop-point:next".into(), at: 500 }]);
    }
}

#[test]
fn uncertain_stop_delivery_is_not_retried_by_pause_resume_or_acknowledged() {
    let mut queue = Queue::default();
    queue.replace(vec![stop("one", 100)]);
    let attempt = queue.due(100).remove(0);
    queue.replace(vec![]);
    queue.complete(&attempt, Outcome::Unknown, 200);
    queue.replace(vec![stop("one", 300)]);
    assert!(queue.due(1000).is_empty());
    assert!(queue.receipts().is_empty());
    queue.replace(vec![stop("extended", 500)]);
    assert_eq!(queue.due(1000).len(), 1);
}
