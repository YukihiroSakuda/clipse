import { useEffect, useState } from 'react'
import { ipc } from './ipc'
import type { Lang } from './i18n'

/**
 * The app language (Settings → Language), for components that show
 * translatable prose. Starts on the shipped default (`ja`, see
 * `AppSettings::default`) so the first frame is already right for most users;
 * the settings fetch corrects it for anyone who switched.
 *
 * `refreshKey` re-runs the fetch when it changes. A window that is **prewarmed
 * and reused** — the toast, the quick menu — mounts once and would otherwise
 * hold whatever the language was at startup for the rest of the session, so a
 * user who switches language in Settings keeps seeing the old one after every
 * capture. Those windows pass the same counter they use to restart their
 * entrance animation. Windows built per use need no argument.
 */
export function useLang(refreshKey?: number): Lang {
  const [lang, setLang] = useState<Lang>('ja')
  useEffect(() => {
    ipc.getSettings().then((s) => setLang(s.language)).catch(() => {})
  }, [refreshKey])
  return lang
}
