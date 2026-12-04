use std::io::Cursor;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{command, Emitter, Manager};

use crate::settings::{self, AppSettings};

#[derive(Serialize)]
pub struct CaptureEntry {
    pub path: String,
    pub filename: String,
    pub created_at: u64,
    /// Cache file name of this capture's thumbnail, or `None` when it has not
    /// been generated yet. Deliberately a reference rather than the bytes —
    /// see `list_captures` for what carrying them inline cost.
    pub thumb: Option<String>,
    pub width: u32,
    pub height: u32,
    pub file_type: String, // "image" | "video"
    pub favorite: bool,
}

/// Extensions the gallery recognizes.
const IMAGE_EXTS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];
const VIDEO_EXTS: [&str; 1] = ["mp4"];

/// Resolves the capture directory from settings (custom save dir) or the
/// default `<app_data>/captures`, creating it if needed.
pub(crate) fn captures_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let settings = settings::current(app);
    let dir = match settings.save_dir {
        Some(ref d) if !d.trim().is_empty() => PathBuf::from(d),
        _ => app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("captures"),
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Bump to invalidate every cached thumbnail (e.g. when the render size/filter changes).
const THUMB_VERSION: u32 = 1;
const THUMB_MAX: u32 = 440; // thumbnail bounding box (px); large enough for HiDPI cards

/// Directory holding generated thumbnails, kept out of the user's capture dir so
/// it never pollutes a custom save location.
pub(crate) fn thumb_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("thumbnails");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Cache filename keyed by source path + mtime + size (+ version), so any edit to
/// the source — or a thumbnail format change — produces a fresh key automatically.
fn thumb_key(path: &Path, mtime: u64, size: u64) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    THUMB_VERSION.hash(&mut h);
    path.hash(&mut h);
    mtime.hash(&mut h);
    size.hash(&mut h);
    format!("{:016x}.png", h.finish())
}

/// Where a capture's thumbnail would be cached, if one has already been
/// generated — the same key `list_captures` writes under, so this can only hit
/// a file the gallery itself produced. Returns `None` when the source is gone
/// or the cache dir is unavailable; the caller still has to handle the file not
/// existing, since nothing guarantees the gallery has listed this capture yet.
pub(crate) fn cached_thumb_path(app: &tauri::AppHandle, path: &Path) -> Option<PathBuf> {
    let cache_dir = thumb_cache_dir(app).ok()?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();

    // Videos are keyed by stem: their thumbnail is the first frame, written once
    // at record time rather than derived from the file's bytes.
    if VIDEO_EXTS.contains(&ext.as_str()) {
        let stem = path.file_stem()?.to_str()?;
        return Some(cache_dir.join(format!("{}_thumb.png", stem)));
    }

    let meta = std::fs::metadata(path).ok()?;
    let modified = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    Some(cache_dir.join(thumb_key(path, modified, meta.len())))
}

