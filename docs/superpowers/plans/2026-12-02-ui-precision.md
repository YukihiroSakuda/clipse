# UI Precision Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep Clipse's dark monospace cyan identity and fix its execution — bundle the typeface it claims to use, raise every colour that carries text or defines a control to its contrast floor, make the tokens the single source of those values, and remove the one or two details per screen that read as unfinished.

**Architecture:** Phase 1 rewrites `globals.css` and folds ~111 hardcoded colours back onto tokens, with the correctness of that work enforced by pure analysis functions under `src/lib/design/` whose gate tests read the real stylesheets — so `npm test`, which CI already runs, is the gate, and no new CI step is needed. Phase 2 then spends the accent only on active state and applies one or two composition fixes per screen. The render harness that produced every finding in the spec is committed, because each phase's acceptance gate depends on it.

**Tech Stack:** TypeScript, React 18, CSS modules, Vitest (node environment, no jsdom), Playwright + bundled Chromium, `@fontsource/jetbrains-mono`.

**Spec:** `docs/superpowers/specs/2026-12-02-ui-precision-design.md`

## Global Constraints

- **UI language:** structural labels, button captions and `title` tooltips stay **English** regardless of `AppSettings.language`; only prose/explanatory paragraphs go through `t(key, lang)` (CLAUDE.md).
- **Identity is fixed:** monospace UI font, near-black surfaces, cyan `--color-accent: #22D3EE` **unchanged**. No light theme. The neutral text scale **stays cyan-tinted** — the user declined re-hueing it to grey.
- **Canvas-drawn text is out of scope.** Do not touch the `bold ${px}px "Inter"` strings in `draw/text.ts:27`, `text.ts:219`, `text.ts:240`, `draw/shapes.ts:85`, or `Overlay.tsx:601,610`.
- **No behaviour changes** to capture, overlay, canvas or IPC. No feature removals.
- **Contrast floors:** text that is not disabled ≥ 4.5:1; control boundaries ≥ 3:1; both measured against `#1E1E1E`, `#2E2E2E`, `#141414` **and** the hovered surface `#3F3F3F`. Disabled controls and scrims over image pixels are exempt.
- **Latency:** nothing may add a blocking fetch or a reflow to the overlay. `font-display: block`, never `swap`.
- **Tests:** Vitest `include: ['src/**/*.test.ts']`, `environment: 'node'`. No jsdom — nothing may rely on DOM rendering.
- **Verification per phase:** `npx tsc --noEmit`, `npm test`, `cargo check --all-targets`, `cargo test` all green, plus before/after screenshots of all ten routes from the harness.

## Review Focus

Five conditions the spec implies that no task's own deliverable would otherwise exercise. Each has its test added to the task that owns the code.

1. **A filename that is long, non-ASCII, or shorter than the truncation budget** — middle truncation must never return an empty string, drop the extension, or split a surrogate pair. (Task 10)
2. **The bundled woff2 fails to load** — `font-display: block` renders nothing until the font arrives; with no fallback window the UI would stay blank. Must fall back within a bounded time. (Task 4)
3. **A gallery card with `thumb: null`** — its placeholder currently uses `--color-text-faint`, which Task 5 removes; it must resolve to a defined, visible token rather than inheriting. (Task 5)
4. **The language is changed in Settings while the toast window is already prewarmed** — the toast reads language once at prewarm, so it would show the old language for the rest of the session. (Task 12)
5. **`prefers-reduced-motion: reduce`** — `globals.css` zeroes transition and animation *duration* globally, but a transition added as a `transform` on hover still moves; new motion must be inert under the query, not merely instant. (Task 8)

---

### Task 1: Contrast and token-parsing primitives

**Files:**
- Create: `src/lib/design/contrast.ts`
- Create: `src/lib/design/tokens.ts`
- Test: `src/lib/__tests__/design.contrast.test.ts`, `src/lib/__tests__/design.tokens.test.ts`
- Modify: `package.json` (add `@types/node` to devDependencies)

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `contrast.ts`: `parseColor(css: string): RGBA | null` (accepts `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`); `flattenOver(fg: RGBA, bg: RGBA): RGBA`; `relativeLuminance(c: RGBA): number`; `contrastRatio(a: RGBA, b: RGBA): number`; `type RGBA = { r: number; g: number; b: number; a: number }`
  - `tokens.ts`: `parseTokenBlock(css: string): Map<string, string>` (name without `--`, e.g. `color-bg`); `findVarReferences(css: string): Array<{ name: string; line: number }>`; `findColorLiterals(css: string): Array<{ literal: string; line: number }>`

