import { useSyncExternalStore } from 'react'
import english from './locales/en.json'
import cadEnglish from './locales/en-cad.json'
import exampleEnglish from './locales/en-examples.json'
import serviceEnglish from './locales/en-services.json'

export type Language = 'zh-CN' | 'en'
const preferenceKey = 'solid.language'
const listeners = new Set<() => void>()
const catalog: Readonly<Record<string, string>> = { ...english, ...cadEnglish, ...exampleEnglish, ...serviceEnglish }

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
export const formatDateTime = (value: number) => new Date(value).toLocaleString(language)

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
const hasHan = /\p{Script=Han}/u
const patterns = Object.entries(catalog).flatMap(([source, translation]) => {
  const slots = [...source.matchAll(/\{(\d+)\}/g)].map((match) => match[1])
  if (!slots.length || !hasHan.test(source)) return []
  const parts = source.split(/\{\d+\}/)
  return [{
    pattern: new RegExp('^' + parts.map(escapePattern).join('([\\s\\S]*?)') + '$'),
    translation,
    slots,
    specificity: parts.join('').length,
  }]
}).sort((a, b) => b.specificity - a.specificity)

const separators = /([ \t]+[·↔/][ \t]+|\n|、)/

function translate(key: string): string {
  if (!hasHan.test(key)) return key
  if (Object.hasOwn(catalog, key)) return catalog[key]

  for (const { pattern, translation, slots } of patterns) {
    const match = key.match(pattern)
    if (!match) continue
    return translation.replace(/\{(\d+)\}/g, (placeholder, slot) => {
      const value = match[slots.indexOf(slot) + 1]
      return value === undefined ? placeholder : translate(value.trim())
    })
  }

  const tagged = key.match(/^(.+?)\s*(\d+[A-Za-z]?|[A-Z](?:\s*\([^)]+\))?)$/u)
  if (tagged && Object.hasOwn(catalog, tagged[1])) return `${catalog[tagged[1]]} ${tagged[2]}`

  // Translate recognized pieces of a composite label.
  const segments = key.split(separators)
  if (segments.length > 1) {
    const translated = segments.map((segment, index) => index % 2 ? segment : translate(segment.trim()))
    if (translated.some((segment, index) => index % 2 === 0 && segment !== segments[index].trim())) {
      return translated.map((segment, index) => index % 2 && segment === '、' ? ', ' : segment).join('')
    }
  }
  return key
}

export function ui<T>(value: T): T {
  if (language !== 'en' || typeof value !== 'string' || !hasHan.test(value)) return value
  const key = normalize(value)
  const translated = translate(key)
  return (translated === key ? value : value.replace(value.trim(), () => translated)) as T
}

export function formatMessage(source: string, ...values: (string | number)[]) {
  const key = normalize(source)
  const template = language === 'en' && Object.hasOwn(catalog, key) ? catalog[key] : source
  return template.replace(/\{(\d+)\}/g, (slot, index) => String(values[Number(index)] ?? slot))
}