/// Deletes thumbnail cache files that no longer match a current capture (orphans
/// left behind after the source image was deleted or edited). Best-effort: any
/// error is ignored so cleanup never blocks startup. Skips pruning entirely if the
/// capture dir can't be read, to avoid wiping the cache on a transient error.
pub(crate) fn prune_thumb_cache(app: &tauri::AppHandle) {
    let (Ok(dir), Ok(cache_dir)) = (captures_dir(app), thumb_cache_dir(app)) else {
        return;
    };
    let Ok(read) = std::fs::read_dir(&dir) else {
        return;
    };

    // Cache filenames still referenced by existing captures.
    let mut valid: std::collections::HashSet<String> = std::collections::HashSet::new();
    for entry in read.flatten() {
        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();
        if IMAGE_EXTS.contains(&ext.as_str()) {
            if let Ok(meta) = entry.metadata() {
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                valid.insert(thumb_key(&path, modified, meta.len()));
            }
        } else if VIDEO_EXTS.contains(&ext.as_str()) {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                valid.insert(format!("{}_thumb.png", stem));
            }
        }
    }

    // Remove every cache file not in the valid set.
    if let Ok(cache_read) = std::fs::read_dir(&cache_dir) {
        for entry in cache_read.flatten() {
            let name = entry.file_name();
            if !valid.contains(name.to_string_lossy().as_ref()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// Expands filename tokens ({ts}, {date}, {time}) and appends the extension.
pub(crate) fn format_filename(pattern: &str, ext: &str) -> String {
    use chrono::Local;
    let now = Local::now();
    let base = pattern
        .replace("{ts}", &now.timestamp().to_string())
        .replace("{date}", &now.format("%y%m%d").to_string())
        .replace("{time}", &now.format("%H%M%S").to_string());
    let base = if base.trim().is_empty() {
        format!("clipse_{}", now.timestamp())
    } else {
        base
    };
    format!("{base}.{ext}")
}

/// Ensures the path is unique within its directory by appending _1, _2, ... if needed.
fn unique_path(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(filename)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "clipse".into());
    let ext = Path::new(filename)
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_else(|| "png".into());
    for i in 1.. {
        let p = dir.join(format!("{stem}_{i}.{ext}"));
        if !p.exists() {
            return p;
        }
    }
    unreachable!()
}

/// Re-encodes raw PNG bytes to the target extension. PNG passes through
/// borrowed (no copy); jpg re-encodes (dropping alpha) at the given quality.
fn encode_bytes_for_ext<'a>(
    raw: &'a [u8],
    ext: &str,
    jpeg_quality: u8,
) -> Result<std::borrow::Cow<'a, [u8]>, String> {
    match ext {
        "jpg" | "jpeg" => {
            let img = image::load_from_memory(raw).map_err(|e| e.to_string())?;
            let mut buf = Vec::new();
            let mut cursor = Cursor::new(&mut buf);
            let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(
                &mut cursor,
                jpeg_quality.clamp(1, 100),
            );
            enc.encode_image(&img.to_rgb8())
                .map_err(|e| e.to_string())?;
            drop(enc);
            drop(cursor);
            Ok(std::borrow::Cow::Owned(buf))
        }
        _ => Ok(std::borrow::Cow::Borrowed(raw)),
    }
}

/// Decodes an incoming base64 PNG and re-encodes it to the target extension.
fn encode_for_ext(b64_png: &str, ext: &str, jpeg_quality: u8) -> Result<Vec<u8>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let raw = STANDARD.decode(b64_png).map_err(|e| e.to_string())?;
    Ok(encode_bytes_for_ext(&raw, ext, jpeg_quality)?.into_owned())
}

