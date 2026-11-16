//! Confirm native visibility before releasing an editable capture session.

pub fn hide_confirmed(
    hide: impl FnOnce() -> Result<(), String>,
    visible: impl FnOnce() -> Result<bool, String>,
) -> Result<(), String> {
    hide()?;
    if visible()? { Err("capture_hide_incomplete".into()) } else { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_successful_hide_call_that_leaves_the_window_visible_is_not_a_completed_close() {
        assert_eq!(hide_confirmed(|| Ok(()), || Ok(true)), Err("capture_hide_incomplete".into()));
    }
    #[test]
    fn visibility_must_be_known_before_the_session_can_close() {
        assert_eq!(hide_confirmed(|| Ok(()), || Err("unavailable".into())), Err("unavailable".into()));
    }
    #[test]
    fn a_hidden_window_can_release_its_session() {
        assert_eq!(hide_confirmed(|| Ok(()), || Ok(false)), Ok(()));
    }
    #[test]
    fn hide_errors_remain_recoverable_errors() {
        assert_eq!(hide_confirmed(|| Err("denied".into()), || panic!("hide failed")), Err("denied".into()));
    }
}
