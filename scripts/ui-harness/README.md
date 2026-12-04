# UI render harness

Renders Clipse's real routes in a browser with the Tauri API stubbed, and
screenshots each at the window size `src-tauri/src/window.rs` actually builds it
at.

## Why this is in the repo

Clipse is Windows-only and has no Windows runner. Without this, nobody — human
or agent — can look at nine of its ten windows at all while working on them, and
every finding behind `docs/superpowers/specs/2026-12-02-ui-precision-design.md`
was made by looking: that `loading="lazy"` had never applied, that the editor's
rail reads as a keyboard chart, that a gallery filename is truncated exactly
where it stops being distinguishable.

It is also the acceptance gate for that work: each phase has to show before and
after for all ten routes.

## Use

```bash
npm run ui:harness     # dev server on :5199
npm run ui:shots       # screenshots every route into scripts/ui-harness/shots/
```

`shots/` is git-ignored — regenerate rather than commit, and attach the PNGs to
the PR being reviewed.

A single route in the browser: `http://127.0.0.1:5199/?w=<label>`, where
`<label>` is what `App.tsx` branches on (`main`, `editor-1`, `settings`,
`overlay-g1-0`, `toast`, `quickmenu`, `pin-1`, `recorder`, `fixed-capture`,
`scroll-progress`). Add `&lang=en` to see the English prose.

## The browser

`playwright-core` is the dependency, not `playwright`: the full package
downloads a browser on install, which would slow every `npm ci` — including both
CI jobs — for a tool CI never runs. Supply the browser instead:

```bash
CLIPSE_CHROMIUM=/path/to/chromium npm run ui:shots
```

or set `PLAYWRIGHT_BROWSERS_PATH` to an existing Playwright browser cache, or
`npx playwright install chromium` once.

## What is faked

`stubs/` replaces the eight `@tauri-apps/*` entry points the frontend imports.
Only `core.ts` carries data: fixture captures (including one with `thumb: null`,
so the pending-thumbnail state is in every run), an `AppSettings`, a monitor
list, and a base image for the editor and pin windows.

Everything else — every component, every stylesheet, every token — is the real
thing. That is the point: a mockup would not have shown that
`--color-text-secondary` was undefined.

## What it cannot tell you

It runs Chromium on Linux, not WebView2 on Windows. Font fallback differs
(`BIZ UDGothic` and `Yu Gothic UI` are not present here, so Japanese renders in
whatever this machine has), native window chrome is absent, and anything behind
`#[cfg(target_os = "windows")]` never runs. Layout, spacing, colour and
typography scale are what it is good for.
