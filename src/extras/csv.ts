import { join } from 'node:path'

import type { Catalog, CatalogGame, Ownership, Platform, PlayStatus } from '../types'

export type CsvFormat = 'backloggd' | 'infinite-backlog' | 'howlongtobeat'
export type CsvScope = 'core' | 'switch-retro' | 'all'

const CORE_OWNERSHIPS = new Set<Ownership>(['owned', 'physical', 'game_key_card', 'dumped'])

const BACKLOGGD_STATUS: Record<PlayStatus, string> = {
  playing: 'Playing',
  completed: 'Played',
  backlog: 'Backlog',
  shelved: 'Backlog',
  dropped: 'Played',
  wishlist: 'Wishlist',
}

const IB_STATUS: Record<PlayStatus, string> = {
  playing: 'Playing',
  completed: 'Completed',
  backlog: 'Backlog',
  shelved: 'On Hold',
  dropped: 'Dropped',
  wishlist: 'Wishlist',
}

const CONSOLE_ARCHIVE_PLATFORMS = new Set<Platform>([
  'nintendo-switch',
  'psp',
  'ps1',
  'ps2',
  'ps3',
  'ps4',
  'ps5',
  'n64',
  'wii',
  'wii-u',
])

const PLATFORM_EXPORT_NAME: Record<Platform, string> = {
  steam: 'PC (Steam)',
  epic: 'PC (Epic)',
  gog: 'PC (GOG)',
  xbox: 'Xbox',
  playstation: 'PlayStation',
  'nintendo-switch': 'Nintendo Switch',
  psp: 'PSP',
  ps1: 'PlayStation 1',
  ps2: 'PlayStation 2',
  ps3: 'PlayStation 3',
  ps4: 'PlayStation 4',
  ps5: 'PlayStation 5',
  n64: 'Nintendo 64',
  wii: 'Wii',
  'wii-u': 'Wii U',
  'amazon-games': 'PC (Amazon Games)',
  'amazon-luna': 'Amazon Luna',
  ea: 'PC (EA)',
  ubisoft: 'PC (Ubisoft)',
  'meta-quest': 'Meta Quest',
  ios: 'iOS',
  other: 'PC / Other',
}

function csvCell(value: string | number | undefined): string {
  if (value === undefined || value === null) return ''
  const s = String(value)
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`
  }
  return s
}

function filterGamesByScope(games: CatalogGame[], scope: CsvScope): CatalogGame[] {
  if (scope === 'all') return games
  if (scope === 'switch-retro') {
    return games.filter((g) => g.platforms.some((p) => CONSOLE_ARCHIVE_PLATFORMS.has(p)))
  }
  return games.filter(
    (g) =>
      CORE_OWNERSHIPS.has(g.primaryOwnership) ||
      g.status === 'playing' ||
      g.status === 'completed' ||
      g.playtimeMinutes > 0 ||
      g.recordings.length > 0,
  )
}

export function renderGamesCsv(
  games: CatalogGame[],
  format: CsvFormat,
  scope: CsvScope = 'core',
): string {
  const selected = filterGamesByScope(games, scope)

  if (format === 'backloggd') {
    const header = ['Name', 'Platform', 'Status', 'Rating', 'Review', 'Hours', 'LastPlayed']
    const rows = selected.map((g) => {
      const plat =
        g.platforms.length > 0
          ? g.platforms.map((p) => PLATFORM_EXPORT_NAME[p]).join('; ')
          : 'Other'
      const hours = g.playtimeMinutes > 0 ? (g.playtimeMinutes / 60).toFixed(1) : ''
      return [
        csvCell(g.titleEn ?? g.title),
        csvCell(plat),
        csvCell(BACKLOGGD_STATUS[g.status]),
        csvCell(g.rating !== undefined ? g.rating.toFixed(1) : ''),
        csvCell(g.review ?? ''),
        csvCell(hours),
        csvCell(g.lastPlayedAt ?? ''),
      ].join(',')
    })
    return `${header.join(',')}\n${rows.join('\n')}\n`
  }

  if (format === 'howlongtobeat') {
    const header = ['Title', 'Platform', 'Status', 'PlaytimeHours', 'CompletedDate', 'Review']
    const rows = selected.map((g) => {
      const plat = g.platforms.length > 0 ? PLATFORM_EXPORT_NAME[g.platforms[0]] : 'Other'
      const hours = g.playtimeMinutes > 0 ? (g.playtimeMinutes / 60).toFixed(1) : ''
      return [
        csvCell(g.titleEn ?? g.title),
        csvCell(plat),
        csvCell(IB_STATUS[g.status]),
        csvCell(hours),
        csvCell(g.completedAt ?? ''),
        csvCell(g.review ?? ''),
      ].join(',')
    })
    return `${header.join(',')}\n${rows.join('\n')}\n`
  }

  // infinite-backlog / universal normalized format (one row per platform copy)
  const header = [
    'Title',
    'TitleZh',
    'Platform',
    'Account',
    'Format',
    'Status',
    'PlaytimeHours',
    'LastPlayed',
    'RecordingsCount',
    'SteamAppId',
  ]
  const rows: string[] = []
  for (const g of selected) {
    const copies =
      g.copies.length > 0
        ? g.copies
        : [
            {
              platform: g.platforms[0] ?? 'other',
              account: 'Recorded',
              ownership: g.primaryOwnership,
              playtimeMinutes: g.playtimeMinutes,
              lastPlayedAt: g.lastPlayedAt,
            },
          ]
    for (const c of copies) {
      if (scope === 'switch-retro' && !CONSOLE_ARCHIVE_PLATFORMS.has(c.platform)) {
        continue
      }
      const hours =
        c.playtimeMinutes && c.playtimeMinutes > 0 ? (c.playtimeMinutes / 60).toFixed(1) : ''
      rows.push(
        [
          csvCell(g.titleEn ?? g.title),
          csvCell(g.titleZh ?? ''),
          csvCell(PLATFORM_EXPORT_NAME[c.platform]),
          csvCell(c.account),
          csvCell(c.ownership),
          csvCell(IB_STATUS[g.status]),
          csvCell(hours),
          csvCell(c.lastPlayedAt ?? g.lastPlayedAt ?? ''),
          csvCell(g.recordings.length),
          csvCell(g.steamAppId ?? ''),
        ].join(','),
      )
    }
  }
  return `${header.join(',')}\n${rows.join('\n')}\n`
}

const DOWNLOADS: Array<[string, CsvFormat, CsvScope]> = [
  ['playlog-backloggd.csv', 'backloggd', 'core'],
  ['playlog-infinite-backlog.csv', 'infinite-backlog', 'core'],
  ['playlog-switch-retro.csv', 'infinite-backlog', 'switch-retro'],
]

export async function writeDownloads({ games }: Catalog, outDir: string): Promise<void> {
  for (const [name, format, scope] of DOWNLOADS) {
    await Bun.write(join(outDir, name), renderGamesCsv(games, format, scope))
  }
}
