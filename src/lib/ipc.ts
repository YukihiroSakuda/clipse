import { convertFileSrc, invoke } from '@tauri-apps/api/core'

// ===== Types =====

export interface MonitorInfo {
  id: number
  name: string
  x: number
  y: number
  width: number
  height: number
  scale_factor: number
  is_primary: boolean
}

export interface RecordingMonitorInfo {
  index: number
  name: string
  width: number
  height: number
  x: number
  y: number
  is_primary: boolean
}

export interface WindowInfo {
  id: number
  title: string
  x: number
  y: number
  width: number
  height: number
}

/** Bounding rect of a UI Automation element within a window, in physical pixels. */
export interface ElementRect {
  x: number
  y: number
  width: number
  height: number
}

export interface CaptureEntry {
  path: string
  filename: string
  created_at: number
  /** Cache file name of this capture's thumbnail, or `null` while it is still
   *  being generated. Render it through `thumbUrl()` — never inline the bytes;
   *  see `thumbUrl` for why. */
  thumb: string | null
  width: number
  height: number
  file_type: 'image' | 'video'
  favorite: boolean
}

/** One finished thumbnail, as delivered in a `thumbnails-ready` batch. */
export interface ReadyThumb {
  /** Matches `CaptureEntry.path`. */
  path: string
  /** What `CaptureEntry.thumb` should become. */
  thumb: string
}

/**
 * URL for a thumbnail cache key, served by the `thumb://` scheme
 * (`commands::storage::serve_thumbnail`).
 *
 * The gallery renders thumbnails from a URL rather than a `data:` URL
 * specifically so `loading="lazy"` applies: a `data:` URL is exempt from it, so
 * inlining the bytes made the webview decode *every* thumbnail in the history
 * into a bitmap on every gallery open — measured at 1000/1000 for a
 * 1000-capture history against the ~88 a viewport actually shows, holding
 * ~220 MB for the rest of the session (the gallery window is hidden, not
 * destroyed, when closed). Referencing them instead cut the `list_captures`
 * response from ~58 MB to ~0.2 MB at that size and stopped the memory growing
 * with the history.
 */
export function thumbUrl(key: string): string {
  return convertFileSrc(key, 'thumb')
}

export interface RecordingSettings {
  format: string
  mp4_fps: number
  gif_fps: number
  gif_max_width: number
}

export interface ScrollSettings {
  settle_ms: number
}

/** Which engine `run_ocr` uses. Both shell out to a CLI that sends the image
 *  to its provider; `auto` chains them, trying `codex` first. See
 *  `commands/ocr.rs`.
 *
 *  A `settings.json` can still hold `"windows"`, from the local engine that
 *  was offered briefly and removed — hence `normalizeEngine`. */
export type OcrEngine = 'auto' | 'codex' | 'claude'

const OCR_ENGINES: readonly string[] = ['auto', 'codex', 'claude']

/** Maps an unrecognized stored engine to `auto`.
 *
 *  `OcrSettings::engine` is a plain `String` on the Rust side, so a value the
 *  UI no longer offers survives a round trip intact. The backend already
 *  treats anything unknown as `auto`; without this the `<select>` would have
 *  no matching option and render **blank**, which reads as a broken control
 *  rather than as a setting that moved. */
export function normalizeEngine(engine: string): OcrEngine {
  return (OCR_ENGINES.includes(engine) ? engine : 'auto') as OcrEngine
}

export interface OcrSettings {
  engine: OcrEngine
  /** Whether the user has agreed to OCR sending the captured image to the CLI's
   *  provider. Defaults to false, including for existing installs — see
   *  `OcrSettings::consented` in `settings.rs`. */
  consented: boolean
}

/** Exact error string `run_ocr` returns when consent hasn't been given. The
 *  backend refuses before the image is decoded or written anywhere, so this is
 *  a prompt-the-user signal, not a failure — see `commands/ocr.rs`. */
export const OCR_CONSENT_REQUIRED = 'OCR_CONSENT_REQUIRED'

/** One CLI engine's availability, as reported by `ocr_engine_status`. */
export type OcrEngineStatus = {
  /** Matches the `ocr.engine` setting value that selects this engine. */
  id: string
  /** Display name, e.g. "Claude Code". */
  name: string
  /** Command name, e.g. "claude" — what PATH and the install docs talk about. */
  command: string
  /** Absolute path to the executable, or null when nothing was found. */
  path: string | null
}

