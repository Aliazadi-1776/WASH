//! Exercise the actual Node CLI in a native host PTY / Windows ConPTY.
use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

fn leader(writer: &mut dyn Write) -> std::io::Result<()> {
    // Use the F12 prefix on native Node/Windows, whose console input drops NUL.
    // Windows Terminal reports function keys through win32-input-mode.
    // https://github.com/microsoft/terminal/blob/main/doc/specs/%234999%20-%20Improved%20keyboard%20handling%20in%20Conpty.md
    #[cfg(windows)]
    let keys = b"\x1b[123;88;0;1;0;1_\x1b[123;88;0;0;0;1_".as_slice();
    #[cfg(not(windows))]
    let keys = b"\0".as_slice();
    writer.write_all(keys)?;
    writer.flush()
}

fn escape(writer: &mut dyn Write) -> std::io::Result<()> {
    // A lone ESC in a ConPTY pipe is ambiguous until another sequence arrives.
    // Send the actual Escape key event, as Windows Terminal does.
    #[cfg(windows)]
    let keys = b"\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_".as_slice();
    #[cfg(not(windows))]
    let keys = b"\x1b".as_slice();
    writer.write_all(keys)?;
    writer.flush()
}

fn until(
    receiver: &Receiver<Vec<u8>>,
    writer: &mut dyn Write,
    needle: &[u8],
) -> Result<Vec<u8>, String> {
    let deadline = Instant::now() + Duration::from_secs(15);
    let mut output = Vec::new();
    while Instant::now() < deadline {
        if let Ok(data) = receiver.recv_timeout(Duration::from_millis(50)) {
            let scan_from = output.len().saturating_sub(3);
            output.extend(data);
            // A real host terminal answers CPR. ConPTY uses it before starting
            // the attached program when inheriting the host cursor position.
            for query in output[scan_from..].windows(4) {
                if query == b"\x1b[6n" {
                    writer.write_all(b"\x1b[1;1R").map_err(|e| e.to_string())?;
                    writer.flush().map_err(|e| e.to_string())?;
                }
            }
            if output.windows(needle.len()).any(|w| w == needle) {
                return Ok(output);
            }
            if output.len() > 1_048_576 {
                return Err("Host PTY emitted too much output.".into());
            }
        }
    }
    Err(format!(
        "Host PTY never showed {:?}: {}",
        String::from_utf8_lossy(needle),
        String::from_utf8_lossy(&output[output.len().saturating_sub(3000)..])
    ))
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from(
        std::env::args()
            .nth(1)
            .ok_or("Pass the WASH source root.")?,
    );
    let private = std::env::temp_dir().join(format!("wash-host-smoke-{}", std::process::id()));
    std::fs::create_dir(&private)?;
    let pair = native_pty_system().openpty(PtySize {
        rows: 32,
        cols: 110,
        pixel_width: 0,
        pixel_height: 0,
    })?;
    let entry = std::env::var_os("WASH_TEST_ENTRY");
    let mut command = CommandBuilder::new(
        entry
            .clone()
            .unwrap_or_else(|| std::env::var("WASH_NODE").unwrap_or("node".into()).into()),
    );
    // portable-pty refreshes Windows PATH from the registry. Keep the runtime
    // selected by this shell (for example setup-node or a version manager).
    if let Some(path) = std::env::var_os("PATH") {
        command.env("PATH", path);
    }
    if entry.is_none() {
        command.args([root.join("scripts/launch.mjs")]);
    }
    command.cwd(&root);
    command.env("TERM", "xterm-256color");
    command.env("WASH_CONFIG_DIR", private.join("config"));
    let mut child = pair.slave.spawn_command(command)?;
    drop(pair.slave);
    let mut killer = child.clone_killer();
    let mut reader = pair.master.try_clone_reader()?;
    let mut writer = pair.master.take_writer()?;
    let (sender, receiver) = channel();
    std::thread::spawn(move || {
        let mut bytes = [0; 16_384];
        while let Ok(length) = reader.read(&mut bytes) {
            if length == 0 || sender.send(bytes[..length].to_vec()).is_err() {
                break;
            }
        }
    });
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        until(&receiver, &mut writer, b"Connect to a server")?;
        leader(&mut writer)?;
        // The native renderer patches unchanged cells, so use the new prefix
        // label instead of expecting a repainted sentence from the previous UI.
        until(&receiver, &mut writer, b"F Files")?;
        writer.write_all(b"h")?;
        until(&receiver, &mut writer, b"Alt+Arrow")?;
        escape(&mut writer)?;
        until(&receiver, &mut writer, b"Connect to a server")?;
        pair.master.resize(PtySize {
            rows: 28,
            cols: 90,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        std::thread::sleep(Duration::from_millis(200));
        leader(&mut writer)?;
        until(&receiver, &mut writer, b"F Files")?;
        writer.write_all(b"q")?;
        until(&receiver, &mut writer, b"\x1b[?1049l")?;
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            if let Some(status) = child.try_wait()? {
                if !status.success() {
                    return Err(format!("CLI exited with {status:?}").into());
                }
                break;
            }
            if Instant::now() > deadline {
                return Err("CLI did not exit after Quit.".into());
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = killer.kill();
        let _ = child.wait();
    }
    drop(writer);
    drop(pair.master);
    let _ = std::fs::remove_dir_all(private);
    result?;
    println!(
        "PASS: native host PTY startup, keyboard help, resize, quit, alternate screen restoration"
    );
    Ok(())
}
