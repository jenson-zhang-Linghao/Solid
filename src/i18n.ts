import { useSyncExternalStore } from 'react'
import english from './locales/en.json'

export type Language = 'zh-CN' | 'en'
const preferenceKey = 'solid.language'
const listeners = new Set<() => void>()
const catalog: Readonly<Record<string, string>> = english

function validLanguage(value: string | null): Language | undefined {
  if (value === 'en') return 'en'
  if (value === 'zh' || value === 'zh-CN') return 'zh-CN'
}

function initialLanguage(): Language {
  if (typeof window === 'undefined') return 'zh-CN'
  const requested = validLanguage(new URLSearchParams(window.location.search).get('lang'))
  if (requested) return requested
  try {
    const stored = validLanguage(window.localStorage.getItem(preferenceKey))
    if (stored) return stored
  } catch { /* A private browsing policy can disable storage. */ }
  return import.meta.env.MODE === 'demo' && !navigator.language.toLowerCase().startsWith('zh') ? 'en' : 'zh-CN'
}

let language = initialLanguage()
if (typeof document !== 'undefined') document.documentElement.lang = language

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const currentLanguage = () => language
export const useLanguage = () => useSyncExternalStore(subscribe, currentLanguage)

export function setLanguage(next: Language) {
  if (language === next) return
  language = next
  document.documentElement.lang = next
  try {
    localStorage.setItem(preferenceKey, next)
  } catch { /* The language still changes for the current session. */ }
  const url = new URL(location.href)
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', next)
    history.replaceState(history.state, '', url)
  }
  listeners.forEach((listener) => listener())
}

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const normalize = (value: string) => value.trim().replace(/[\t\r\n ]{2,}/g, ' ')
const patterns = Object.entries(catalog).flatMap(([source, translation]) => {
  const slots = [...source.matchAll(/\{(\d+)\}/g)].map((match) => match[1])
  if (!slots.length) return []
  const parts = source.split(/\{\d+\}/).map(escapePattern)
  return [{ pattern: new RegExp('^' + parts.join('([\\s\\S]+?)') + '$'), translation, slots }]
})

export function ui<T>(value: T): T {
  if (language !== 'en' || typeof value !== 'string' || !/\p{Script=Han}/u.test(value)) return value
  const key = normalize(value)
  let translated = Object.hasOwn(catalog, key) ? catalog[key] : undefined
  if (translated === undefined) {
    for (const { pattern, translation, slots } of patterns) {
      const match = key.match(pattern)
      if (!match) continue
      translated = translation.replace(/\{(\d+)\}/g, (_, slot) => match[slots.indexOf(slot) + 1] ?? '')
      break
    }
  }
  return (translated === undefined ? value : value.replace(value.trim(), () => translated ?? key)) as T
}

export function formatMessage(source: string, ...values: (string | number)[]) {
  const key = normalize(source)
  const template = language === 'en' && Object.hasOwn(catalog, key) ? catalog[key] : source
  return template.replace(/\{(\d+)\}/g, (slot, index) => String(values[Number(index)] ?? slot))
}