/** Last-used Fixed Capture window selection, remembered across restarts. */
export interface FixedCaptureSettings {
  kind: 'ratio' | 'size'
  w: number
  h: number
}

/** The active selection constraint for the current overlay session (or none),
 *  set by the Fixed Capture window right before opening the overlay. */
export interface FixedRegionSpec {
  is_ratio: boolean
  w: number
  h: number
}

/** The most recent region selection, in global physical px. */
export interface LastRegion {
  x: number
  y: number
  w: number
  h: number
}

export type OutputFormat = 'png' | 'jpeg'

/** The two global shortcuts, as `Ctrl+Alt+Shift+Key` accelerator strings.
 *  See `src/lib/shortcuts.ts` for the format and `shortcuts.rs` for the parser. */
export interface ShortcutSettings {
  capture: string
  quick_menu: string
}

export interface AppSettings {
  save_dir: string | null
  filename_pattern: string
  output_format: OutputFormat
  jpeg_quality: number
  open_editor_after_capture: boolean
  capture_cursor: boolean
  launch_on_startup: boolean
  onboarded: boolean
  language: 'en' | 'ja'
  recording: RecordingSettings
  scroll: ScrollSettings
  ocr: OcrSettings
  fixed_capture: FixedCaptureSettings
  shortcuts: ShortcutSettings
}

// ===== IPC wrappers =====

