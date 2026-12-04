// Stand-in for @tauri-apps/api/core: plausible data for the commands each route
// fires on mount, so the screens render with content instead of empty states.

const NAMES = [
  'clipse_261202_091233', 'clipse_261202_104510', 'clipse_261201_173402',
  'clipse_261201_162205', 'clipse_261201_144819', 'clipse_261130_221147',
  'clipse_261130_194533', 'clipse_261130_151022', 'clipse_261129_233901',
  'clipse_261129_180744', 'clipse_261129_112358', 'clipse_261128_205516',
]

const captures = NAMES.map((name, i) => {
  const video = i === 4 || i === 9
  return {
    path: `C:\\Users\\user\\AppData\\Roaming\\clipse\\captures\\${name}.${video ? 'mp4' : 'png'}`,
    filename: `${name}.${video ? 'mp4' : 'png'}`,
    created_at: 1_765_000_000 - i * 7400,
    // Card 8 is deliberately left pending, so the placeholder state is in every
    // screenshot rather than only in the one run where the cache was cold.
    thumb: i === 7 ? null : `thumb-${i % 3}.jpg`,
    width: 1920,
    height: 1080,
    file_type: video ? 'video' : 'image',
    favorite: i === 0 || i === 3 || i === 8,
  }
})

const params = new URLSearchParams(location.search)

const settings = {
  save_dir: null,
  filename_pattern: 'clipse_{date}{time}',
  output_format: 'png',
  jpeg_quality: 90,
  open_editor_after_capture: false,
  capture_cursor: false,
  launch_on_startup: true,
  onboarded: true,
  // ?lang=en renders the same screens in English, which is the other half of
  // what the Japanese/Latin font pairing has to look right in.
  language: params.get('lang') ?? 'ja',
  recording: { format: 'mp4', mp4_fps: 30, gif_fps: 12, gif_max_width: 1000 },
  scroll: { settle_ms: 350, crop_scrollbar: true },
  ocr: { engine: 'auto', consented: true },
  fixed_capture: { kind: 'ratio', w: 16, h: 9 },
  shortcuts: { capture: 'PrintScreen', quick_menu: 'Ctrl+PrintScreen' },
}

export function convertFileSrc(key: string, protocol?: string): string {
  return protocol === 'thumb' ? `/${key}` : `/${key}`
}

export async function invoke<T>(cmd: string, _args?: unknown): Promise<T> {
  if (cmd === 'get_pending_image' || cmd === 'get_pinned_image') {
    return fetch('/capture.jpg').then((r) => r.arrayBuffer()) as Promise<T>
  }
  if (cmd === 'get_frozen_frame') {
    // 8-byte width/height header then RGBA, as the real command returns.
    const w = 1280
    const h = 800
    const buf = new ArrayBuffer(8 + w * h * 4)
    const view = new DataView(buf)
    view.setUint32(0, w, true)
    view.setUint32(4, h, true)
    return buf as unknown as T
  }

  const table: Record<string, unknown> = {
    list_captures: captures,
    get_settings: settings,
    update_settings: settings,
    get_pending_path: captures[0].path,
    get_pending_annotations: null,
    get_monitors: [
      { id: 0, name: '\\\\.\\DISPLAY1', x: 0, y: 0, width: 1920, height: 1080, scale_factor: 1, is_primary: true },
    ],
    get_windows_info: [],
    get_element_rects: [],
    get_fixed_region: null,
    get_last_region: null,
    get_scroll_mode: false,
    list_recording_monitors: [
      { index: 0, name: '\\\\.\\DISPLAY1', width: 1920, height: 1080, x: 0, y: 0, is_primary: true },
    ],
    is_recording: false,
    get_annotation_clipboard: null,
    toggle_favorite: true,
    run_ocr: 'Clipse Analytics\nOverview  Captures  Monitors\nCAPTURES TODAY  1,284',
    // One of each, so a single render shows both the found and the missing
    // row and the install block that only the missing one brings up.
    ocr_engine_status: [
      {
        id: 'claude',
        name: 'Claude Code',
        command: 'claude',
        path: 'C:\\Users\\sakuda\\.local\\bin\\claude.exe',
      },
      { id: 'codex', name: 'Codex', command: 'codex', path: null },
    ],
  }
  return table[cmd] as T
}
