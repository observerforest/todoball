use super::*;
use super::super::queue::Reminder;

fn task(id: &str, at: i64) -> Reminder {
    Reminder { id: id.into(), at, text: format!("Private content for {id}") }
}

#[test]
fn overdue_tasks_send_one_count_only_message_and_acknowledge_each_occurrence() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("one", 100), task("two", 200)], 1_000);
    let attempts = queue.lock().unwrap().due(1_001);
    let mut messages = vec![];
    dispatch(&queue, attempts, false, |id, body| {
        messages.push((id.to_owned(), body.to_owned())); Outcome::Accepted
    }, || 1_001);
    assert_eq!(messages, vec![("one:100".into(), "有 2 条提醒已过期".into())]);
    let mut queue = queue.lock().unwrap();
    assert_eq!(queue.receipts().len(), 2);
    queue.replace(vec![task("one", 100), task("two", 200)], 2_000);
    assert!(queue.due(2_000).is_empty());
}

#[test]
fn a_single_overdue_task_also_omits_its_text_and_english_handles_plural_counts() {
    for count in [1, 3] {
        let queue = Mutex::new(Queue::default());
        queue.lock().unwrap().replace((0..count).map(|index| task(&index.to_string(), 100)).collect(), 1_000);
        let attempts = queue.lock().unwrap().due(1_001);
        let mut messages = vec![];
        dispatch(&queue, attempts, true, |_, body| { messages.push(body.to_owned()); Outcome::Accepted }, || 1_001);
        let expected = if count == 1 { "1 reminder is overdue." } else { "3 reminders are overdue." };
        assert_eq!(messages, vec![expected]);
    }
}

#[test]
fn normal_tasks_countdowns_and_stop_points_remain_separate_from_the_summary() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("old", 100), task("normal", 2_000),
        task("countdown:one", 100), task("stop-point:one", 100)], 1_000);
    let attempts = queue.lock().unwrap().due(2_001);
    let mut messages = vec![];
    dispatch(&queue, attempts, false, |_, body| { messages.push(body.to_owned()); Outcome::Accepted }, || 2_001);
    messages.sort();
    assert_eq!(messages, vec!["Private content for countdown:one", "Private content for normal", "Private content for stop-point:one", "有 1 条提醒已过期"]);
    assert_eq!(queue.lock().unwrap().receipts().len(), 4);
}

#[test]
fn cancellation_and_reschedule_before_send_are_removed_from_the_count_and_receipts() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("keep", 100), task("cancel", 100), task("reschedule", 100)], 1_000);
    let attempts = queue.lock().unwrap().due(1_001);
    queue.lock().unwrap().replace(vec![task("keep", 100), task("reschedule", 5_000)], 1_002);
    dispatch(&queue, attempts, false, |id, body| {
        assert_eq!(id, "keep:100"); assert_eq!(body, "有 1 条提醒已过期"); Outcome::Accepted
    }, || 1_003);
    assert_eq!(queue.lock().unwrap().receipts().len(), 1);
}

#[test]
fn no_remaining_members_means_no_notification() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("cancel", 100)], 1_000);
    let attempts = queue.lock().unwrap().due(1_001);
    queue.lock().unwrap().replace(vec![], 1_002);
    dispatch(&queue, attempts, false, |_, _| panic!("cancelled"), || 1_003);
}

#[test]
fn rejection_retries_as_a_summary_without_acknowledging_or_leaking_task_text() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("one", 100), task("two", 200)], 1_000);
    for now in [1_001, 6_001, 36_001] {
        let attempts = queue.lock().unwrap().due(now);
        let mut sends = 0;
        dispatch(&queue, attempts, false, |_, body| {
            sends += 1; assert_eq!(body, "有 2 条提醒已过期"); Outcome::Rejected
        }, || now);
        assert_eq!(sends, 1); assert!(queue.lock().unwrap().receipts().is_empty());
    }
    assert!(queue.lock().unwrap().due(i64::MAX).is_empty());
}

#[test]
fn unknown_delivery_does_not_acknowledge_or_repeat_the_summary() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("one", 100), task("two", 200)], 1_000);
    let attempts = queue.lock().unwrap().due(1_001);
    dispatch(&queue, attempts, true, |_, _| Outcome::Unknown, || 1_001);
    let mut queue = queue.lock().unwrap();
    assert!(queue.receipts().is_empty()); assert!(queue.due(i64::MAX).is_empty());
}

#[test]
fn edits_while_the_summary_is_in_flight_do_not_acknowledge_a_new_occurrence() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("one", 100), task("two", 200)], 1_000);
    let attempts = queue.lock().unwrap().due(1_001);
    dispatch(&queue, attempts, false, |_, _| {
        queue.lock().unwrap().replace(vec![task("one", 3_000), task("two", 200)], 1_002);
        Outcome::Accepted
    }, || 1_003);
    let mut queue = queue.lock().unwrap();
    assert_eq!(queue.receipts().len(), 1); assert_eq!(queue.receipts()[0].id, "two");
    assert_eq!(queue.due(3_001).len(), 1);
}

#[test]
fn mixed_retry_ages_keep_individual_attempt_limits_inside_the_summary() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("older", 100)], 1_000);
    for now in [1_001, 6_001] {
        let attempts = queue.lock().unwrap().due(now);
        dispatch(&queue, attempts, false, |_, body| {
            assert_eq!(body, "有 1 条提醒已过期"); Outcome::Rejected
        }, || now);
    }
    queue.lock().unwrap().replace(vec![task("older", 100), task("newer", 200)], 35_000);
    for (now, count) in [(36_001, 2), (41_001, 1), (71_001, 1)] {
        let attempts = queue.lock().unwrap().due(now);
        dispatch(&queue, attempts, false, |_, body| {
            assert_eq!(body, format!("有 {count} 条提醒已过期")); Outcome::Rejected
        }, || now);
    }
    assert!(queue.lock().unwrap().due(i64::MAX).is_empty());
    assert!(queue.lock().unwrap().receipts().is_empty());
}

#[test]
fn records_arriving_during_send_wait_for_the_next_summary_without_repeating_accepted_members() {
    let queue = Mutex::new(Queue::default());
    queue.lock().unwrap().replace(vec![task("first", 100)], 1_000);
    let attempts = queue.lock().unwrap().due(1_001);
    dispatch(&queue, attempts, false, |_, body| {
        assert_eq!(body, "有 1 条提醒已过期");
        queue.lock().unwrap().replace(vec![task("first", 100), task("new", 200)], 1_002);
        Outcome::Accepted
    }, || 1_003);
    let attempts = queue.lock().unwrap().due(2_001);
    dispatch(&queue, attempts, false, |id, body| {
        assert_eq!(id, "new:200"); assert_eq!(body, "有 1 条提醒已过期"); Outcome::Accepted
    }, || 2_001);
    assert_eq!(queue.lock().unwrap().receipts().len(), 2);
}