- [ ] **Step 1: Write the failing tests**

```ts
// design.contrast.test.ts — values recomputed from the spec's own table
it('matches the spec contrast figures on the three solid surfaces', () => {
  const on = (c: string, bg: string) =>
    Math.round(contrastRatio(parseColor(c)!, parseColor(bg)!) * 100) / 100
  expect(on('#E0F4FF', '#2E2E2E')).toBe(12.00)
  expect(on('#8FC4D6', '#2E2E2E')).toBe(7.14)
  expect(on('#5C9FB8', '#2E2E2E')).toBe(4.60)
  expect(on('#54768F', '#2E2E2E')).toBe(2.82)
  expect(on('#22D3EE', '#2E2E2E')).toBe(7.51)
  expect(on('#141414', '#22D3EE')).toBe(10.19)
})

it('flattens a white alpha border onto its surface', () => {
  const flat = flattenOver(parseColor('rgba(255,255,255,0.40)')!, parseColor('#2E2E2E')!)
  expect(flat).toEqual({ r: 0x82, g: 0x82, b: 0x82, a: 1 })
})

it('measures the hovered surface the spec uses', () => {
  const hover = flattenOver(parseColor('rgba(255,255,255,0.08)')!, parseColor('#2E2E2E')!)
  expect(hover).toEqual({ r: 0x3F, g: 0x3F, b: 0x3F, a: 1 })
  const border = flattenOver(parseColor('rgba(255,255,255,0.40)')!, hover)
  expect(Math.round(contrastRatio(border, hover) * 100) / 100).toBe(3.13)
})

it('returns null for things that are not colours', () => {
  for (const s of ['', 'inherit', 'var(--color-bg)', '#12', 'transparent'])
    expect(parseColor(s)).toBeNull()
})
```

```ts
// design.tokens.test.ts
it('parses a :root block into name -> value', () => {
  const m = parseTokenBlock(':root {\n  --color-bg: #1E1E1E;\n  --sp-1: 4px;\n}')
  expect(m.get('color-bg')).toBe('#1E1E1E')
  expect(m.get('sp-1')).toBe('4px')
  expect(m.size).toBe(2)
})

it('finds var() references with their line numbers', () => {
  const refs = findVarReferences('.a { color: var(--color-bg); }\n.b { gap: var(--sp-1); }')
  expect(refs).toEqual([
    { name: 'color-bg', line: 1 },
    { name: 'sp-1', line: 2 },
  ])
})

it('ignores the fallback inside var(--x, #fff) when finding references', () => {
  expect(findVarReferences('.a { color: var(--x, #fff); }')).toEqual([{ name: 'x', line: 1 }])
})

it('finds colour literals but not var() or non-colour hashes', () => {
  const found = findColorLiterals(
    ".a { color: #E0F4FF; background: rgba(0,0,0,0.5); border-color: var(--color-border); }",
  )
  expect(found.map(f => f.literal)).toEqual(['#E0F4FF', 'rgba(0,0,0,0.5)'])
})

it('finds a literal encoded inside a data URI', () => {
  // Recorder.module.css:214 — stroke='%23888' inside a background-image
  const found = findColorLiterals(".s { background-image: url(\"data:image/svg+xml,<path stroke='%23888'/>\"); }")
  expect(found.map(f => f.literal)).toEqual(['%23888'])
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/lib/__tests__/design.contrast.test.ts src/lib/__tests__/design.tokens.test.ts`
Expected: FAIL — cannot resolve `../design/contrast` and `../design/tokens`.

- [ ] **Step 3: Add `@types/node`**

`npm i -D @types/node`. Needed because Task 2's gate test reads the real stylesheets with `node:fs`, and `tsconfig.json` has `"include": ["src"]` with `strict`, so an untyped builtin import fails `tsc --noEmit`.

- [ ] **Step 4: Implement the two modules against the interfaces above**

sRGB companding and the WCAG ratio formula are fixed; `findColorLiterals` must also match `%23rrggbb` so a data-URI literal is not invisible to the audit. These are pure string/number functions with no I/O.

- [ ] **Step 5: Run to verify they pass**

