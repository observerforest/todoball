//! Fake native operations for the extracted production shell_ready command.
//! Tao 0.37.2 queues Mac size/position setters but reads the current frame synchronously.
#![allow(dead_code, private_interfaces)]

use std::{cell::RefCell, path::PathBuf, rc::Rc, sync::{Mutex, atomic::{AtomicBool, Ordering::SeqCst}}};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct PhysicalPosition { x: i32, y: i32 }
impl PhysicalPosition { fn new(x: i32, y: i32) -> Self { Self { x, y } } }
#[derive(Clone, Copy, Debug)]
struct LogicalPosition { x: f64, y: f64 }
impl LogicalPosition { fn new(x: f64, y: f64) -> Self { Self { x, y } } }
enum Position { Physical(PhysicalPosition), Logical(LogicalPosition) }
impl From<PhysicalPosition> for Position { fn from(value: PhysicalPosition) -> Self { Self::Physical(value) } }
impl From<LogicalPosition> for Position { fn from(value: LogicalPosition) -> Self { Self::Logical(value) } }
#[derive(Clone, Copy, Debug)]
struct PhysicalSize { width: u32, height: u32 }
impl PhysicalSize { fn new(width: u32, height: u32) -> Self { Self { width, height } } }
#[derive(Clone, Copy, Debug)]
struct LogicalSize { width: f64, height: f64 }
impl LogicalSize { fn new(width: f64, height: f64) -> Self { Self { width, height } } }
enum Size { Physical(PhysicalSize), Logical(LogicalSize) }
impl From<PhysicalSize> for Size { fn from(value: PhysicalSize) -> Self { Self::Physical(value) } }
impl From<LogicalSize> for Size { fn from(value: LogicalSize) -> Self { Self::Logical(value) } }
#[derive(Clone, Copy)]
struct WindowSize { width: f64, height: f64 }
struct SavedPosition { x: i32, y: i32 }

#[derive(Default)]
struct ShellState {
    expanded: AtomicBool,
    capture: AtomicBool,
    transitioning: AtomicBool,
    ghost: AtomicBool,
    hidden: AtomicBool,
    normal_bounds: Mutex<Option<()>>,
    offset: Mutex<(f64, f64)>,
}

#[derive(Clone, Copy)]
struct Monitor { area: Area, scale: f64 }
#[derive(Clone, Copy)]
struct Area { position: PhysicalPosition, size: PhysicalSize }
impl Monitor {
    fn work_area(&self) -> Area { self.area }
    fn scale_factor(&self) -> f64 { self.scale }
}

#[derive(Debug)]
enum Operation { Position(LogicalPosition), Size(LogicalSize) }
struct Native {
    position: PhysicalPosition,
    size: PhysicalSize,
    pending: Vec<Operation>,
    deferred: bool,
    monitors: Vec<Monitor>,
    monitor: usize,
}
impl Native {
    fn scale(&self) -> f64 { self.monitors[self.monitor].scale }
    fn apply(&mut self, operation: Operation) {
        match operation {
            Operation::Position(position) => {
                let old_scale = self.scale();
                if let Some(index) = self.monitors.iter().position(|monitor| {
                    let area = monitor.area;
                    position.x >= area.position.x as f64 / monitor.scale
                        && position.y >= area.position.y as f64 / monitor.scale
                        && position.x < (area.position.x as f64 + area.size.width as f64) / monitor.scale
                        && position.y < (area.position.y as f64 + area.size.height as f64) / monitor.scale
                }) { self.monitor = index; }
                let scale = self.scale();
                self.position = PhysicalPosition::new((position.x * scale).round() as i32, (position.y * scale).round() as i32);
                self.size = PhysicalSize::new((self.size.width as f64 / old_scale * scale).round() as u32,
                    (self.size.height as f64 / old_scale * scale).round() as u32);
            }
            Operation::Size(size) => {
                self.size = PhysicalSize::new((size.width * self.scale()).round() as u32,
                    (size.height * self.scale()).round() as u32);
            }
        }
    }
}
#[derive(Clone)]
struct WebviewWindow(Rc<RefCell<Native>>);
impl WebviewWindow {
    fn set_ignore_cursor_events(&self, _: bool) -> Result<(), String> { Ok(()) }
    fn set_visible_on_all_workspaces(&self, _: bool) -> Result<(), String> { Ok(()) }
    fn set_size<S: Into<Size>>(&self, size: S) -> Result<(), String> {
        let mut native = self.0.borrow_mut();
        let size = match size.into() {
            Size::Logical(value) => value,
            Size::Physical(value) => LogicalSize::new(value.width as f64 / native.scale(), value.height as f64 / native.scale()),
        };
        let operation = Operation::Size(size);
        if native.deferred { native.pending.push(operation); } else { native.apply(operation); }
        Ok(())
    }
    fn set_position<P: Into<Position>>(&self, position: P) -> Result<(), String> {
        let mut native = self.0.borrow_mut();
        // Match Tao: physical input is converted using the current display's
        // scale immediately, before the queued AppKit operation moves displays.
        let position = match position.into() {
            Position::Logical(value) => value,
            Position::Physical(value) => LogicalPosition::new(value.x as f64 / native.scale(), value.y as f64 / native.scale()),
        };
        let operation = Operation::Position(position);
        if native.deferred { native.pending.push(operation); } else { native.apply(operation); }
        Ok(())
    }
    fn outer_position(&self) -> Result<PhysicalPosition, String> { Ok(self.0.borrow().position) }
    fn outer_size(&self) -> Result<PhysicalSize, String> { Ok(self.0.borrow().size) }
    fn available_monitors(&self) -> Result<Vec<Monitor>, String> { Ok(self.0.borrow().monitors.clone()) }
    fn current_monitor(&self) -> Result<Option<Monitor>, String> {
        let native = self.0.borrow(); Ok(native.monitors.get(native.monitor).copied())
    }
    fn primary_monitor(&self) -> Result<Option<Monitor>, String> { Ok(self.0.borrow().monitors.first().copied()) }
    fn scale_factor(&self) -> Result<f64, String> { Ok(self.0.borrow().scale()) }
    fn hide(&self) -> Result<(), String> { Ok(()) }
    fn show(&self) -> Result<(), String> { Ok(()) }
    fn settle(&self) {
        let mut native = self.0.borrow_mut();
        let operations = std::mem::take(&mut native.pending);
        eprintln!("queued native operations: {operations:?}");
        for operation in operations { native.apply(operation); }
    }
}

