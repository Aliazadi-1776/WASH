//! Opt-in desktop smoke test: private configuration, real VTE/OpenTUI and clipboard.
use gtk::{glib, prelude::*};
use serde_json::json;
use std::{
    cell::{Cell, RefCell},
    path::PathBuf,
    rc::Rc,
    time::{Duration, Instant},
};
use vte::prelude::*;

pub fn attach(window: &gtk::ApplicationWindow, terminal: &vte::Terminal, report: PathBuf) {
    let stage = Rc::new(Cell::new(0));
    let copy = Rc::new(Cell::new(false));
    let result = Rc::new(RefCell::new(None));
    let baseline = Rc::new(Cell::new((0, 0)));
    let began = Instant::now();
    let outcome = result.clone();
    let progress = stage.clone();
    let file = report.clone();
    terminal.connect_child_exited(move |_, status| {
        let value = outcome.borrow_mut().take().unwrap_or_else(|| json!({"error":"UI exited before the desktop check completed","stage":progress.get()}));
        let mut value = value;
        value["normalExit"] = json!(status == 0);
        value["passed"] = json!(status == 0 && value.get("error").is_none());
        let _ = std::fs::write(&file, value.to_string());
    });
    let weak_window = window.downgrade();
    let weak_terminal = terminal.downgrade();
    glib::timeout_add_local(Duration::from_millis(100), move || {
        let (Some(window), Some(terminal)) = (weak_window.upgrade(), weak_terminal.upgrade())
        else {
            return glib::ControlFlow::Break;
        };
        let text = terminal.text_format(vte::Format::Text).unwrap_or_default();
        if began.elapsed() > Duration::from_secs(25) {
            let failure = json!({"passed":false,"error":"Desktop UI timeout","stage":stage.get(),"screen":text.as_str()});
            let _ = std::fs::write(&report, failure.to_string());
            *result.borrow_mut() = Some(failure);
            window.close();
            return glib::ControlFlow::Break;
        }
        match stage.get() {
            0 if text.contains("Connect to a server") => {
                if let Some(path) = std::env::var_os("WASH_DESKTOP_CAPTURE")
                    && let Err(error) = capture(&window, PathBuf::from(path))
                {
                    eprintln!("Desktop capture: {error}");
                }
                baseline.set((terminal.column_count(), terminal.row_count()));
                window.set_default_size(980, 660);
                stage.set(1);
            }
            1 if baseline.get() != (terminal.column_count(), terminal.row_count()) => {
                terminal.feed_child(b"\x1b[24~h");
                stage.set(2);
            }
            2 if text.contains("WASH · Keyboard") => {
                terminal.feed_child(b"\x1b");
                stage.set(3);
            }
            3 if text.contains("Connect to a server") && !text.contains("WASH · Keyboard") => {
                terminal.clipboard().set_text("127.0.0.1");
                terminal.feed_child(b"\x1b[24~v");
                stage.set(4);
            }
            4 if text.contains("127.0.0.1") => {
                terminal.select_all();
                terminal.copy_clipboard_format(vte::Format::Text);
                let ready = copy.clone();
                let clipboard = terminal.clipboard();
                glib::MainContext::default().spawn_local(async move {
                    if let Ok(Some(value)) = clipboard.read_text_future().await {
                        ready.set(value.contains("127.0.0.1"));
                    }
                });
                terminal.unselect_all();
                stage.set(5);
            }
            5 if copy.get() => {
                *result.borrow_mut() = Some(json!({
                    "host":"wash-window", "pid":std::process::id(),
                    "appId":window.application().and_then(|app| app.application_id()).map(|s| s.to_string()),
                    "appName":glib::application_name().map(|s| s.to_string()), "title":window.title().map(|s| s.to_string()),
                    "realPty":terminal.pty().is_some(), "columns":terminal.column_count(),
                    "rows":terminal.row_count(), "resize":true, "keyboardHelp":true,
                    "clipboardPaste":true, "clipboardCopy":true,
                }));
                window.close();
                stage.set(6);
            }
            _ => {}
        }
        glib::ControlFlow::Continue
    });
}

fn capture(
    window: &gtk::ApplicationWindow,
    path: PathBuf,
) -> Result<(), Box<dyn std::error::Error>> {
    let paintable = gtk::WidgetPaintable::new(Some(window));
    let snapshot = gtk::Snapshot::new();
    paintable.snapshot(
        &snapshot,
        f64::from(window.width()),
        f64::from(window.height()),
    );
    let node = snapshot.to_node().ok_or("Window has not painted yet")?;
    let surface = window.surface().ok_or("No window surface")?;
    let renderer = gtk::gsk::Renderer::for_surface(&surface).ok_or("No window renderer")?;
    let texture = renderer.render_texture(&node, None);
    let saved = texture.save_to_png(path);
    renderer.unrealize();
    saved?;
    Ok(())
}
