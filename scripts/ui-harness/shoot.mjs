// Screenshots every route at its real window size. See README.md.
//
// playwright-core, not playwright: the full package downloads a browser on
// install, which would slow every `npm ci` including both CI jobs, for a tool
// CI never runs. The browser is supplied instead — CLIPSE_CHROMIUM, or
// whatever PLAYWRIGHT_BROWSERS_PATH already provides.
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const OUT = join(here, 'shots')
const BASE = process.env.CLIPSE_HARNESS_URL ?? 'http://127.0.0.1:5199'

// label -> the size window.rs / tauri.conf.json actually builds it at.
const ROUTES = [
  ['gallery', 'main', 800, 700],
  ['editor', 'editor-1', 1100, 700],
  ['settings', 'settings', 560, 640],
  ['settings-en', 'settings', 560, 640, 'en'],
  ['recorder', 'recorder', 540, 210],
  ['fixed-capture', 'fixed-capture', 420, 360],
  ['quickmenu', 'quickmenu', 240, 360],
  ['toast', 'toast', 340, 104],
  ['pin', 'pin-1', 520, 360],
  ['overlay', 'overlay-g1-0', 960, 600],
  ['scroll-progress', 'scroll-progress', 280, 90],
]

const browser = await chromium.launch({
  executablePath: process.env.CLIPSE_CHROMIUM || undefined,
})
mkdirSync(OUT, { recursive: true })

let failed = 0
for (const [name, label, width, height, lang] of ROUTES) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    // A missing favicon is the browser asking, not the app failing. A failed
    // resource is reported by the response handler below, which names it —
    // "Failed to load resource" on its own sends you guessing.
    const text = m.text()
    if (text.includes('favicon') || text.includes('Failed to load resource')) return
    errors.push(text.slice(0, 140))
  })
  page.on('response', (r) => {
    if (r.status() < 400) return
    if (r.url().includes('favicon')) return
    errors.push(`${r.status()} ${r.url().replace(BASE, '')}`)
  })

  const url = `${BASE}/?w=${label}${lang ? `&lang=${lang}` : ''}`
  await page.goto(url, { waitUntil: 'networkidle' })
  // The bundled woff2 uses font-display: block, so wait for it rather than
  // screenshotting the blocked first paint.
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `${name}.png`) })

  if (errors.length) failed++
  console.log(`${name.padEnd(16)} ${width}x${height}${errors.length ? `  ERRORS: ${errors.slice(0, 2).join(' | ')}` : ''}`)
  await ctx.close()
}

await browser.close()
console.log(`\n${ROUTES.length} shots -> ${OUT}`)
// A route that threw is a route whose screenshot is a lie about the app.
if (failed) {
  console.error(`${failed} route(s) logged errors`)
  process.exit(1)
}