struct AppHandle { window: WebviewWindow, state: ShellState }
impl AppHandle {
    fn state<T>(&self) -> &ShellState { &self.state }
    fn emit(&self, _: &str, _: bool) -> Result<(), String> { Ok(()) }
}
fn window(app: &AppHandle) -> Result<WebviewWindow, String> { Ok(app.window.clone()) }
fn hidden_flag(_: &AppHandle) -> Option<PathBuf> { None }
fn collapsed_size(_: &ShellState, geometry: Option<WindowSize>) -> Result<WindowSize, String> {
    Ok(geometry.unwrap_or(WindowSize { width: 56.0, height: 56.0 }))
}
fn clamp_axis(position: i32, start: i32, extent: u32, length: f64, scale: f64) -> i32 {
    position.clamp(start, (start + extent as i32 - (length * scale).round() as i32).max(start))
}
mod minimize { pub fn is_minimized(_: &super::AppHandle) -> bool { false } }

fn fixture(deferred: bool, position: PhysicalPosition) -> AppHandle {
    AppHandle { window: WebviewWindow(Rc::new(RefCell::new(Native {
        position, size: PhysicalSize::new(112, 112), pending: vec![], deferred,
        monitors: vec![Monitor { area: Area { position: PhysicalPosition::new(0, 50),
            size: PhysicalSize::new(2880, 1630) }, scale: 2.0 }], monitor: 0,
    }))), state: ShellState::default() }
}

#[test]
fn saved_drag_position_survives_deferred_native_startup() {
    let app = fixture(true, PhysicalPosition::new(1400, 850));
    let window = app.window.clone();
    shell_ready(app, Some(SavedPosition { x: 2600, y: 100 }), None).unwrap();
    window.settle();
    assert_eq!(window.outer_position().unwrap(), PhysicalPosition::new(2600, 100));
}

#[test]
fn fresh_startup_uses_the_right_top_target_after_native_operations_settle() {
    let app = fixture(true, PhysicalPosition::new(1400, 850));
    let window = app.window.clone();
    shell_ready(app, None, None).unwrap();
    window.settle();
    assert_eq!(window.outer_position().unwrap(), PhysicalPosition::new(2720, 98));
}

#[test]
fn an_old_offscreen_frame_cannot_replace_the_saved_startup_target() {
    let app = fixture(true, PhysicalPosition::new(-200, -200));
    let window = app.window.clone();
    shell_ready(app, Some(SavedPosition { x: 2600, y: 100 }), None).unwrap();
    window.settle();
    assert_eq!(window.outer_position().unwrap(), PhysicalPosition::new(2600, 100));
}

#[test]
fn synchronous_setters_are_a_control_for_the_delayed_native_regression() {
    let app = fixture(false, PhysicalPosition::new(1400, 850));
    let window = app.window.clone();
    shell_ready(app, Some(SavedPosition { x: 2600, y: 100 }), None).unwrap();
    window.settle();
    assert_eq!(window.outer_position().unwrap(), PhysicalPosition::new(2600, 100));
}

#[test]
fn a_saved_anchor_on_a_unique_one_x_display_ignores_the_initial_two_x_scale() {
    let app = fixture(true, PhysicalPosition::new(1400, 850));
    let window = app.window.clone();
    window.0.borrow_mut().monitors.push(Monitor { area: Area {
        position: PhysicalPosition::new(-1920, 30), size: PhysicalSize::new(1920, 1050),
    }, scale: 1.0 });
    shell_ready(app, Some(SavedPosition { x: -1000, y: 100 }), None).unwrap();
    window.settle();
    assert_eq!(window.outer_position().unwrap(), PhysicalPosition::new(-1000, 100));
    assert_eq!(window.outer_size().unwrap().width, 56);
}

thread_local! {
    static LOGIN: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static ORDERED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
fn login_launch() -> bool { LOGIN.get() }
mod login_window {
    pub fn show(_: &super::WebviewWindow) -> Result<(), String> {
        super::ORDERED.set(super::ORDERED.get()+1);
        Ok(())
    }
}
#[test]
fn login_launch_orders_only_the_collapsed_window_without_activation() {
    LOGIN.set(true);
    let app = fixture(true, PhysicalPosition::new(1400, 850));
    let window = app.window.clone();
    shell_ready(app, None, None).unwrap();
    window.settle();
    assert_eq!(window.outer_size().unwrap().width, 112);
    assert_eq!(ORDERED.get(), 1);
    LOGIN.set(false);
}
