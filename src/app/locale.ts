import { type LanguagePref, LOCALES, type Locale, resolveLocale } from '../core/i18n/locale.ts'

/** `?lang=fr` in the address, as the French page links here: the language of this visit, never saved. */
export function askedLocale(): Locale | undefined {
  const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lang')
  return LOCALES.find((l) => l === asked)
}

/** Takes `?lang=` out of the address: a language picked here wins over it, after a reload too. */
export function forgetAskedLocale(): void {
  if (typeof location === 'undefined') return
  const url = new URL(location.href)
  if (!url.searchParams.has('lang')) return
  url.searchParams.delete('lang')
  history.replaceState(history.state, '', url)
}

/** The interface language: the one the address asks for, else the one picked in Settings (it can be the system's), else English. */
export const shownLocale = (picked: LanguagePref | undefined): Locale =>
  askedLocale() ?? resolveLocale(picked, typeof navigator === 'undefined' ? [] : navigator.languages)