/// Opens the captures directory in the system file explorer.
#[command]
pub fn open_captures_folder(app: tauri::AppHandle) -> Result<(), String> {
    let dir = captures_dir(&app)?;
    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "windows"))]
    std::process::Command::new("open")
        .arg(&dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Auto-saves raw PNG bytes to the captures directory using the configured
/// format and filename pattern. Returns the saved file path. This is the
/// capture pipeline's save path (`finish_capture_flow`) — no base64 involved.
pub(crate) fn auto_save_png(app: &tauri::AppHandle, png: &[u8]) -> Result<String, String> {
    let settings = settings::current(app);
    let ext = settings.ext();
    let dir = captures_dir(app)?;

    let filename = format_filename(&settings.filename_pattern, ext);
    let path = unique_path(&dir, &filename);

    let bytes = encode_bytes_for_ext(png, ext, settings.jpeg_quality)?;
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// Opens a save dialog and writes the image to the chosen path, encoding to the
/// extension the user picks. Returns the saved file path.
#[command]
pub async fn save_image(
    image_base64: String,
    suggested_name: Option<String>,
    app: tauri::AppHandle,
) -> Result<String, String> {
    use tauri_plugin_dialog::DialogExt;

    let settings = settings::current(&app);
    let default_ext = settings.ext();
    let name = suggested_name
        .unwrap_or_else(|| format_filename(&settings.filename_pattern, default_ext));

    let path = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter("PNG Image", &["png"])
        .add_filter("JPEG Image", &["jpg", "jpeg"])
        .blocking_save_file()
        .ok_or_else(|| "Save cancelled".to_string())?;

    let save_path = path.as_path().ok_or("Invalid path")?.to_path_buf();
    let ext = save_path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| default_ext.to_string());
    let bytes = encode_for_ext(&image_base64, &ext, settings.jpeg_quality)?;
    std::fs::write(&save_path, &bytes).map_err(|e| e.to_string())?;
    Ok(save_path.to_string_lossy().to_string())
}

/// Lists all captures in the auto-save directory, sorted newest-first.
///
/// **Metadata only.** This used to carry each capture's thumbnail inline, as a
/// base64 PNG in `thumbnail_base64`, which made the response grow linearly with
/// the history and never stop: measured on a mixed set of real captures, a
/// thumbnail is ~44 KB of PNG, so 1000 captures put ~58 MB of base64 on the IPC
/// wire — and, worse, a `data:` URL is not subject to `loading="lazy"`, so the
/// gallery decoded *every* thumbnail into a bitmap however few were on screen
/// (1000/1000 at 1000 captures, against the ~88 a viewport actually shows).
/// Since the gallery window is hidden rather than destroyed on close
/// (`lib.rs`'s `CloseRequested` handler), that memory was then held for the
/// rest of the session.
///
/// So the thumbnail is referenced, not carried: `thumb` is the cache file's
/// name, which the gallery turns into a `thumb://` URL (`lib.rs` serves that
/// scheme out of the cache dir). The browser then lazy-loads it like any other
/// image, and the response is metadata — ~0.2 MB at 1000 captures.
///
/// `thumb` is `None` for a capture whose thumbnail has not been generated yet.
/// Generation no longer happens inline either: it is spawned onto the rayon
/// pool and streamed back through `thumbnails-ready` (see
/// `spawn_thumbnail_generation`), because building them in a sequential loop
/// cost ~62 ms each — a minute of frozen gallery for a 1000-capture history on
/// the first run, or after `THUMB_VERSION` invalidates the cache.
#[command]
pub async fn list_captures(app: tauri::AppHandle) -> Result<Vec<CaptureEntry>, String> {
    let dir = captures_dir(&app)?;
    let cache_dir = thumb_cache_dir(&app)?;
    let favorites = load_favorites(&dir);
    let mut entries: Vec<CaptureEntry> = Vec::new();
    // Captures with no cached thumbnail yet, as (source, cache file name).
    let mut pending: Vec<(PathBuf, String)> = Vec::new();

    let read = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for entry in read.flatten() {
        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();
        let is_image = IMAGE_EXTS.contains(&ext.as_str());
        let is_video = VIDEO_EXTS.contains(&ext.as_str());
        if !is_image && !is_video {
            continue;
        }

        let meta = entry.metadata().map_err(|e| e.to_string())?;
        let created_at = meta
            .created()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let favorite = favorites.contains(&path.to_string_lossy().to_string());

        let capture_entry = if is_image {
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);

            // Header read, not a decode — this stays on the fast path.
            let (width, height) = match image::image_dimensions(&path) {
                Ok(d) => d,
                Err(_) => continue,
            };

            let key = thumb_key(&path, modified, meta.len());
            let thumb = if cache_dir.join(&key).is_file() {
                Some(key)
            } else {
                pending.push((path.clone(), key));
                None
            };

            CaptureEntry {
                path: path.to_string_lossy().to_string(),
                filename: path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                created_at,
                thumb,
                width,
                height,
                file_type: "image".into(),
                favorite,
            }
        } else {
            // Video: the first-frame thumbnail is written at record time, so
            // there is nothing to generate here — it is either there or it
            // isn't, and the gallery falls back to its film placeholder.
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
            let key = format!("{}_thumb.png", stem);
            let cache_path = cache_dir.join(&key);
            let (thumb, width, height) = if cache_path.is_file() {
                let (w, h) = image::image_dimensions(&cache_path).unwrap_or((0, 0));
                (Some(key), w, h)
            } else {
                (None, 0, 0)
            };

            CaptureEntry {
                path: path.to_string_lossy().to_string(),
                filename: path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                created_at,
                thumb,
                width,
                height,
                file_type: "video".into(),
                favorite,
            }
        };

        entries.push(capture_entry);
    }

    entries.sort_by(|a, b| b.created_at.cmp(&a.created_at));

    // Newest first here too: the gallery shows that end, so those are the
    // thumbnails worth having first.
    if !pending.is_empty() {
        let order: std::collections::HashMap<&str, usize> = entries
            .iter()
            .enumerate()
            .map(|(i, e)| (e.path.as_str(), i))
            .collect();
        pending.sort_by_key(|(p, _)| order.get(p.to_string_lossy().as_ref()).copied().unwrap_or(usize::MAX));
        spawn_thumbnail_generation(app.clone(), cache_dir, pending);
    }

    Ok(entries)
}

/// One finished thumbnail, as sent to the gallery in a `thumbnails-ready` batch.
#[derive(Clone, Serialize)]
pub struct ReadyThumb {
    /// The capture this belongs to, matching `CaptureEntry::path`.
    pub path: String,
    /// The cache file's name, i.e. what `CaptureEntry::thumb` would have held.
    pub thumb: String,
}

