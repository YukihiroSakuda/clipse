import { describe, expect, it } from 'vitest'
import { t } from '../i18n'

describe('capture toast copy', () => {
  it('has both strings in both languages', () => {
    for (const k of ['toastCopied', 'toastClickToEdit'] as const) {
      for (const lang of ['en', 'ja'] as const) {
        expect(t(k, lang), `${k}/${lang}`).toBeTruthy()
        // A missing key falls through to the key itself in some i18n helpers;
        // this is the surface shown after every single capture.
        expect(t(k, lang)).not.toBe(k)
      }
    }
  })

  it('drops the exclamation mark', () => {
    expect(t('toastCopied', 'en')).not.toContain('!')
    expect(t('toastCopied', 'ja')).not.toContain('!')
    expect(t('toastCopied', 'ja')).not.toContain('！')
  })

  it('is terser than the English it replaces', () => {
    // "Copied to clipboard!" / "Click here if you want to edit"
    expect(t('toastCopied', 'en').length).toBeLessThan(20)
    expect(t('toastClickToEdit', 'en').length).toBeLessThan(30)
  })
})
