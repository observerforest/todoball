//! Resolve a saved Mac window target before any asynchronous native frame changes.
use super::work_area::{fit, Rect};

/// Fit a saved physical-pixel anchor to the first matching display's work area,
/// returning its scale for the eventual logical frame request. Missing/offscreen
/// anchors return None so the caller can use the existing fresh-start placement.
pub fn saved_bounds(saved: Option<(i32, i32)>, areas: &[(Rect, f64)], width: f64, height: f64) -> Option<(Rect, f64)> {
    let (x, y) = saved?;
    areas.iter().find_map(|(area, scale)| {
        (x >= area.x && y >= area.y
            && i64::from(x) < i64::from(area.x) + i64::from(area.width)
            && i64::from(y) < i64::from(area.y) + i64::from(area.height)).then(|| {
                (fit(Rect { x, y, width: (width * scale).round() as u32,
                    height: (height * scale).round() as u32 }, *area), *scale)
            })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_in_bounds_saved_ball_keeps_its_physical_anchor() {
        let area = Rect { x: 0, y: 50, width: 2880, height: 1630 };
        assert_eq!(saved_bounds(Some((2600, 100)), &[(area, 2.0)], 56.0, 56.0),
            Some((Rect { x: 2600, y: 100, width: 112, height: 112 }, 2.0)));
    }

    #[test]
    fn the_saved_display_supplies_scale_and_capsule_edge_constraints() {
        let left = Rect { x: -1920, y: 30, width: 1920, height: 1050 };
        let right = Rect { x: 0, y: 50, width: 2880, height: 1630 };
        let areas = [(left, 1.0), (right, 2.0)];
        assert_eq!(saved_bounds(Some((-40, 80)), &areas, 280.0, 56.0),
            Some((Rect { x: -280, y: 80, width: 280, height: 56 }, 1.0)));
        assert_eq!(saved_bounds(Some((2800, 1600)), &areas, 280.0, 56.0),
            Some((Rect { x: 2320, y: 1568, width: 560, height: 112 }, 2.0)));
    }

    #[test]
    fn a_small_work_area_limits_size_before_native_setters_run() {
        let area = Rect { x: 500, y: 30, width: 100, height: 40 };
        assert_eq!(saved_bounds(Some((520, 40)), &[(area, 2.0)], 280.0, 56.0), Some((area, 2.0)));
    }

    #[test]
    fn missing_or_offscreen_anchors_preserve_the_fresh_start_fallback() {
        let areas = [(Rect { x: 0, y: 50, width: 2880, height: 1630 }, 2.0)];
        for saved in [None, Some((-1, 100)), Some((100, 0)), Some((2880, 100)), Some((100, 1680))] {
            assert_eq!(saved_bounds(saved, &areas, 56.0, 56.0), None);
        }
    }
}
