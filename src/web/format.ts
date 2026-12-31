import type { Ownership, Platform, PlayStatus } from '../types'

export const PLATFORM_LABELS: Record<Platform, string> = {
  steam: 'Steam',
  epic: 'Epic',
  gog: 'GOG',
  xbox: 'Xbox',
  'nintendo-switch': 'Switch',
  playstation: 'PlayStation',
  retro: 'Retro',
  'amazon-luna': 'Luna',
  ea: 'EA',
  ubisoft: 'Ubisoft',
  other: 'Other',
}

export const OWNERSHIP_LABELS: Record<Ownership, string> = {
  owned: 'Owned',
  physical: 'Physical',
  game_key_card: 'Game-Key Card',
  free_claim: 'Free Claim',
  family_shared: 'Family Shared',
  subscription: 'Subscription',
  recorded_only: 'Recorded',
}

export const STATUS_LABELS: Record<PlayStatus, string> = {
  playing: 'Playing',
  completed: 'Completed',
  backlog: 'Backlog',
  shelved: 'Shelved',
  dropped: 'Dropped',
  wishlist: 'Wishlist',
}

export function formatHours(minutes: number): string {
  if (minutes <= 0) return '0 h'
  const hours = minutes / 60
  if (hours < 10) return `${hours.toFixed(1)} h`
  return `${Math.round(hours).toLocaleString()} h`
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

export function formatTotalRecordingHours(seconds: number): string {
  const hours = seconds / 3600
  if (hours < 10) return `${hours.toFixed(1)} h`
  return `${Math.round(hours).toLocaleString()} h`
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
