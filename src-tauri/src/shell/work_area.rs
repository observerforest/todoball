//! Physical-pixel work-area geometry, independent of native windows and user data.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect { pub x: i32, pub y: i32, pub width: u32, pub height: u32 }

#[cfg(any(target_os = "macos", test))]
pub fn initial_bounds(area: Rect, width: f64, height: f64, scale: f64) -> Rect {
    let width = (width * scale).round() as u32;
    let height = (height * scale).round() as u32;
    let margin = (24.0 * scale).round() as i32;
    fit(Rect { x: area.x + area.width as i32 - width as i32 - margin,
        y: area.y + margin, width, height }, area)
}

pub fn fit(window: Rect, work_area: Rect) -> Rect {
    let width = window.width.min(work_area.width);
    let height = window.height.min(work_area.height);
    let clamp = |value: i32, start: i32, extent: u32, length: u32| {
        i64::from(value).clamp(i64::from(start), i64::from(start) + i64::from(extent - length)) as i32
    };
    Rect { x: clamp(window.x, work_area.x, work_area.width, width),
        y: clamp(window.y, work_area.y, work_area.height, height), width, height }
}

pub fn select_area(window: Rect, areas: &[Rect]) -> Option<Rect> {
    let right = |r: Rect| i64::from(r.x) + i64::from(r.width);
    let bottom = |r: Rect| i64::from(r.y) + i64::from(r.height);
    // Prefer the display containing most of the window. If that display went
    // away, use the nearest remaining work area instead of an arbitrary screen.
    areas.iter().copied().filter(|r| r.width > 0 && r.height > 0).max_by_key(|area| {
        let width = (right(window).min(right(*area)) - i64::from(window.x.max(area.x))).max(0) as u64;
        let height = (bottom(window).min(bottom(*area)) - i64::from(window.y.max(area.y))).max(0) as u64;
        let dx = (i64::from(area.x) - right(window)).max(i64::from(window.x) - right(*area)).max(0) as u128;
        let dy = (i64::from(area.y) - bottom(window)).max(i64::from(window.y) - bottom(*area)).max(0) as u128;
        (width * height, std::cmp::Reverse(dx * dx + dy * dy))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_mac_ball_starts_at_top_right_with_a_scaled_work_area_margin() {
        for scale in [1.0, 1.25, 2.0] {
            let area = Rect { x: -1600, y: 50, width: 1600, height: 1000 };
            let result = initial_bounds(area, 56.0, 56.0, scale);
            let margin = (24.0 * scale).round() as i32;
            assert_eq!(result.x + result.width as i32, -margin);
            assert_eq!(result.y, area.y + margin);
        }
    }

    #[test]
    fn fresh_mac_capsule_and_tiny_work_area_remain_fully_visible() {
        let area = Rect { x: 0, y: 28, width: 1440, height: 800 };
        assert_eq!(initial_bounds(area, 280.0, 56.0, 1.0),
            Rect { x: 1136, y: 52, width: 280, height: 56 });
        let tiny = Rect { x: -100, y: 28, width: 100, height: 40 };
        assert_eq!(initial_bounds(tiny, 280.0, 56.0, 1.0), tiny);
    }

    #[test]
    fn released_ball_capsule_and_card_stay_above_dock_and_below_menu_bar() {
        let area = Rect { x: 0, y: 50, width: 2880, height: 1630 };
        for (width, height) in [(112, 112), (560, 112), (720, 1240)] {
            let window = Rect { x: 2800, y: 1700, width, height };
            assert_eq!(fit(window, area), Rect { x: 2880 - width as i32, y: 1680 - height as i32, width, height });
            assert_eq!(fit(Rect { x: -5, y: 0, width, height }, area), Rect { x: 0, y: 50, width, height });
        }
    }

    #[test]
    fn taskbar_on_left_and_negative_display_coordinates_use_the_work_area() {
        let area = Rect { x: -1840, y: -900, width: 1840, height: 1080 };
        assert_eq!(fit(Rect { x: -1920, y: -960, width: 450, height: 775 }, area),
            Rect { x: -1840, y: -900, width: 450, height: 775 });
    }

    #[test]
    fn oversized_card_is_reduced_to_available_physical_pixels_and_rechecking_is_idempotent() {
        let area = Rect { x: 2000, y: 20, width: 300, height: 500 };
        let result = fit(Rect { x: 1900, y: 5, width: 360, height: 620 }, area);
        assert_eq!(result, area);
        assert_eq!(fit(result, area), result);
    }

    #[test]
    fn display_selection_follows_overlap_then_nearest_after_monitor_removal() {
        let left = Rect { x: -1920, y: 30, width: 1920, height: 1050 };
        let right = Rect { x: 0, y: 50, width: 2880, height: 1630 };
        let window = Rect { x: 100, y: 100, width: 560, height: 112 };
        assert_eq!(select_area(window, &[left, right]), Some(right));
        assert_eq!(select_area(Rect { x: -3000, ..window }, &[left, right]), Some(left));
        assert_eq!(select_area(Rect { x: 4000, ..window }, &[left, right]), Some(right));
        assert_eq!(select_area(window, &[]), None);
    }
}
