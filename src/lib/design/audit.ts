import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { findVarReferences, parseTokenBlock } from './tokens'

/**
 * The design audit: the checks that hold the shipping stylesheets to the
 * system they claim to implement.
 *
 * It reads real files, so it lives apart from the pure helpers in `tokens.ts`
 * and `contrast.ts` and is imported only by `design.audit.test.ts`. That test
 * is the gate, which means `npm test` is the gate, which means CI already runs
 * it without a workflow step of its own.
 */

export type ModuleSource = { file: string; css: string }

const GLOBALS = join('src', 'styles', 'globals.css')

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.module.css')) out.push(full)
  }
  return out
}

/**
 * Loads `globals.css` and every `*.module.css` under `src/`.
 *
 * `file` is repo-relative with forward slashes whatever the platform, so a
 * failure names the same path on Windows as it does in CI.
 */
export function readDesignSources(root: string): { globals: string; modules: ModuleSource[] } {
  const files = walk(join(root, 'src'), []).sort()
  return {
    globals: readFileSync(join(root, GLOBALS), 'utf8'),
    modules: files.map((f) => ({
      file: relative(root, f).split(sep).join('/'),
      css: readFileSync(f, 'utf8'),
    })),
  }
}

/**
 * Every `var(--x)` in the module stylesheets whose `--x` no token defines.
 *
 * An undefined custom property does not error — the declaration is simply
 * dropped and the element inherits, which looks like a styling choice. Three
 * of these were shipping when this check was written.
 *
 * **References carrying a fallback are exempt.** `var(--swatch, #888)` in
 * `Toolbar.module.css` is fed at runtime from `ColorSwatchPicker`'s inline
 * style, so `--swatch` is correctly not a token; the fallback is the author
 * saying so. Only a bare `var(--x)` is required to resolve.
 *
 * Module CSS defines no tokens of its own (verified), so `globals.css` is the
 * only source consulted; a locally-defined token would show up here as a false
 * positive, and the failure names it, so it is diagnosable rather than
 * mysterious.
 */
export function auditUndefinedVars(
  globalsCss: string,
  modules: ModuleSource[],
): Array<{ file: string; line: number; name: string }> {
  const defined = parseTokenBlock(globalsCss)
  const out: Array<{ file: string; line: number; name: string }> = []
  for (const { file, css } of modules) {
    for (const { name, line, hasFallback } of findVarReferences(css)) {
      if (!hasFallback && !defined.has(name)) out.push({ file, line, name })
    }
  }
  return out
}