/// How long finished thumbnails are collected before a batch is emitted. One
/// event per thumbnail would be thousands of IPC messages on a cold cache; one
/// event at the end would make the gallery look frozen, which is the thing this
/// is here to fix. At ~62 ms per thumbnail across 4 cores, this lands roughly
/// ten at a time.
const THUMB_BATCH_MS: u64 = 150;

/// Builds the thumbnails `list_captures` found missing, in parallel, streaming
/// each batch to the gallery as it lands.
///
/// Two things about where this runs. It is **not** awaited by `list_captures`:
/// the gallery is already on screen by then and fills in as the batches arrive.
/// And the work is on the rayon pool rather than an async-runtime worker — a
/// cold 1000-capture cache is about a minute of solid CPU, and those are the
/// threads the capture paths run on (see CLAUDE.md on never blocking them).
fn spawn_thumbnail_generation(
    app: tauri::AppHandle,
    cache_dir: PathBuf,
    pending: Vec<(PathBuf, String)>,
) {
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    // The draining half parks on a channel for as long as the build takes, so it
    // gets a blocking thread of its own rather than an async-runtime worker.
    tauri::async_runtime::spawn_blocking(move || {
        let (tx, rx) = mpsc::channel::<ReadyThumb>();

        let build_dir = cache_dir.clone();
        rayon::spawn(move || {
            use rayon::prelude::*;
            pending.par_iter().for_each_with(tx, |tx, (src, key)| {
                if build_thumb_file(src, &build_dir, key).is_some() {
                    let _ = tx.send(ReadyThumb {
                        path: src.to_string_lossy().to_string(),
                        thumb: key.clone(),
                    });
                }
            });
        });

        // `rx` ends when every per-worker sender has dropped, i.e. when the
        // parallel build above is done — so this loop needs no other stop
        // condition and cannot outlive the work.
        let flush_every = Duration::from_millis(THUMB_BATCH_MS);
        let mut batch: Vec<ReadyThumb> = Vec::new();
        let mut last_flush = Instant::now();
        for ready in rx {
            batch.push(ready);
            if last_flush.elapsed() >= flush_every {
                let _ = app.emit("thumbnails-ready", std::mem::take(&mut batch));
                last_flush = Instant::now();
            }
        }
        if !batch.is_empty() {
            let _ = app.emit("thumbnails-ready", batch);
        }
    });
}

/// Renders one capture's thumbnail into the cache. Returns `None` on any
/// failure — an unreadable or truncated capture simply keeps its placeholder.
///
/// Written to a temp file and renamed, so a reader can never be handed a
/// half-written PNG: the gallery serves these over `thumb://` the moment it is
/// told they exist, and a torn file would show as a broken image that nothing
/// would retry. Two gallery opens racing on the same key both produce identical
/// bytes, so last-writer-wins is harmless.
fn build_thumb_file(src: &Path, cache_dir: &Path, key: &str) -> Option<()> {
    let bytes = std::fs::read(src).ok()?;
    let img = image::load_from_memory(&bytes).ok()?;
    let thumb = img.resize(THUMB_MAX, THUMB_MAX, image::imageops::FilterType::Lanczos3);
    let mut buf = Vec::new();
    thumb
        .write_to(&mut Cursor::new(&mut buf), image::ImageOutputFormat::Png)
        .ok()?;

    let tmp = cache_dir.join(format!("{}.{}.part", key, std::process::id()));
    std::fs::write(&tmp, &buf).ok()?;
    if std::fs::rename(&tmp, cache_dir.join(key)).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return None;
    }
    Some(())
}

// ===== The `thumb://` scheme =====
//
// Thumbnails are referenced by the gallery, not carried to it, so they need a
// URL the webview can fetch — and that URL is what makes `loading="lazy"` work,
// which is the whole point of not inlining them (see `list_captures`).
//
// A dedicated scheme rather than Tauri's `asset:` protocol: `asset:` would have
// to be scoped to the cache directory and would then serve *any* file under it,
// whereas this serves exactly one directory's PNGs and hands the webview no
// filesystem paths at all. It also needs no capability or fs scope entry; the
// only config it touches is the CSP's `img-src` in `tauri.conf.json`.

