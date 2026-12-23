//! Keep the ball's physical anchor across a temporary login offer.
#[derive(Default)]
pub(super) struct LoginAnchor(Option<(i32, i32)>);

impl LoginAnchor {
    pub(super) fn left(&mut self, x: i32, offer: bool, clamp: impl Fn(i32) -> i32) -> i32 {
        let original = self.0.take().filter(|(shown, _)| *shown == x).map_or(x, |(_, anchor)| anchor);
        let left = clamp(original);
        if offer && original != left { self.0 = Some((left, original)); }
        left
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opening_and_dismissing_near_the_edge_restores_the_ball_unless_dragged() {
        let mut anchor = LoginAnchor::default();
        for (x, expected) in [(1644, 1864), (100, 100)] {
            assert_eq!(anchor.left(1864, true, |v| v.min(1920-276)), 1644);
            assert_eq!(anchor.left(x, false, |v| v.min(1920-56)), expected);
        }
    }
}