Run: `npx vitest run src/lib/__tests__/design.contrast.test.ts src/lib/__tests__/design.tokens.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/lib/design src/lib/__tests__/design.contrast.test.ts src/lib/__tests__/design.tokens.test.ts package.json package-lock.json
git commit -m "Add contrast and token-parsing primitives for the design audit"
```

---

### Task 2: Gate every `var()` reference, and define the three that are missing

**Files:**
- Create: `src/lib/design/audit.ts`
- Create: `src/lib/__tests__/design.audit.test.ts`
- Modify: `src/styles/globals.css`

**Interfaces:**
- Consumes: `parseTokenBlock`, `findVarReferences` (Task 1).
- Produces: `auditUndefinedVars(globalsCss: string, modules: Array<{ file: string; css: string }>): Array<{ file: string; line: number; name: string }>`; `readDesignSources(root: string): { globals: string; modules: Array<{ file: string; css: string }> }` (the only function here that touches `node:fs`).

- [ ] **Step 1: Write the failing test**

```ts
it('every var() the modules reference is defined in globals.css', () => {
  const { globals, modules } = readDesignSources(process.cwd())
  expect(auditUndefinedVars(globals, modules)).toEqual([])
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts`
Expected: FAIL, listing three real latent bugs — `color-text-secondary` (`Settings.module.css:193`, `:211`, `Editor.module.css:327`) and `fw-regular` (`Gallery.module.css:458`), all currently inheriting instead of applying.

- [ ] **Step 3: Define the missing tokens in `src/styles/globals.css`**

Add `--color-text-secondary: #8FC4D6;` and `--fw-regular: 400;` (an alias of `--fw-normal`, kept so the four reference sites need not all change here). Both values come from the spec's §1.2 table.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts`
Expected: PASS

- [ ] **Step 5: Confirm nothing else moved**

Run: `npx tsc --noEmit && npm test`
Expected: all green. Note in the commit that three elements change appearance — this is the latent bug being fixed, not a restyle.

- [ ] **Step 6: Commit**

```bash
git add src/lib/design/audit.ts src/lib/__tests__/design.audit.test.ts src/styles/globals.css
git commit -m "Fail the build on an undefined CSS custom property, and define the three that were"
```

---

### Task 3: Rewrite the token values, gated on their contrast floors

**Files:**
- Modify: `src/lib/design/audit.ts`, `src/lib/__tests__/design.audit.test.ts`, `src/styles/globals.css`

**Interfaces:**
- Consumes: Task 1's primitives, Task 2's `readDesignSources`.
- Produces: `auditContrastFloors(globalsCss: string): Array<{ token: string; against: string; ratio: number; floor: number }>` — floors from `TOKEN_FLOORS`, an exported `Record<string, number>` mapping token name to its required ratio, and `SURFACES`, an exported `string[]` of the four backgrounds.

- [ ] **Step 1: Write the failing test**

```ts
it('every text and border token clears its floor on all four surfaces', () => {
  const { globals } = readDesignSources(process.cwd())
  expect(auditContrastFloors(globals)).toEqual([])
})

it('measures against the hovered surface, not just the solid ones', () => {
  expect(SURFACES).toContain('#3F3F3F')
})

it('exempts disabled text and holds the floors the spec sets', () => {
  expect(TOKEN_FLOORS['color-text-primary']).toBe(4.5)
  expect(TOKEN_FLOORS['color-text-secondary']).toBe(4.5)
  expect(TOKEN_FLOORS['color-border']).toBe(3)
  expect(TOKEN_FLOORS['color-border-strong']).toBe(3)
  expect(TOKEN_FLOORS['color-danger']).toBe(4.5)
  expect(TOKEN_FLOORS).not.toHaveProperty('color-text-disabled')
  expect(TOKEN_FLOORS).not.toHaveProperty('color-divider')
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts`
Expected: FAIL — `color-text-muted` 3.74, `color-text-faint` 1.88, `color-border` 1.49, `color-danger` 3.84.

- [ ] **Step 3: Apply the spec's §1.2, §1.3, §1.4, §1.5 values to `globals.css`**

Exact values, all from the spec:

```css
--color-text-primary:  #E0F4FF;
--color-text-secondary:#8FC4D6;
--color-text-muted:    var(--color-text-secondary); /* alias; new code uses secondary */
--color-text-disabled: #54768F;                     /* replaces --color-text-faint */

--color-border:        rgba(255, 255, 255, 0.40);
--color-divider:       rgba(255, 255, 255, 0.09);   /* renames --color-border-subtle */
--color-border-strong: rgba(255, 255, 255, 0.52);

--color-danger:      #FF6B6B;
--color-danger-fill: #FF3B3B;

--radius-sm: 2px;  --radius-md: 4px;  --radius-lg: 6px;  --radius-full: 9999px;
/* --radius-xl removed: zero uses outside its own definition */

--fs-3xs: 9px;  --fs-2xs: 10px;
```

Shadows become black-only (strip the cyan ring from `--shadow-1` and the cyan glows from `--shadow-3`/`--shadow-4`). `--color-accent` and the `--ann-*` colours are untouched. Keep `--color-border-subtle` as an alias of `--color-divider` so Task 5 can retire the name in one place.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts && npx tsc --noEmit && npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/design/audit.ts src/lib/__tests__/design.audit.test.ts src/styles/globals.css
git commit -m "Raise every text and border token to its contrast floor, gated by a test"
```

Screenshots wait for Task 6, which builds the harness; the phase-1 PR carries them for every task at once.

---

### Task 4: Bundle the typeface and split the two font tokens

**Files:**
- Modify: `package.json`, `src/styles/globals.css`
- Test: `src/lib/__tests__/design.audit.test.ts`

**Interfaces:**
- Consumes: Task 2's `readDesignSources`.
- Produces: nothing new.

- [ ] **Step 1: Write the failing tests**

```ts
it('names a Japanese face in the UI stack and none in the tabular one', () => {
  const { globals } = readDesignSources(process.cwd())
  const t = parseTokenBlock(globals)
  expect(t.get('font-ui')).toContain('BIZ UDGothic')
  expect(t.get('font-ui')).toContain('JetBrains Mono')
  // --font-mono is for columns that must line up, where no Japanese appears.
  expect(t.get('font-mono')).not.toContain('BIZ UDGothic')
})

