import { type Lang, UI_COPY } from './i18n'
import { daysAgo, parseDay } from './stage'

export function formatHours(minutes: number, lang: Lang): string {
  const hours = minutes / 60
  const value =
    hours < 10 ? String(Math.round(hours * 10) / 10) : Math.round(hours).toLocaleString('en-US')
  return UI_COPY[lang].hours(value === '0' && minutes > 0 ? '0.1' : value)
}

export function formatDurationSec(seconds?: number): string {
  if (!seconds || seconds <= 0) return ''
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = String(seconds % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

export function formatDay(day: string, lang: Lang, now: Date): string {
  const ago = daysAgo(day, now)
  if (ago === 0) return UI_COPY[lang].today
  if (ago === 1) return UI_COPY[lang].yesterday
  const locale = lang === 'zh' ? 'zh-CN' : 'en-US'
  const options: Intl.DateTimeFormatOptions =
    ago < 300 ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short' }
  return parseDay(day).toLocaleDateString(locale, options)
}

export function formatMonth(month: string, lang: Lang): string {
  return parseDay(`${month}-01`).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: 'long',
  })
}

export function ytThumbUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
