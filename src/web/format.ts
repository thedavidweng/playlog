import type { Lang } from './i18n'
import { UI_COPY } from './i18n'

export function formatHours(minutes: number, lang: Lang = 'en'): string {
  const unit = UI_COPY[lang].hoursUnit
  if (minutes <= 0) return `0 ${unit}`
  const hours = minutes / 60
  if (hours < 10) return `${hours.toFixed(1)} ${unit}`
  return `${Math.round(hours).toLocaleString()} ${unit}`
}

export function formatDurationSec(seconds?: number): string {
  if (!seconds || seconds <= 0) return ''
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatTotalRecordingHours(seconds: number, lang: Lang = 'en'): string {
  const unit = UI_COPY[lang].hoursUnit
  const hours = seconds / 3600
  if (hours < 10) return `${hours.toFixed(1)} ${unit}`
  return `${Math.round(hours).toLocaleString()} ${unit}`
}

export function formatShortDate(iso?: string): string {
  if (!iso) return ''
  return iso.slice(0, 10)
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
