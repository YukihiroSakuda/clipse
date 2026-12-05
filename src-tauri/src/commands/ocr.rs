use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::{command, Manager};

/// The instruction both engines get. Deliberately negative ("without
/// summarizing, completing, or altering") — a model handed a screenshot will
/// otherwise happily describe or fix the text instead of transcribing it.
const PROMPT: &str = "Transcribe exactly the text visible in this image, as-is, without summarizing, completing, or altering it.";

/// Sentinel `run_ocr` returns when `ocr.consented` is false. Matched verbatim by
/// the frontend (`src/lib/ipc.ts`), which turns it into the consent dialog and
/// retries once granted — so it must stay a stable, distinctive string rather
/// than prose that could be reworded. Not shown to the user as-is.
pub const CONSENT_REQUIRED: &str = "OCR_CONSENT_REQUIRED";

/// Records the user's answer to the OCR consent dialog and persists it.
///
/// A dedicated command rather than a `save_settings` round-trip because the
/// asker is an editor window, which doesn't hold the settings document — having
/// it read, mutate and write back the whole thing would let a stale copy from
/// before some other window's edit clobber unrelated settings.
#[command]
pub async fn set_ocr_consent(granted: bool, app: tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<crate::state::AppState>();
    let updated = {
        let mut guard = state.settings.lock().map_err(|_| "settings lock poisoned")?;
        guard.ocr.consented = granted;
        guard.clone()
    };
    crate::settings::persist(&app, &updated)
}

/// Which engine does the reading.
///
/// Both send the image to their provider, which is why consent is checked
/// before anything here runs. A local engine (`Windows.Media.Ocr`) was built
/// and measured against these: its Japanese was good, but Latin text inside
/// Japanese came back mangled past the point of being useful, so it was
/// removed rather than shipped as a quietly worse option. `git log` has it.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Engine {
    /// `codex exec --image <path> <prompt>` — takes the image as a flag.
    Codex,
    /// `claude -p <prompt>` — Claude Code has **no image flag**, so the image
    /// is handed over by path in the prompt and read with the `Read` tool
    /// (allowlisted below, and the working directory is set to the image's own
    /// folder so no `--add-dir` grant is needed).
    Claude,
}

impl Engine {
    /// The executable to find.
    fn program(self) -> &'static str {
        match self {
            Engine::Codex => "codex",
            Engine::Claude => "claude",
        }
    }

    /// How the engine is named to the user in an error.
    fn label(self) -> &'static str {
        match self {
            Engine::Codex => "codex",
            Engine::Claude => "claude",
        }
    }

    /// How the engine is named in the Settings engine list. Distinct from
    /// `label`, which is the command name an error message quotes.
    fn display_name(self) -> &'static str {
        match self {
            Engine::Codex => "Codex",
            Engine::Claude => "Claude Code",
        }
    }
}

/// Resolves a CLI name to an executable path by walking `PATH`.
///
/// Not just politeness on Windows: `std::process::Command` resolves a bare name
/// by appending `.exe` only — it never consults `PATHEXT`. Both of these CLIs
/// are commonly npm-installed, which ships `claude.cmd` / `codex.cmd` and no
/// `.exe` at all, so `Command::new("claude")` fails with "program not found" on
/// a machine where `claude` works fine in any shell. Resolving to the full
/// `.cmd` path fixes it: since Rust 1.77 `Command` runs a `.cmd`/`.bat` target
/// through `cmd.exe` itself, with correct argument escaping.
fn resolve(program: &str) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let exts: Vec<String> = std::env::var("PATHEXT")
        .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
        .split(';')
        .filter(|e| !e.is_empty())
        .map(|e| e.to_ascii_lowercase())
        .collect();
    #[cfg(not(target_os = "windows"))]
    let exts: Vec<String> = vec![String::new()];

    let on_path = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default();

    for dir in on_path.into_iter().chain(well_known_dirs()) {
        for ext in &exts {
            let candidate = dir.join(format!("{program}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// The directories a user-level CLI install lands in, searched after `PATH`.
///
/// `PATH` is a hint here, not the authority, for two independent reasons.
///
/// Clipse is **resident**: a process keeps the environment it was started
/// with, so a CLI installed while the tray icon is running stays invisible to
/// a `PATH` walk until the app is restarted — and being told to restart the
/// app right after installing something is exactly the friction this avoids.
///
/// And neither installer actually promises to put its directory on `PATH`.
/// Claude Code's setup page tells a user whose shell cannot find `claude` to
/// go and fix their `PATH` by hand, which means a successful install with no
/// `PATH` entry is a case its own documentation expects. Looking in the place
/// the file is known to be costs two `stat` calls and covers it.
///
/// The two locations, both per-user and neither needing administrator rights:
///   - `%USERPROFILE%\.local\bin` — where the native installers put the
///     binary. Claude Code's documented uninstall step removes
///     `%USERPROFILE%\.local\bin\claude.exe`, which is the only place its
///     docs state the path at all.
///   - `%APPDATA%\npm` — npm's global prefix on Windows, where a
///     `npm install -g` lands `claude.cmd` / `codex.cmd`.
fn well_known_dirs() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let mut dirs = Vec::new();
        if let Some(home) = std::env::var_os("USERPROFILE") {
            dirs.push(PathBuf::from(home).join(".local").join("bin"));
        }
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("npm"));
        }
        dirs
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var_os("HOME")
            .map(|home| vec![PathBuf::from(home).join(".local").join("bin")])
            .unwrap_or_default()
    }
}

