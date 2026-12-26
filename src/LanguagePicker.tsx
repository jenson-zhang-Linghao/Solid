import { Languages } from 'lucide-react'
import { setLanguage, ui, useLanguage, type Language } from './i18n'

export function LanguagePicker() {
  const language = useLanguage()
  return (
    <label className="language-picker">
      <Languages size={16} aria-hidden="true" />
      <select aria-label={ui('界面语言')} value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
        <option value="en" lang="en">English</option>
        <option value="zh-CN" lang="zh-CN">简体中文</option>
      </select>
    </label>
  )
}