/// Rejects anything that is not a plain cache-file name.
///
/// The key crosses from the webview, so it is untrusted: a bare name is the
/// only accepted shape. Path separators, `..`, absolute paths, NT device paths
/// and anything not ending in `.png` are refused rather than normalized — the
/// keys this has to accept are `thumb_key`'s hex (`a1b2c3d4e5f60718.png`) and a
/// video's `<stem>_thumb.png`, and neither can contain a separator.
fn valid_thumb_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 260
        && key.ends_with(".png")
        && !key.contains('/')
        && !key.contains('\\')
        && !key.contains(':')
        && !key.contains('\0')
        && !key.split('.').any(|seg| seg.is_empty())
}

/// Serves one cached thumbnail for the `thumb://` scheme.
///
/// `uri_path` is the request URI's path, i.e. `/<key>`, percent-encoded —
/// a video's thumbnail is named after its capture, so the key can hold spaces
/// or non-ASCII and has to be decoded before it names a file.
pub fn serve_thumbnail(app: &tauri::AppHandle, uri_path: &str) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{Response, StatusCode};

    let fail = |code: StatusCode| {
        Response::builder()
            .status(code)
            .header("Access-Control-Allow-Origin", "*")
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()))
    };

    let raw = uri_path.trim_start_matches('/');
    let Ok(cache_dir) = thumb_cache_dir(app) else {
        return fail(StatusCode::INTERNAL_SERVER_ERROR);
    };

    // Both spellings are tried, decoded first. `http::Uri::path()` is defined to
    // hand back the *raw* path, so decoding is what turns `convertFileSrc`'s
    // `encodeURIComponent` back into a filename — a video thumbnail is named
    // after its capture, so the key can hold spaces or non-ASCII. But a webview
    // that has already decoded it would leave a literal `%` in a renamed
    // capture's name to be decoded a second time, into something else. Rather
    // than depend on which it is (the answer is WebView2's, and not checkable
    // from here), take whichever names a file that exists.
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .ok()
        .map(|s| s.into_owned());
    let candidates = [decoded.as_deref(), Some(raw)];

    let mut well_formed = false;
    let mut found: Option<Vec<u8>> = None;
    for key in candidates.into_iter().flatten() {
        if !valid_thumb_key(key) {
            continue;
        }
        well_formed = true;
        if let Ok(bytes) = std::fs::read(cache_dir.join(key)) {
            found = Some(bytes);
            break;
        }
    }
    if !well_formed {
        return fail(StatusCode::BAD_REQUEST);
    }
    // 404 rather than an error: a capture whose thumbnail is still being built
    // is the normal case, and the gallery re-requests it on `thumbnails-ready`.
    let Some(bytes) = found else {
        return fail(StatusCode::NOT_FOUND);
    };

    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", "image/png")
        // Keyed on content (path + mtime + size + THUMB_VERSION), so a given
        // key's bytes never change — the webview may keep it as long as it likes.
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("Access-Control-Allow-Origin", "*")
        .body(bytes)
        .unwrap_or_else(|_| fail(StatusCode::INTERNAL_SERVER_ERROR))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_the_two_key_shapes_it_has_to_serve() {
        // `thumb_key`'s hex, and a video's first-frame thumbnail.
        assert!(valid_thumb_key("a1b2c3d4e5f60718.png"));
        assert!(valid_thumb_key("clipse_261202_120000_thumb.png"));
        assert!(valid_thumb_key("スクリーンショット 1_thumb.png"));
    }

    #[test]
    fn rejects_traversal_and_absolute_paths() {
        assert!(!valid_thumb_key("../settings.json"));
        assert!(!valid_thumb_key("../../../../Windows/System32/config/SAM.png"));
        assert!(!valid_thumb_key("..\\..\\secrets.png"));
        assert!(!valid_thumb_key("C:\\Windows\\win.ini.png"));
        assert!(!valid_thumb_key("/etc/passwd.png"));
        assert!(!valid_thumb_key("sub/dir/thumb.png"));
        // A bare `..` segment is what traversal needs, and an empty segment is
        // what `a..png` / `.png` would smuggle it in as.
        assert!(!valid_thumb_key("..png"));
        assert!(!valid_thumb_key(".png"));
    }

    /// `serve_thumbnail` tries the raw spelling as well as the decoded one, so
    /// the validator has to hold for a traversal that is still encoded.
    ///
    /// Two different things stop those. `..%2F..%2Fsecret.png` has empty
    /// segments once split on `.`, like any `..`-based attempt. `%2E%2E%2F...`
    /// has none and *passes* — which is correct and safe: it contains no path
    /// separator, so it names one literal file inside the cache directory, and
    /// a percent sequence means nothing to the filesystem. The invariant that
    /// matters is the one below it: anything that passes cannot leave the
    /// directory `join` puts it in.
    #[test]
    fn an_accepted_key_cannot_escape_its_directory() {
        assert!(!valid_thumb_key("..%2F..%2Fsecret.png"));

        for key in [
            "a1b2c3d4e5f60718.png",
            "%2E%2E%2Fsecret.png",
            "clipse 1_thumb.png",
            "スクリーンショット_thumb.png",
        ] {
            assert!(valid_thumb_key(key), "{key} should be accepted");
            let joined = Path::new("/cache").join(key);
            assert_eq!(
                joined.parent(),
                Some(Path::new("/cache")),
                "{key} escaped its directory as {joined:?}"
            );
            assert_eq!(joined.components().count(), 3, "{key} -> {joined:?}");
        }
    }

    #[test]
    fn rejects_non_png_and_empty() {
        assert!(!valid_thumb_key(""));
        assert!(!valid_thumb_key("thumb"));
        assert!(!valid_thumb_key("thumb.exe"));
        assert!(!valid_thumb_key("thumb.png.exe"));
        assert!(!valid_thumb_key(&format!("{}.png", "a".repeat(300))));
    }

    #[test]
    fn filename_pattern_expands_its_tokens() {
        let out = format_filename("clipse_{date}{time}", "png");
        assert!(out.starts_with("clipse_"), "{out}");
        assert!(out.ends_with(".png"), "{out}");
        // {date} is YYMMDD and {time} is HHMMSS, so 12 digits between the two.
        let digits: String = out
            .trim_start_matches("clipse_")
            .trim_end_matches(".png")
            .to_string();
        assert_eq!(digits.len(), 12, "{out}");
        assert!(digits.chars().all(|c| c.is_ascii_digit()), "{out}");
    }

    #[test]
    fn filename_pattern_without_tokens_is_left_alone() {
        assert_eq!(format_filename("shot", "jpg"), "shot.jpg");
    }
}