export const ipc = {
  // Monitor / screen info
  getMonitors: () =>
    invoke<MonitorInfo[]>('get_monitors'),

  getWindowsInfo: () =>
    invoke<WindowInfo[]>('get_windows_info'),

  // Screenpresso-style sub-window element rects (UI Automation) for a window
  getElementRects: (windowId: number) =>
    invoke<ElementRect[]>('get_element_rects', { windowId }),

  // Capture flows (high-level — includes auto-save + editor open)
  openRegionOverlay: () =>
    invoke<void>('open_region_overlay'),

  // Quick menu (Ctrl+PrintScreen) — see commands/actions.rs.
  /** Opens the quick action menu at the cursor. */
  openQuickMenu: () =>
    invoke<void>('open_quick_menu'),

  /** Hides the menu and runs the chosen action. `action` is one of the ids in
   *  `QuickAction::from_id` — the same strings the tray menu items use. */
  quickMenuRun: (action: string) =>
    invoke<void>('quick_menu_run', { action }),

  /** Opens the Settings window (or focuses it if already open). */
  openSettings: () =>
    invoke<void>('open_settings'),

  /** Dismisses the menu (Esc, or focus lost). */
  quickMenuClose: () =>
    invoke<void>('quick_menu_close'),

  getScrollMode: () =>
    invoke<boolean>('get_scroll_mode'),

  // Opens the overlay with the selection constrained to a fixed size/ratio.
  // `kind` "ratio" locks w:h proportions; "size" locks the exact pixel
  // dimensions and turns the overlay into click-to-capture at the cursor.
  openFixedCaptureOverlay: (kind: 'ratio' | 'size', w: number, h: number) =>
    invoke<void>('open_region_overlay_fixed', { kind, w, h }),

  getFixedRegion: () =>
    invoke<FixedRegionSpec | null>('get_fixed_region'),

  // The last region selection (global physical px), persisted across restarts.
  getLastRegion: () =>
    invoke<LastRegion | null>('get_last_region'),

  cancelOverlay: () =>
    invoke<void>('cancel_overlay'),

  completeRegionCapture: (x: number, y: number, width: number, height: number, windowId?: number) =>
    invoke<void>('complete_region_capture', { x, y, width, height, windowId }),

  completeScrollCapture: (x: number, y: number, width: number, height: number, windowId?: number) =>
    invoke<void>('complete_scroll_capture', { x, y, width, height, windowId }),

  completeWindowCaptureById: (windowId: number) =>
    invoke<void>('complete_window_capture_by_id', { windowId }),

  completeMonitorCapture: (monitorId: number) =>
    invoke<void>('complete_monitor_capture', { monitorId }),

  // Capture-complete toast: click-through to the editor, or dismiss.
  toastOpenEditor: () =>
    invoke<void>('toast_open_editor'),

  toastDismiss: () =>
    invoke<void>('toast_dismiss'),

  // Editor: fetch the image THIS editor window was opened on (the backend keys
  // it by the calling window's label, since several editors can be open at
  // once). Arrives as a raw binary IPC response (PNG bytes, no base64/JSON
  // round-trip); an empty body means no document for this window.
  getPendingImage: () =>
    invoke<ArrayBuffer>('get_pending_image').then((buf) =>
      buf && buf.byteLength > 0 ? buf : null,
    ),

  getPendingPath: () =>
    invoke<string | null>('get_pending_path'),

  // Overlay: fetch this window's own slice of the PrintScreen-time frozen
  // desktop snapshot. Pass this overlay's own physical bounds; null means no
  // frozen frame available. Resolves once the backend's freeze has finished,
  // which can be after the overlay is already on screen. The body is raw RGBA
  // behind an 8-byte header (width, height: u32 LE) — no PNG round-trip.
  getFrozenFrame: (x: number, y: number, width: number, height: number) =>
    invoke<ArrayBuffer>('get_frozen_frame', { x, y, width, height }).then((buf) => {
      if (!buf || buf.byteLength <= 8) return null
      const header = new DataView(buf, 0, 8)
      const w = header.getUint32(0, true)
      const h = header.getUint32(4, true)
      if (w === 0 || h === 0 || buf.byteLength !== 8 + w * h * 4) return null
      return new ImageData(new Uint8ClampedArray(buf, 8), w, h)
    }),

  /** Tells the backend this overlay's webview has booted and drawn once. Only
   *  a freshly built overlay set is waited on (see `window::READY_GENERATION`):
   *  a WebView2 window shown before it has composed anything is an opaque black
   *  rectangle over the whole monitor. */
  overlayReady: () =>
    invoke<void>('overlay_ready'),

  /** Answers `overlay-show`: this pooled overlay's webview is alive. The
   *  backend rebuilds the pool when a shown window stays silent — `show()`
   *  succeeding says nothing about whether the page inside can still paint
   *  (see `window::SHOWN_LABELS`). */
  overlayShown: (width: number, height: number) =>
    invoke<void>('overlay_shown', { width, height }),

  /** Writes one line into `clipse.log` from a frontend window. For failures a
   *  user can't otherwise see — the overlay's especially, since a webview
   *  console is unreachable in a release build and an unpainted transparent
   *  overlay looks exactly like the hotkey not firing. */
  logDiag: (message: string) =>
    invoke<void>('log_diag', { message }),

  /** Shows `clipse.log` in Explorer, selected. The log is the whole basis for
   *  triaging capture bugs from user machines, so it needs a way to be found
   *  that isn't "go to this path under %APPDATA%". */
  openLogFolder: () =>
    invoke<void>('open_log_folder'),

  // Clipboard
  copyImageToClipboard: (imageBase64: string) =>
    invoke<void>('copy_image_to_clipboard', { imageBase64 }),

  // PNG bytes travel as a raw binary IPC body — no base64/JSON round-trip,
  // markedly faster for large images.
  copyImageBytesToClipboard: (bytes: Uint8Array) =>
    invoke<void>('copy_image_bytes_to_clipboard', bytes),

  copyCaptureToClipboard: (path: string) =>
    invoke<void>('copy_capture_to_clipboard', { path }),

  copyFileToClipboard: (path: string) =>
    invoke<void>('copy_file_to_clipboard', { path }),

  // Drags the given files out of the app as real files (Explorer, mail, chat).
  // The OS drag is modal and runs on the main thread, so this resolves only
  // once the user has dropped or cancelled — and the webview stops receiving
  // mouse events the moment it starts, since the drag takes the mouse capture.
  startFileDrag: (paths: string[]) =>
    invoke<void>('start_file_drag', { paths }),

  // Annotation clipboard — Clipse-internal, not the OS clipboard. Kept in the
  // backend so elements copied in one editor window can be pasted in another
  // (each editor window is a separate webview with its own store). `json` is an
  // `AnnotationClipboardPayload`; `seq` identifies the payload so a pasting
  // window can tell a new copy from the one it already pasted.
  setAnnotationClipboard: (json: string) =>
    invoke<number>('set_annotation_clipboard', { json }),

  // `superseded` is true when the *system* clipboard has been written since
  // these annotations were copied — the editor's Ctrl+V uses it to decide
  // whether a picture on the system clipboard is the more recent of the two.
  getAnnotationClipboard: () =>
    invoke<{ seq: number; json: string; superseded: boolean } | null>('get_annotation_clipboard'),

  // A picture on the system clipboard, as PNG bytes (raw binary response, same
  // pattern as getPendingImage). Null means the clipboard holds no image —
  // an ordinary Ctrl+V outcome, not an error.
  readClipboardImage: () =>
    invoke<ArrayBuffer>('read_clipboard_image').then((buf) =>
      buf && buf.byteLength > 0 ? buf : null,
    ),

  // Pin to Screen: pins an image as a small always-on-top floating window.
  // Several can be open at once (see Pin.tsx), unlike the single-slot
  // getPendingImage — each pin fetches its own bytes by its own window label.
  pinImageBytes: (bytes: Uint8Array) =>
    invoke<void>('pin_image_bytes', bytes),

  pinCaptureByPath: (path: string) =>
    invoke<void>('pin_capture_by_path', { path }),

  getPinnedImage: (label: string) =>
    invoke<ArrayBuffer>('get_pinned_image', { label }).then((buf) =>
      buf && buf.byteLength > 0 ? buf : null,
    ),

  // Storage
  saveImage: (imageBase64: string, suggestedName?: string) =>
    invoke<string>('save_image', { imageBase64, suggestedName }),

  overwriteImage: (path: string, imageBase64: string) =>
    invoke<string>('overwrite_image', { path, imageBase64 }),

  listCaptures: () =>
    invoke<CaptureEntry[]>('list_captures'),

  deleteCapture: (path: string) =>
    invoke<void>('delete_capture', { path }),

  /** Renames a capture to `newName` (base name, no extension). Returns the new path. */
  renameCapture: (path: string, newName: string) =>
    invoke<string>('rename_capture', { path, newName }),

  /** Toggles a capture's favorite ("important") mark. Returns the new state. */
  toggleFavorite: (path: string) =>
    invoke<boolean>('toggle_favorite', { path }),

  openCapturesFolder: () =>
    invoke<void>('open_captures_folder'),

  openCaptureInEditor: (path: string) =>
    invoke<void>('open_capture_in_editor', { path }),

  openFile: (path: string) =>
    invoke<void>('open_file', { path }),

  // Annotation sidecars (re-editable captures). `origBase64` is only sent
  // when the pristine base image isn't stashed yet or changed (crop).
  saveSidecar: (path: string, annotationsJson: string, origBase64?: string) =>
    invoke<void>('save_sidecar', { path, annotationsJson, origBase64 }),

  getPendingAnnotations: () =>
    invoke<string | null>('get_pending_annotations'),

  deleteSidecar: (path: string) =>
    invoke<void>('delete_sidecar', { path }),

  // OCR
  runOcr: (imageBase64: string) =>
    invoke<string>('run_ocr', { imageBase64 }),

  // Records the answer to the OCR consent dialog. Persisted immediately so the
  // question is asked once per machine, not once per editor window.
  setOcrConsent: (granted: boolean) =>
    invoke<void>('set_ocr_consent', { granted }),

  // Where each CLI engine was found, for the Settings engine list. Re-run on
  // demand rather than cached: the point of the Recheck button is that the
  // answer changes while the app is running, which is exactly when a user has
  // just installed one.
  ocrEngineStatus: () =>
    invoke<OcrEngineStatus[]>('ocr_engine_status'),

  // Settings
  getSettings: () =>
    invoke<AppSettings>('get_settings'),

  updateSettings: (settings: AppSettings) =>
    invoke<AppSettings>('update_settings', { settings }),

  pickDirectory: (current: string | null) =>
    invoke<string | null>('pick_directory', { current }),

  /** Suspends the global hotkeys while Settings listens for a new combination.
   *  Without this the hook swallows the very keys being recorded — PrintScreen
   *  above all — so they never reach the webview. Always pair with a `false`. */
  setShortcutRecording: (recording: boolean) =>
    invoke<void>('set_shortcut_recording', { recording }),

  // Screen recording
  listRecordingMonitors: () =>
    invoke<RecordingMonitorInfo[]>('list_recording_monitors'),

  startRecording: (format: 'mp4' | 'gif', monitorIndex?: number) =>
    invoke<void>('start_recording', { format, monitorIndex }),

  stopRecording: () =>
    invoke<string>('stop_recording'),

  isRecording: () =>
    invoke<boolean>('is_recording'),
}
