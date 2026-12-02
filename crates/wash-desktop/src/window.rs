//! WASH owns this GTK window. VTE hosts the existing real OpenTUI application.
use gtk::{gdk, gio, glib, pango, prelude::*};
use std::{cell::Cell, path::PathBuf, rc::Rc};
use vte::prelude::*;

const APP_ID: &str = "io.github.aliazadi1776.Wash";

pub fn run() -> glib::ExitCode {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--root")) {
        eprintln!("Use wash-app to open the WASH desktop application.");
        return glib::ExitCode::FAILURE;
    }
    let Some(root) = args.next().map(PathBuf::from) else {
        return glib::ExitCode::FAILURE;
    };
    let mut forwarded: Vec<_> = args.collect();
    if forwarded.first().is_some_and(|arg| arg == "--") {
        forwarded.remove(0);
    }
    let report = if forwarded
        .first()
        .is_some_and(|arg| arg == "--desktop-check")
    {
        if forwarded.len() != 2 {
            return glib::ExitCode::FAILURE;
        }
        let report = PathBuf::from(forwarded.remove(1));
        forwarded.clear();
        Some(report)
    } else {
        None
    };
    let config = report.as_ref().map(|_| {
        std::env::temp_dir().join(format!(
            "wash-desktop-qa-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ))
    });
    if let Some(config) = &config {
        use std::os::unix::fs::DirBuilderExt;
        if std::fs::DirBuilder::new()
            .mode(0o700)
            .create(config)
            .is_err()
        {
            return glib::ExitCode::FAILURE;
        }
    }
    let mut command = vec![root.join("bin/wash-ssh").into_os_string()];
    command.extend(forwarded);
    let command: Result<Vec<_>, _> = command.into_iter().map(|arg| arg.into_string()).collect();
    let Ok(command) = command else {
        eprintln!("WASH requires UTF-8 application paths and arguments.");
        return glib::ExitCode::FAILURE;
    };
    glib::set_application_name("WASH");
    glib::set_prgname(Some("wash-window"));
    let app = gtk::Application::builder()
        .application_id(APP_ID)
        .flags(gio::ApplicationFlags::NON_UNIQUE)
        .build();
    let private = config.clone();
    app.connect_activate(move |app| open(app, &root, &command, report.clone(), private.as_deref()));
    let result = app.run_with_args(&["wash-window"]);
    if let Some(config) = config {
        let _ = std::fs::remove_dir_all(config);
    }
    result
}

fn open(
    app: &gtk::Application,
    root: &std::path::Path,
    command: &[String],
    report: Option<PathBuf>,
    config: Option<&std::path::Path>,
) {
    if let Some(settings) = gtk::Settings::default() {
        settings.set_property("gtk-application-prefer-dark-theme", true);
    }
    let css = gtk::CssProvider::new();
    css.load_from_data(".wash-window {background:#0b0d10;color:#e7ebef;} .wash-window headerbar {background:#111820;color:#e7ebef;box-shadow:none;border-bottom:1px solid #2a3845;min-height:36px;} .wash-terminal {padding:4px;}");
    if let Some(display) = gdk::Display::default() {
        gtk::style_context_add_provider_for_display(
            &display,
            &css,
            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
    }
    let window = gtk::ApplicationWindow::builder()
        .application(app)
        .title("WASH")
        .icon_name("wash-ssh")
        .default_width(1180)
        .default_height(780)
        .build();
    window.add_css_class("wash-window");
    let title = gtk::Box::new(gtk::Orientation::Horizontal, 8);
    let icon = gtk::Image::from_file(root.join("assets/wash-32.png"));
    icon.set_pixel_size(22);
    title.append(&icon);
    title.append(&gtk::Label::new(Some("WASH")));
    let header = gtk::HeaderBar::builder()
        .title_widget(&title)
        .show_title_buttons(true)
        .build();
    window.set_titlebar(Some(&header));
    let terminal = vte::Terminal::new();
    terminal.add_css_class("wash-terminal");
    terminal.set_hexpand(true);
    terminal.set_vexpand(true);
    terminal.set_font(Some(&pango::FontDescription::from_string("Monospace 11")));
    terminal.set_color_background(&gdk::RGBA::parse("#0b0d10").expect("valid background"));
    terminal.set_color_foreground(&gdk::RGBA::parse("#e7ebef").expect("valid foreground"));
    terminal.set_scrollback_lines(2000);
    terminal.set_audible_bell(false);
    terminal.set_scroll_on_keystroke(true);
    window.set_child(Some(&terminal));
    add_shortcuts(&terminal);
    let pid = Rc::new(Cell::new(0i32));
    let closing = Rc::new(Cell::new(false));
    let clipboard = crate::clipboard::Clipboard::start().ok();
    let clipboard_path = clipboard.as_ref().map(|bridge| bridge.path.clone());
    if let Some(report) = report {
        crate::diagnostics::attach(&window, &terminal, report);
    }
    let weak = window.downgrade();
    let child = pid.clone();
    terminal.connect_child_exited(move |_, _| {
        child.set(0);
        if let Some(window) = weak.upgrade() {
            window.close();
        }
    });
    let child = pid.clone();
    let term = terminal.downgrade();
    window.connect_close_request(move |_| {
        let _keep_clipboard_alive = &clipboard;
        if child.get() == 0 {
            return glib::Propagation::Proceed;
        }
        if !closing.replace(true) {
            if let Some(terminal) = term.upgrade() {
                terminal.feed_child(b"\x1b[24~q");
            }
            let child = child.clone();
            glib::timeout_add_local_once(std::time::Duration::from_secs(2), move || {
                if child.get() > 0 {
                    // SAFETY: this PID is the VTE-owned direct child; the child
                    // exit callback clears it before normal window destruction.
                    unsafe {
                        libc::kill(child.get(), libc::SIGHUP);
                    }
                }
            });
        }
        glib::Propagation::Stop
    });
    let argv: Vec<_> = command.iter().map(String::as_str).collect();
    let cwd = std::env::current_dir().ok();
    let weak = window.downgrade();
    let mut env = vec!["COLORTERM=truecolor".to_owned()];
    if let Some(path) = clipboard_path {
        env.push(format!("WASH_DESKTOP_CLIPBOARD={}", path.display()));
    }
    if let Some(config) = config {
        env.push(format!("WASH_CONFIG_DIR={}", config.display()));
    }
    let env: Vec<_> = env.iter().map(String::as_str).collect();
    terminal.spawn_async(
        vte::PtyFlags::DEFAULT,
        cwd.as_deref().and_then(|p| p.to_str()),
        &argv,
        &env,
        glib::SpawnFlags::DEFAULT,
        || {},
        10000,
        None::<&gio::Cancellable>,
        move |result| match result {
            Ok(child) => pid.set(child.0),
            Err(error) => {
                if let Some(window) = weak.upgrade() {
                    let box_ = gtk::Box::new(gtk::Orientation::Vertical, 16);
                    box_.set_margin_top(32);
                    box_.set_margin_bottom(32);
                    box_.set_margin_start(32);
                    box_.set_margin_end(32);
                    let message =
                        gtk::Label::new(Some(&format!("WASH could not start\n\n{error}")));
                    message.set_wrap(true);
                    message.set_selectable(true);
                    box_.append(&message);
                    window.set_child(Some(&box_));
                }
            }
        },
    );
    window.present();
    terminal.grab_focus();
}

fn add_shortcuts(terminal: &vte::Terminal) {
    let keys = gtk::EventControllerKey::new();
    keys.set_propagation_phase(gtk::PropagationPhase::Capture);
    let weak = terminal.downgrade();
    keys.connect_key_pressed(move |_, key, _, state| {
        let Some(terminal) = weak.upgrade() else {
            return glib::Propagation::Proceed;
        };
        if state.contains(gdk::ModifierType::CONTROL_MASK | gdk::ModifierType::SHIFT_MASK) {
            if key == gdk::Key::C || key == gdk::Key::c {
                if terminal.has_selection() {
                    terminal.copy_clipboard_format(vte::Format::Text);
                } else {
                    terminal.feed_child(b"\x1b[24~c");
                }
                return glib::Propagation::Stop;
            }
            if key == gdk::Key::V || key == gdk::Key::v {
                terminal.paste_clipboard();
                return glib::Propagation::Stop;
            }
        }
        glib::Propagation::Proceed
    });
    terminal.add_controller(keys);
}