// ===== Favorites (gallery "important" mark) =====
//
// A flat JSON array of absolute capture paths, stored alongside the
// annotation sidecars in `.clipse/` but otherwise unrelated to them —
// favoriting works on any capture, edited or not. Missing/corrupt file reads
// as an empty set; every write is best-effort within its own command.

fn favorites_path(dir: &Path) -> PathBuf {
    dir.join(".clipse").join("favorites.json")
}

fn load_favorites(dir: &Path) -> std::collections::HashSet<String> {
    let Ok(text) = std::fs::read_to_string(favorites_path(dir)) else {
        return Default::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn save_favorites(dir: &Path, set: &std::collections::HashSet<String>) -> Result<(), String> {
    let path = favorites_path(dir);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let list: Vec<&String> = set.iter().collect();
    let json = serde_json::to_string(&list).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

/// Toggles the favorite state of a capture and returns the new state.
#[command]
pub async fn toggle_favorite(path: String, app: tauri::AppHandle) -> Result<bool, String> {
    let dir = captures_dir(&app)?;
    let mut favorites = load_favorites(&dir);
    let now_favorite = if favorites.remove(&path) {
        false
    } else {
        favorites.insert(path);
        true
    };
    save_favorites(&dir, &favorites)?;
    Ok(now_favorite)
}

// ===== Annotation sidecars (re-editable captures) =====
//
// A capture saved from the editor with annotations keeps them re-editable:
// the flattened image on disk stays a plain PNG/JPEG (what users paste and
// share), while a hidden `.clipse/` subfolder next to it holds
//   `<stem>.json`     — the annotation data (see the frontend's sidecar schema)
//   `<stem>.orig.png` — the pristine base image, always lossless PNG
// Reopening the capture from the gallery loads the original + annotations
// instead of the burned-in pixels. Captures never saved with annotations have
// no sidecar and behave exactly as before.

/// Sidecar (json, orig) paths for a capture file, keyed by its file stem.
/// Doesn't create or check anything — pure path derivation.
fn sidecar_paths(capture_path: &Path) -> Option<(PathBuf, PathBuf)> {
    let dir = capture_path.parent()?;
    let stem = capture_path.file_stem()?.to_str()?;
    let sc = dir.join(".clipse");
    Some((sc.join(format!("{stem}.json")), sc.join(format!("{stem}.orig.png"))))
}

/// Writes/updates a capture's annotation sidecar. `orig_base64` (pristine base
/// image, PNG) is only sent when it isn't stashed yet or the base changed
/// (crop) — omitted otherwise to keep saves cheap.
#[command]
pub async fn save_sidecar(
    path: String,
    annotations_json: String,
    orig_base64: Option<String>,
) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let (json_path, orig_path) =
        sidecar_paths(Path::new(&path)).ok_or("Invalid capture path")?;
    let sc_dir = json_path.parent().ok_or("Invalid sidecar path")?;
    std::fs::create_dir_all(sc_dir).map_err(|e| e.to_string())?;

    if let Some(b64) = orig_base64 {
        let raw = STANDARD.decode(&b64).map_err(|e| e.to_string())?;
        std::fs::write(&orig_path, &raw).map_err(|e| e.to_string())?;
    } else if !orig_path.exists() {
        // First sidecar save must include the original — without it the
        // annotations have no base image to be restored over.
        return Err("Sidecar original missing and not provided".into());
    }
    std::fs::write(&json_path, annotations_json.as_bytes()).map_err(|e| e.to_string())?;
    Ok(())
}

/// Returns the annotation-sidecar JSON for the document the *calling* editor
/// window was opened on, set when that target came from the gallery and had a
/// sidecar. `None` for fresh captures or sidecar-less files. Per-window for the
/// same reason as `capture::get_pending_image` — several editors can be open,
/// each on its own document.
#[command]
pub async fn get_pending_annotations(
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    Ok(crate::commands::capture::pending_for(&window).and_then(|p| p.annotations))
}

/// Best-effort removal of a capture's sidecar files (and the `.clipse/` dir
/// itself once empty). Never fails the caller.
fn remove_sidecar(capture_path: &Path) {
    if let Some((json_path, orig_path)) = sidecar_paths(capture_path) {
        let _ = std::fs::remove_file(&json_path);
        let _ = std::fs::remove_file(&orig_path);
        if let Some(sc) = json_path.parent() {
            let _ = std::fs::remove_dir(sc); // fails (kept) unless empty
        }
    }
}

/// Removes a capture's annotation sidecar without touching the capture file
/// itself — used when a re-editable capture is saved back down to zero
/// annotations, so a later reopen doesn't resurrect annotations the user
/// already cleared. Best-effort/idempotent: no sidecar is not an error.
#[command]
pub async fn delete_sidecar(path: String) -> Result<(), String> {
    remove_sidecar(Path::new(&path));
    Ok(())
}

/// Deletes a capture file by sending it to the OS Recycle Bin (so it's
/// recoverable) rather than unlinking it outright. `trash::delete` goes
/// through Shell COM on Windows and can block for a moment, so — like the
/// other Shell-heavy calls in this codebase (`drag.rs`, `uia_win.rs`) — it
/// runs on the blocking pool rather than an async-runtime worker thread.
/// Emits `capture-saved` — the same event the gallery already listens to for
/// refreshing its list after a new capture — so a delete triggered from a
/// different window (e.g. the editor deleting the image it has open) also
/// refreshes an already-open gallery.
#[command]
pub async fn delete_capture(path: String, app: tauri::AppHandle) -> Result<(), String> {
    let trash_path = path.clone();
    tauri::async_runtime::spawn_blocking(move || trash::delete(&trash_path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    remove_sidecar(Path::new(&path));
    if let Ok(dir) = captures_dir(&app) {
        let mut favorites = load_favorites(&dir);
        if favorites.remove(&path) {
            let _ = save_favorites(&dir, &favorites);
        }
    }
    let _ = app.emit("capture-saved", ());
    Ok(())
}

/// Renames a capture to `new_name` (base name, no extension), keeping its
/// original extension and directory. For videos, the cached first-frame
/// thumbnail (keyed by file stem) is moved too so it isn't lost. Returns the
/// new full path.
#[command]
pub async fn rename_capture(
    path: String,
    new_name: String,
    app: tauri::AppHandle,
) -> Result<String, String> {
    let old = PathBuf::from(&path);
    let dir = old.parent().ok_or("Invalid path")?.to_path_buf();
    let ext = old
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();

    let stem = new_name.trim();
    if stem.is_empty() {
        return Err("Name cannot be empty".into());
    }
    if stem.contains(|c: char| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')) {
        return Err("Name contains invalid characters".into());
    }

    let new_filename = if ext.is_empty() {
        stem.to_string()
    } else {
        format!("{stem}.{ext}")
    };
    let new_path = dir.join(&new_filename);

    if new_path == old {
        return Ok(path);
    }
    if new_path.exists() {
        return Err("A file with that name already exists".into());
    }
    std::fs::rename(&old, &new_path).map_err(|e| e.to_string())?;

    // Move the annotation sidecar (keyed by file stem) along with the capture.
    if let (Some((old_json, old_orig)), Some((new_json, new_orig))) =
        (sidecar_paths(&old), sidecar_paths(&new_path))
    {
        if old_json.exists() {
            let _ = std::fs::rename(&old_json, &new_json);
        }
        if old_orig.exists() {
            let _ = std::fs::rename(&old_orig, &new_orig);
        }
    }

    // Move a video's cached first-frame thumbnail (keyed by file stem).
    if VIDEO_EXTS.contains(&ext.to_lowercase().as_str()) {
        if let Ok(cache_dir) = thumb_cache_dir(&app) {
            let old_stem = old.file_stem().and_then(|s| s.to_str());
            let new_stem = new_path.file_stem().and_then(|s| s.to_str());
            if let (Some(os), Some(ns)) = (old_stem, new_stem) {
                let old_thumb = cache_dir.join(format!("{os}_thumb.png"));
                if old_thumb.exists() {
                    let _ = std::fs::rename(&old_thumb, cache_dir.join(format!("{ns}_thumb.png")));
                }
            }
        }
    }

    // Carry the favorite mark over to the new path.
    {
        let mut favorites = load_favorites(&dir);
        if favorites.remove(&path) {
            favorites.insert(new_path.to_string_lossy().to_string());
            let _ = save_favorites(&dir, &favorites);
        }
    }

    // Keep any open gallery in sync.
    use tauri::Emitter;
    let _ = app.emit("capture-saved", ());

    Ok(new_path.to_string_lossy().to_string())
}

/// Opens a file with the system default application.
#[command]
pub fn open_file(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/c", "start", "", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Reads an existing capture file and opens it in the editor. The raw file
/// bytes go straight into the pending slot — the editor loads them via the
/// binary `get_pending_image` response (no base64 anywhere on this path).
///
/// If the capture has an annotation sidecar (saved re-editable from the
/// editor), the pristine original is loaded instead of the flattened file,
/// and the sidecar JSON is stashed for the editor to restore over it via
/// `get_pending_annotations` — reopening resumes lossless editing rather than
/// starting over on burned-in pixels. No sidecar = today's plain behavior.
/// The document is handed straight to the new window rather than going through
/// `AppState.pending_*`: those slots belong to the capture flow (a toast can be
/// clicked long after the capture), and routing a gallery open through them
/// would let two quick opens in a row race each other for the same slot.
#[command]
pub async fn open_capture_in_editor(path: String, app: tauri::AppHandle) -> Result<(), String> {
    use crate::{state::PendingCapture, window};

    let sidecar = sidecar_paths(Path::new(&path)).filter(|(json, orig)| json.exists() && orig.exists());
    let (bytes, annotations_json) = if let Some((json_path, orig_path)) = &sidecar {
        let orig_bytes = std::fs::read(orig_path).map_err(|e| e.to_string())?;
        let json = std::fs::read_to_string(json_path).map_err(|e| e.to_string())?;
        (orig_bytes, Some(json))
    } else {
        (std::fs::read(&path).map_err(|e| e.to_string())?, None)
    };

    window::open_editor_with(
        &app,
        PendingCapture {
            image: bytes,
            path: Some(path),
            annotations: annotations_json,
        },
    )
}

/// Overwrites an existing capture file with the (annotated) image, encoding to
/// match the file's existing extension so the round-trip stays consistent.
/// Refreshes the gallery. Used for in-place "save to gallery".
#[command]
pub async fn overwrite_image(
    path: String,
    image_base64: String,
    app: tauri::AppHandle,
) -> Result<String, String> {
    use tauri::Emitter;

    let settings: AppSettings = settings::current(&app);
    let ext = Path::new(&path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| "png".into());
    let bytes = encode_for_ext(&image_base64, &ext, settings.jpeg_quality)?;
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    app.emit("capture-saved", ()).map_err(|e| e.to_string())?;
    Ok(path)
}
