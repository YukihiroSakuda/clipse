//! Minimal file diagnostics for field reports (release builds included).
//!
//! Capture problems reported from user machines — VDI/display-topology issues
//! especially — are impossible to confirm from a debug build's `eprintln!`
//! output, which users never see. This logs the handful of load-bearing
//! decisions (monitor enumeration at capture time, overlay-pool path taken,
//! DXGI invalidation/kill-switch events) to `clipse.log` in the app data dir,
//! so an affected user can just send that file.
//!
//! Deliberately scoped to geometry and code-path decisions only — no window
//! titles, no image data — so the log is safe to hand over from corporate
//! machines.

use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;

use parking_lot::Mutex;

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
static LOG_LOCK: Mutex<()> = Mutex::new(());

/// Rotation threshold: one PrintScreen writes a couple of short lines, so 1 MB
/// is months of heavy use; the single `.1` backup bounds total disk use at ~2 MB.
const MAX_LOG_BYTES: u64 = 1_000_000;

/// Resolves the log file path once at startup. Before this runs (or if the app
/// data dir is unavailable), `log` falls back to stderr — never a hard error.
pub fn init(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = LOG_PATH.set(dir.join("clipse.log"));
    }
}

/// Lets a frontend window write one line into the same log the backend uses.
///
/// The overlay is the reason this exists: it is a transparent full-screen window,
/// so anything that stops it from painting leaves the user looking at an
/// unchanged desktop that silently swallows clicks — indistinguishable from "the
/// hotkey did nothing". Its own `console.error` goes to a WebView2 devtools
/// console nobody sees, so failures there have to reach `clipse.log` to be
/// diagnosable at all. Prefixed with the calling window's label.
#[tauri::command]
pub async fn log_diag(window: tauri::WebviewWindow, message: String) -> Result<(), String> {
    // Bounded so a frontend loop can't flood the log with one enormous line.
    let msg: String = message.chars().take(300).collect();
    log(&format!("[{}] {msg}", window.label()));
    Ok(())
}

/// Shows `clipse.log` in the file manager, selected.
///
/// This exists because the rest of this module is pointless without it: the log
/// is written so that "an affected user can just send that file", and until
/// now nothing in the UI said where it was — a capture bug got triaged by
/// asking the user to find a path under `%APPDATA%` they had never been told.
/// Settings → Diagnostics is the way there.
///
/// The file is *selected* rather than the folder merely opened, since the app
/// data directory also holds `settings.json` and the capture folder, and the
/// one file worth sending should not have to be picked out of them. Falls back
/// to opening the directory when the log does not exist yet (a session in which
/// nothing has been logged).
#[tauri::command]
pub async fn open_log_folder(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;

    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = LOG_PATH.get().filter(|p| p.is_file());

    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        match file {
            // One token, comma included — `explorer` parses `/select,<path>` as
            // a single argument and ignores a split one.
            Some(p) => cmd.arg(format!("/select,{}", p.display())),
            None => cmd.arg(&dir),
        };
        // `explorer` exits non-zero even when it succeeded, so only the spawn
        // itself is checked.
        cmd.spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let target = file.map(|p| p.to_path_buf()).unwrap_or(dir);
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Appends one timestamped line to the diagnostics log, rotating to
/// `clipse.log.1` when the file exceeds `MAX_LOG_BYTES`. Best-effort: any I/O
/// failure is swallowed — diagnostics must never break the capture path.
pub fn log(msg: &str) {
    #[cfg(debug_assertions)]
    eprintln!("[diag] {msg}");

    let Some(path) = LOG_PATH.get() else { return };
    let _guard = LOG_LOCK.lock();
    if std::fs::metadata(path).map(|m| m.len() > MAX_LOG_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(path, path.with_extension("log.1"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}