/// Picks the engine to run from the `ocr.engine` setting, resolving a CLI
/// engine to a real executable and an in-process one to `None`. "auto" tries
/// Codex first, so installs that predate Claude Code support keep the engine
/// they were already using.
fn pick(preference: &str) -> Result<(Engine, PathBuf), String> {
    let candidates: &[Engine] = match preference {
        "codex" => &[Engine::Codex],
        "claude" => &[Engine::Claude],
        // Anything else, including a stale `"windows"` left in `settings.json`
        // by the local engine that used to be offered here.
        _ => &[Engine::Codex, Engine::Claude],
    };

    for &engine in candidates {
        if let Some(path) = resolve(engine.program()) {
            return Ok((engine, path));
        }
    }

    // Points at the one screen that can fix this without the user going to
    // find a download page. The restart caveat survives `well_known_dirs`
    // because that only covers the default locations: an install somewhere
    // custom still reaches us through `PATH`, which a resident process cannot
    // see change.
    const WHERE: &str = "Settings → OCR shows the install command for each CLI and has a \
Recheck button. A CLI installed outside its default location is found only through PATH, \
which means restarting Clipse.";

    Err(match candidates {
        [only] => format!(
            "The `{}` command was not found. Install it, or pick the other OCR engine in Settings. {WHERE}",
            only.label()
        ),
        _ => format!(
            "No OCR engine found. Install the Claude Code CLI (`claude`) or the Codex CLI (`codex`). {WHERE}"
        ),
    })
}

/// One CLI engine's availability, as the Settings window shows it.
///
/// `path` is both the answer and the evidence: a user who installed a CLI and
/// is still told it is missing can see which file Clipse actually found, and a
/// user with two installs can see which one wins.
#[derive(serde::Serialize)]
pub struct EngineStatus {
    /// Matches the `ocr.engine` setting value, so the UI can tie a row to the
    /// dropdown entry that selects it.
    pub id: &'static str,
    pub name: &'static str,
    /// The command name, which is what the install docs and PATH talk about.
    pub command: &'static str,
    /// Absolute path to the executable, or `None` when nothing was found.
    pub path: Option<String>,
}

/// Looks for each engine and reports where it was found.
///
/// On a blocking thread because `resolve` stats every `PATH` entry, and a
/// corporate `PATH` can hold a disconnected network drive whose `is_file`
/// blocks for seconds. The capture paths run on the async-runtime workers.
#[command]
pub async fn ocr_engine_status() -> Result<Vec<EngineStatus>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        [Engine::Claude, Engine::Codex]
            .into_iter()
            .map(|engine| {
                let command = engine.program();
                EngineStatus {
                    // The `ocr.engine` value that selects this engine, which is
                    // also its command name — they have never differed.
                    id: command,
                    name: engine.display_name(),
                    command,
                    path: resolve(command).map(|p| p.to_string_lossy().into_owned()),
                }
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Runs OCR on the given base64-encoded PNG image by shelling out to the
/// configured CLI, and returns its stdout text.
///
/// The child process is spawned on a blocking thread: an agentic CLI takes
/// seconds to tens of seconds to answer, and blocking an async-runtime worker
/// for that long stalls unrelated work (capture paths run on those threads).
#[command]
pub async fn run_ocr(image_base64: String, app: tauri::AppHandle) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    let settings = crate::settings::current(&app);

    // Checked first, before the image is decoded, written to disk, or handed
    // to anything: OCR is the only path in Clipse that sends capture content
    // off the machine, so consent is enforced at the point of transmission
    // rather than trusted to the caller. The frontend asks and then retries,
    // but a window that skipped the dialog gets refused here rather than
    // leaking.
    if !settings.ocr.consented {
        return Err(CONSENT_REQUIRED.to_string());
    }

    let (engine, exe) = pick(&settings.ocr.engine)?;
    let bytes = STANDARD.decode(&image_base64).map_err(|e| e.to_string())?;

    // Own subdirectory rather than the temp root: it becomes the child's
    // working directory, and pointing an agentic CLI at all of %TEMP% makes it
    // scan a directory full of unrelated junk for project context.
    let dir = app
        .path()
        .temp_dir()
        .map_err(|e| e.to_string())?
        .join("clipse-ocr");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    // Unique per call — a fixed name let two editors running OCR at once
    // overwrite each other's image, and each run is now long enough to overlap.
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let name = format!(
        "ocr-{}-{}.png",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    );
    let image_path = dir.join(&name);
    std::fs::write(&image_path, &bytes).map_err(|e| e.to_string())?;

    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new(&exe);
        match engine {
            Engine::Codex => {
                cmd.args(["exec", "--image", &image_path.to_string_lossy(), PROMPT]);
            }
            Engine::Claude => {
                cmd.args([
                    "-p",
                    // Without the allowlist the Read call needs an interactive
                    // approval that `-p` can never collect, and the run fails.
                    "--allowedTools",
                    "Read",
                    "--output-format",
                    "text",
                    &format!(
                        "Read the image file {name} in the current directory. {PROMPT} \
                         Output only the transcribed text, with no preamble or commentary."
                    ),
                ]);
            }
        }
        cmd.current_dir(&dir)
            // Null, not inherited: a CLI that reads stdin for extra input would
            // otherwise wait forever on a handle nothing is ever going to write.
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // Clipse is a GUI app with no console, so spawning a `.cmd` (i.e.
        // cmd.exe) pops a console window on screen for the whole run.
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let output = cmd.output();
        let _ = std::fs::remove_file(&image_path);
        output
    })
    .await
    .map_err(|e| e.to_string())?;

    let output = result.map_err(|e| format!("Failed to run the {} CLI: {}", engine.label(), e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let detail = if detail.is_empty() {
            String::from_utf8_lossy(&output.stdout).trim().to_string()
        } else {
            detail.to_string()
        };
        crate::diag::log(&format!(
            "ocr: {} exited with {}",
            engine.label(),
            output.status
        ));
        return Err(format!("{} CLI error: {}", engine.label(), detail));
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(text)
}