it('never ships font-display: swap, which would reflow the overlay at capture time', () => {
  const { globals } = readDesignSources(process.cwd())
  expect(globals).not.toMatch(/font-display:\s*swap/)
  expect(globals).toMatch(/font-display:\s*block/)
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts`
Expected: FAIL — `--font-ui` names no Japanese face and there is no `@font-face` at all.

- [ ] **Step 3: Add the dependency and the faces**

`npm i @fontsource/jetbrains-mono`. In `globals.css`, `@import` the Latin 400/500/600/**700** faces (700 because module CSS uses `font-weight: 700` in five places and a synthesised monospace bold has wrong advance widths), then set:

```css
--font-ui: 'JetBrains Mono', 'BIZ UDGothic', 'Yu Gothic UI', Meiryo,
           'Cascadia Code', Consolas, monospace;
--font-mono: 'JetBrains Mono', 'Cascadia Code', Consolas, monospace;
```

Override `font-display` to `block` for the imported faces. No CSP change is needed: `tauri.conf.json` declares no `font-src`, so it falls back to `default-src 'self'` and a bundled relative woff2 is same-origin.

- [ ] **Step 4: Bound the blank period (Review Focus 2)**

`font-display: block` has a ~3s block period and then falls back on its own, so a woff2 that never arrives degrades to Cascadia Code rather than leaving the UI blank permanently. Add a test asserting no `font-display: optional` or `fallback` crept in, and a comment in `globals.css` recording that the block period is the intended fallback window.

- [ ] **Step 5: Run to verify they pass**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts && npm run build`
Expected: PASS, and the build emits the woff2 files (not inlined — they are well over Vite's 4KB threshold).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/styles/globals.css src/lib/__tests__/design.audit.test.ts
git commit -m "Bundle JetBrains Mono and name the Japanese face instead of falling back into one"
```

---

### Task 5: Fold the colour literals onto tokens, gated

**Files:**
- Modify: `src/lib/design/audit.ts`, `src/lib/__tests__/design.audit.test.ts`, all 15 `*.module.css`, `src/routes/Gallery.tsx:584,588,598`, `src/routes/Editor.tsx:1578`
- Modify: `src/styles/globals.css` (retire `--color-text-faint` and `--color-border-subtle`)

**Interfaces:**
- Consumes: `findColorLiterals` (Task 1), `readDesignSources` (Task 2).
- Produces: `auditColorLiterals(modules, allowlist: Allowlist): Array<{ file: string; line: number; literal: string }>`; `type Allowlist = Record<string, number[]>` (file → permitted line numbers); exported `LITERAL_ALLOWLIST: Allowlist`.

- [ ] **Step 1: Write the failing test**

```ts
it('module CSS carries no colour literal outside the allowlist', () => {
  const { modules } = readDesignSources(process.cwd())
  expect(auditColorLiterals(modules, LITERAL_ALLOWLIST)).toEqual([])
})

it('allowlists only scrims over image pixels, hover tints, and the data-URI chevron', () => {
  // Contrast over arbitrary image content is indeterminate by construction,
  // and a custom property cannot be interpolated inside a data URI.
  expect(Object.keys(LITERAL_ALLOWLIST).sort()).toEqual([
    'src/components/Toolbar.module.css',
    'src/routes/Gallery.module.css',
    'src/routes/Pin.module.css',
    'src/routes/Recorder.module.css',
  ])
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts`
Expected: FAIL, listing ~111 literals.

- [ ] **Step 3: Substitute the literals**

Three near-identical blacks (`rgba(26,26,26,.85)`, `rgba(16,16,20,.72)`, `rgba(8,11,15,.72)`) collapse onto `--color-panel` with an alpha token; the 14 inline `rgba(34,211,238,…)` variants collapse onto `--color-accent` / `--color-accent-dim`; `#f5c542` (favourite star) → `--color-warning`; `#0f1117` (the previous design system's background) → `--color-panel`. Where a literal encodes something no token covers, add the token rather than allowlisting it. `globals.css` itself is not audited — it must hold the literals.

- [ ] **Step 4: Retire `--color-text-faint` (Review Focus 3)**

Replace its four TSX inline-style references (`Gallery.tsx:584,588,598` — one of which is the `thumb: null` placeholder — and `Editor.tsx:1578`) and all CSS references with `--color-text-secondary`, except genuinely disabled controls, which take `--color-text-disabled`. Then delete the token and the `--color-border-subtle` alias. Add to the gate:

```ts
it('no longer references the retired tokens anywhere', () => {
  const { globals, modules } = readDesignSources(process.cwd())
  for (const src of [globals, ...modules.map(m => m.css)]) {
    expect(src).not.toContain('--color-text-faint')
    expect(src).not.toContain('--color-border-subtle')
  }
})
```

A separate grep over `src/**/*.tsx` is needed for the inline styles, which the CSS-only audit cannot see — add it to this test.

- [ ] **Step 5: Retire the `font-size` bypasses too**

There are **28**, measured: 17×`10px`, 7×`9px`, 2×`14px`, 1×`12px`, 1×`11px`. The last four already have exact tokens (`--fs-md`, `--fs-sm`, `--fs-xs`) and are plain bypasses; the 10px and 9px cases take `--fs-2xs` and `--fs-3xs` from Task 3. **No size changes value** — only where it comes from. Extend the gate:

```ts
it('module CSS sets no font-size in raw pixels', () => {
  const { modules } = readDesignSources(process.cwd())
  for (const m of modules)
    expect(m.css, m.file).not.toMatch(/font-size:\s*\d+px/)
})
```

- [ ] **Step 6: Run to verify it passes**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts && npx tsc --noEmit && npm test`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src src/styles/globals.css
git commit -m "Fold the module CSS colour and font-size literals onto tokens and fail the build on new ones"
```

---

### Task 6: Commit the render harness

**Files:**
- Create: `scripts/ui-harness/{vite.config.ts,index.html,main.tsx,README.md}`, `scripts/ui-harness/stubs/*.ts`, `scripts/ui-harness/shoot.mjs`
- Modify: `package.json` (devDependency `playwright`; scripts `ui:harness`, `ui:shots`), `.gitignore` (ignore `scripts/ui-harness/shots/`)

**Interfaces:**
- Consumes: nothing.
- Produces: `npm run ui:shots` writes one PNG per route into `scripts/ui-harness/shots/`.

- [ ] **Step 1: Build the stub layer**

`App.tsx` and `main.tsx` call `getCurrentWebviewWindow()` at module scope and every route calls `ipc.*` on mount, so the harness aliases `@tauri-apps/api/{webviewWindow,event,window,dpi,app,core}` plus `@tauri-apps/plugin-{updater,process}` to stubs. The route is selected by `?w=<label>`, which is what `App.tsx` already branches on. `core.ts`'s `invoke` returns fixture data per command (gallery captures including one with `thumb: null` and two videos, an `AppSettings`, a monitor list, a PNG for `get_pending_image`) and `convertFileSrc(key, 'thumb')` maps to a local fixture.

- [ ] **Step 2: Build the screenshot script**

`shoot.mjs` visits each of the ten routes at the window sizes from `src-tauri/src/window.rs` and `tauri.conf.json` — main 800×700, editor 1100×700, settings 560×640, recorder 540×210, fixed-capture 420×360, plus quickmenu, toast, pin, overlay, scroll-progress — at `deviceScaleFactor: 2`, and fails the run if any route logs a page error.

- [ ] **Step 3: Run it against the current branch**

Run: `npm run ui:shots`
Expected: ten PNGs written, no page errors. This is the "after" set for phase 1; regenerate from `main` for the "before" set.

- [ ] **Step 4: Document why it exists**

`README.md`: this is how every finding in the spec was made — a Windows-only app with no Windows runner has no other way to see these screens — and it is the acceptance gate for both phases.

- [ ] **Step 5: Commit**

```bash
git add scripts/ui-harness package.json package-lock.json .gitignore
git commit -m "Commit the UI render harness the design pass is verified with"
```

---

### Task 7: Rewrite `design-system/MASTER.md`

**Files:**
- Modify: `design-system/MASTER.md`
- Modify: `CLAUDE.md` (a short "Design tokens" subsection pointing at the gate)

**Interfaces:** none.

- [ ] **Step 1: Replace the document with the shipping system**

It currently describes "Studio Dark" (`#0F1117`, Electric Blue `#4F8EF7`, Inter, 4–14px radii) — a design that has never shipped; the real one is "Techy Solid". Record the real palette **with its measured contrast figures**, both font stacks and why Japanese is a separate face, the three-step radius scale, and the accent rule from Task 8.

- [ ] **Step 2: Record where the values are enforced**

State that `src/lib/__tests__/design.audit.test.ts` is the gate and that changing a token means changing `TOKEN_FLOORS` deliberately, so the next person does not treat this document as advisory — being advisory is how it drifted.

- [ ] **Step 3: Commit**

```bash
git add design-system/MASTER.md CLAUDE.md
git commit -m "Rewrite MASTER.md to describe the design system that actually ships"
```

**Phase 1 ends here and is independently releasable.** Open the PR with the contrast table, the before/after screenshots from Task 6, and all four verification commands green.

---

### Task 8: Spend the accent only on active state

**Files:**
- Modify: `src/routes/{Gallery,Settings,FixedCapture,Recorder,Pin,Toast}.module.css`, `src/components/{Toolbar,HelpModal,Toast}.module.css`, `src/routes/Editor.module.css`
- Test: `src/lib/__tests__/design.audit.test.ts`

**Interfaces:** none new.

- [ ] **Step 1: Write the failing test (Review Focus 5)**

```ts
it('no transition or animation moves anything under prefers-reduced-motion', () => {
  // globals.css zeroes *duration* globally, which makes a transform snap
  // rather than not happen. Any new motion must be a property the query
  // can neutralise, not a transform on hover.
  const { modules } = readDesignSources(process.cwd())
  for (const m of modules)
    expect(m.css, m.file).not.toMatch(/:hover[^{]*\{[^}]*transform:\s*(translate|scale)/)
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/lib/__tests__/design.audit.test.ts`
Expected: FAIL, naming three real pre-existing sites in `src/components/Toolbar.module.css` — `.colorTrigger:hover` `scale(1.1)` (line 361), `.familySwatch:hover` `scale(1.4)` (382), `.shadeSwatch:hover` `scale(1.2)` (480). Under `prefers-reduced-motion` these still jump to their scaled size; only the duration was zeroed.

- [ ] **Step 2b: Make the three inert under the query**

Move the growth onto a property the query can neutralise, or wrap the three rules in `@media (prefers-reduced-motion: no-preference)`. Visual behaviour is unchanged for everyone else.

- [ ] **Step 3: Apply the accent rule**

The bright `--color-accent` marks "interactive, and currently active or selected" — nothing else. Counts, dates, metadata, section headers and hint prose → `--color-text-secondary`. Control borders → the neutral border tokens, accent borders only on the active control. **One accent-emphasised element per window:** in `Editor.module.css`, Save keeps `.hBtnPrimary` and Copy goes neutral (lines 131 and 421 already assert this intent in comments). Settings' small cyan section bar stays, as the one deliberate flourish.

Do **not** touch `QuickMenu.module.css:43` / `QuickMenu.tsx:153` — they already do exactly this.

- [ ] **Step 4: Run and screenshot**

Run: `npm test && npx tsc --noEmit && npm run ui:shots`
Expected: PASS, and the diff shows cyan confined to active controls.

- [ ] **Step 5: Commit**

```bash
git add src
git commit -m "Spend the accent only on active state"
```

---

### Task 9: Move the editor's F-key legend into its tooltip

**Files:**
- Modify: `src/components/Toolbar.tsx`, `src/components/Toolbar.module.css`

**Interfaces:**
- Consumes: the existing `TOOLS` table (`Toolbar.tsx:31`), which already carries `label`, `key` and `keyLabel`.
- Produces: nothing new.

- [ ] **Step 1: Remove the always-visible key label**

Thirteen key labels stacked vertically carry as much weight as the icons and read as a keyboard chart. The shortcut is already in each tool's `label` (`'Arrow (F1)'`), which is already the `title`, so the rail keeps icons only and the tooltip keeps telling the user the key. English, per CLAUDE.md.

- [ ] **Step 2: Verify and screenshot**

Run: `npx tsc --noEmit && npm test && npm run ui:shots`
Expected: PASS; the editor's rail is icons only.

- [ ] **Step 3: Commit**

```bash
git add src/components/Toolbar.tsx src/components/Toolbar.module.css
git commit -m "Keep the editor's tool rail to icons and leave the shortcut in the tooltip"
```

---

### Task 10: Gallery — middle truncation and one filter row

**Files:**
- Create: `src/lib/truncate.ts`
- Modify: `src/routes/Gallery.tsx`, `src/routes/Gallery.module.css`
- Test: `src/lib/__tests__/truncate.test.ts`

**Interfaces:**
- Produces: `truncateMiddle(text: string, max: number): string`.

- [ ] **Step 1: Write the failing test (Review Focus 1)**

```ts
it('keeps both ends so two captures can be told apart', () => {
  // The tail is the only distinguishing part of a clipse_YYMMDD_HHMMSS name.
  expect(truncateMiddle('clipse_261202_091233.png', 18)).toBe('clipse_2…091233.png')
})

it('returns the input untouched when it already fits', () => {
  expect(truncateMiddle('a.png', 18)).toBe('a.png')
  expect(truncateMiddle('', 18)).toBe('')
})

it('never returns more than max characters', () => {
  for (const n of [1, 2, 3, 5, 8, 18])
    expect(truncateMiddle('clipse_261202_091233.png', n).length).toBeLessThanOrEqual(n)
})

it('does not split a surrogate pair', () => {
  const s = '𝒞'.repeat(20) + '.png'
  expect([...truncateMiddle(s, 12)].every(c => c.codePointAt(0)! !== 0xfffd)).toBe(true)
})

it('handles non-ASCII names', () => {
  expect(truncateMiddle('スクリーンショット_20261202.png', 16)).toContain('…')
  expect(truncateMiddle('スクリーンショット_20261202.png', 16).endsWith('.png')).toBe(true)
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/lib/__tests__/truncate.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `truncateMiddle(text: string, max: number): string` in `src/lib/truncate.ts`**

Operate on code points (`[...text]`), not UTF-16 units. Keep the extension in the tail.

- [ ] **Step 4: Use it in `Gallery.tsx` and put the filters on one row**

Replace the CSS `text-overflow: ellipsis` on `.cardFilename` with `truncateMiddle`, keeping the full name in the existing `title`. Put the two filter groups on one row with clearer separation — the Important filter **stays tri-state** (`'all' | 'important' | 'other'`, `Gallery.tsx:39`); removing "Other" would delete a filter in a visual pass.

- [ ] **Step 5: Run to verify it passes**

Run: `npx vitest run src/lib/__tests__/truncate.test.ts && npx tsc --noEmit && npm test && npm run ui:shots`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/lib/truncate.ts src/lib/__tests__/truncate.test.ts src/routes/Gallery.tsx src/routes/Gallery.module.css
git commit -m "Truncate gallery filenames in the middle and put the filters on one row"
```

---

### Task 11: Settings — group each section's rows into one block

**Files:**
- Modify: `src/routes/Settings.tsx`, `src/routes/Settings.module.css`

**Interfaces:** none new.

- [ ] **Step 1: Replace one-card-per-row with one block per section**

The page is a stack of single-row bordered boxes, so rows that belong together do not group. Each `<section>`'s rows go in one bordered block separated by `--color-divider`; hints stay outside the block, below the row they explain. Section titles stay English; row labels keep `t(key, lang)` (CLAUDE.md).

- [ ] **Step 2: Verify and screenshot**

Run: `npx tsc --noEmit && npm test && npm run ui:shots`
Expected: PASS; Settings renders as grouped blocks in both `en` and `ja` (`?w=settings&lang=en`).

- [ ] **Step 3: Commit**

```bash
git add src/routes/Settings.tsx src/routes/Settings.module.css
git commit -m "Group each Settings section's rows into one block"
```

---

### Task 12: Toast — translatable copy, centred, language not stale

**Files:**
- Modify: `src/routes/Toast.tsx`, `src/routes/Toast.module.css`, `src/lib/i18n.ts`, `src-tauri/src/window.rs`

**Interfaces:**
- Consumes: `t(key, lang)` (`src/lib/i18n.ts`), `ipc.getSettings()`.
- Produces: new i18n keys `toastCopied`, `toastClickToEdit`.

- [ ] **Step 1: Write the failing test (Review Focus 4)**

```ts
it('has both toast strings in both languages', () => {
  for (const k of ['toastCopied', 'toastClickToEdit'] as const) {
    expect(t(k, 'en')).toBeTruthy()
    expect(t(k, 'ja')).toBeTruthy()
    expect(t(k, 'en')).not.toBe(k)
    expect(t(k, 'ja')).not.toBe(k)
  }
})

it('drops the exclamation mark', () => {
  expect(t('toastCopied', 'en')).not.toContain('!')
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/lib/__tests__/` (add to an existing i18n-adjacent test file if one fits)
Expected: FAIL — keys missing.

- [ ] **Step 3: Add the keys and use them**

The toast is the one prose-bearing window that never reads `AppSettings.language`, while six others do, and CLAUDE.md makes explanatory prose translatable. Replace "Copied to clipboard!" and "Click here if you want to edit" with terser copy through `t()`. Centre the content — its bottom third is currently empty.

- [ ] **Step 4: Re-read the language on each show, not once at prewarm (Review Focus 4)**

The toast window is prewarmed and reused, so reading the language once would show the old one for the rest of the session after a change in Settings. Re-read it in the existing `toast-show` handler, which already runs per capture; keep the last value so the first frame is never unstyled.

- [ ] **Step 5: Run to verify it passes**

Run: `npm test && npx tsc --noEmit && cargo check --all-targets --manifest-path src-tauri/Cargo.toml && npm run ui:shots`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/routes/Toast.tsx src/routes/Toast.module.css src/lib/i18n.ts src/lib/__tests__ src-tauri/src/window.rs
git commit -m "Make the capture toast terser, centred and translatable"
```

---

### Task 13: Fixed Capture, Recorder and Pin

**Files:**
- Modify: `src/routes/FixedCapture.module.css`, `src/routes/Recorder.module.css`, `src/routes/Pin.tsx`, `src/routes/Pin.module.css`

**Interfaces:** none new.

- [ ] **Step 1: Fixed Capture — one treatment for "selected"**

A 420×360 window currently shows three renderings of the same concept: a tinted fill (Ratio/Fixed-size), a cyan outline (16:9), and a solid cyan fill (Capture). Keep one selected treatment for the two segment groups and leave the solid fill to the primary action only, per Task 8's one-per-window rule.

- [ ] **Step 2: Recorder — centre the content**

A 540×210 window with its controls in a thin band and empty space above and below.

- [ ] **Step 3: Pin — give close a different weight from copy and crop**

Three same-weight cyan icons, one of which discards the pinned image. Close takes `--color-danger` on hover; copy and crop go neutral per Task 8.

- [ ] **Step 4: Verify and screenshot**

Run: `npx tsc --noEmit && npm test && npm run ui:shots`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/routes/FixedCapture.module.css src/routes/Recorder.module.css src/routes/Pin.tsx src/routes/Pin.module.css
git commit -m "One selected treatment in Fixed Capture, centre the Recorder, weight Pin's close"
```

---

## Phase 2 acceptance

Open the PR with: the four verification commands green, the colour-literal and contrast gates passing, a contrast table recomputed from the shipped tokens against all four surfaces, and before/after screenshots of all ten routes from `npm run ui:shots`.
