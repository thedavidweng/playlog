import type { CatalogGame, Ownership, Platform, PlayStatus, SourceCopy } from '../types'

export const STAGES = [
  'playing',
  'unfinished',
  'unplayed',
  'completed',
  'endless',
  'shelved',
  'dropped',
  'wishlist',
  'utility',
] as const

export type Stage = (typeof STAGES)[number]

export const RECENT_DAYS = 30

const OWNING = new Set<Ownership>(['owned', 'physical', 'game_key_card', 'dumped', 'free_claim'])

const STAGE_BY_STATUS: Record<Exclude<PlayStatus, 'backlog'>, Stage> = {
  playing: 'playing',
  completed: 'completed',
  shelved: 'shelved',
  dropped: 'dropped',
  wishlist: 'wishlist',
}

export function parseDay(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number)
  return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1)
}

export function daysAgo(day: string, now: Date): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.max(0, Math.round((today.getTime() - parseDay(day).getTime()) / 86_400_000))
}

export function isStarted(game: CatalogGame): boolean {
  return game.playtimeMinutes > 0 || game.recordings.length > 0 || Boolean(game.lastPlayedAt)
}

/** Latest day the game was filmed. Upload dates say nothing about when it was played. */
export function lastRecordedDay(game: CatalogGame): string | undefined {
  return game.recordings
    .flatMap((r) => (r.date && !r.isUploadDate ? [r.date] : []))
    .sort()
    .at(-1)
}

export function stageOf(game: CatalogGame, now: Date): Stage {
  if (game.tags.includes('utility')) return 'utility'
  if (game.status !== 'backlog') return STAGE_BY_STATUS[game.status]
  const isRecent = [game.lastPlayedAt, lastRecordedDay(game)].some(
    (day) => day && daysAgo(day, now) <= RECENT_DAYS,
  )
  if (isRecent) return 'playing'
  if (!isStarted(game)) return 'unplayed'
  return game.tags.includes('endless') ? 'endless' : 'unfinished'
}

export function isOwningCopy(copy: SourceCopy): boolean {
  return OWNING.has(copy.ownership)
}

export interface KnownTime {
  minutes: number
  isRecorded: boolean
}

/** Platform playtime, or recorded footage when that is missing or clearly shorter than what was filmed. */
export function knownTime(game: CatalogGame): KnownTime {
  const recorded = game.recordingDurationSec / 60
  const isRecorded = recorded > game.playtimeMinutes * 1.1
  return { minutes: isRecorded ? recorded : game.playtimeMinutes, isRecorded }
}

const PROTON_RUNS = new Set(['native', 'platinum', 'gold'])

export function runsOnLinux(game: CatalogGame): boolean {
  const linux = game.linux
  if (!linux) return false
  return Boolean(linux.native) || PROTON_RUNS.has(linux.proton ?? '')
}

export interface Progress {
  mainMinutes: number
  remainingMinutes: number
  ratio: number
}

export function progressOf(game: CatalogGame): Progress | undefined {
  const main = game.timeToBeat?.main
  if (!main || game.tags.includes('endless')) return undefined
  const { minutes } = knownTime(game)
  return {
    mainMinutes: main,
    remainingMinutes: Math.max(0, main - minutes),
    ratio: Math.min(1, minutes / main),
  }
}

export type Holding = 'mine' | 'all' | 'recorded' | Ownership

export interface LibraryFilter {
  holding: Holding
  platform: Platform | 'all'
  account: string
  linux: 'all' | 'runs'
  query: string
}

export function searchKey(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function initials(title: string): string {
  return searchKey(title)
    .split(' ')
    .map((w) => (/^(\d+|[ivx]+)$/.test(w) ? w : w.charAt(0)))
    .join('')
}

const indexCache = new WeakMap<CatalogGame, { titles: string[]; text: string; short: string }>()

function searchIndex(game: CatalogGame) {
  let index = indexCache.get(game)
  if (!index) {
    const titles = [game.title, game.titleEn, game.titleZh]
      .filter((t): t is string => Boolean(t))
      .map(searchKey)
    const text = [
      ...titles,
      ...game.copies.map((c) => searchKey(`${c.account} ${c.title}`)),
      ...game.playlists.map((p) => searchKey(p.title)),
    ].join(' ')
    index = { titles, text, short: initials(game.titleEn ?? game.title) }
    indexCache.set(game, index)
  }
  return index
}

/** 0 means no match; higher ranks first. */
export function searchRank(game: CatalogGame, query: string): number {
  const q = searchKey(query)
  if (!q) return 1
  const { titles, text, short } = searchIndex(game)
  if (titles.includes(q)) return 5
  if (titles.some((t) => t.startsWith(q))) return 4
  const compact = q.replaceAll(' ', '')
  if (compact.length >= 2 && short.startsWith(compact)) return 3
  const words = q.split(' ')
  if (titles.some((t) => words.every((w) => t.includes(w)))) return 2
  return words.every((w) => text.includes(w)) ? 1 : 0
}

export function matchesFilter(game: CatalogGame, f: LibraryFilter): boolean {
  if (searchRank(game, f.query) === 0) return false
  if (f.linux === 'runs' && !runsOnLinux(game)) return false
  const holding = f.query.trim() && f.holding === 'mine' ? 'all' : f.holding
  if (holding === 'recorded' && game.recordings.length === 0) return false

  const copyFits = game.copies.some(
    (c) =>
      (f.platform === 'all' || c.platform === f.platform) &&
      (f.account === 'all' || c.account === f.account) &&
      (holding === 'all' ||
        holding === 'recorded' ||
        (holding === 'mine' ? isOwningCopy(c) : c.ownership === holding)),
  )
  if (copyFits) return true
  if (f.account !== 'all') return false
  const platformFits = f.platform === 'all' || game.platforms.includes(f.platform)
  if (holding === 'mine') return platformFits && (isStarted(game) || game.status !== 'backlog')
  if (holding === 'all' || holding === 'recorded') return platformFits
  return holding === 'recorded_only' && platformFits && game.primaryOwnership === 'recorded_only'
}
