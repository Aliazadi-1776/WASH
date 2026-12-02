#[cfg(target_os = "linux")]
mod clipboard;
#[cfg(target_os = "linux")]
mod diagnostics;
#[cfg(target_os = "linux")]
mod window;

#[cfg(target_os = "linux")]
fn main() -> gtk::glib::ExitCode {
    window::run()
}

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("Use the native wash-app.exe launcher on Windows.");
    std::process::exit(1);
}
