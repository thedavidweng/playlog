import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { Platform, PlayStatus, SourceCopy, SourceSnapshot } from '../types'

interface RaCompletionEntry {
  GameID: number
  Title: string
  ConsoleName: string
  MaxPossible?: number
  NumAwarded?: number
  NumAwardedHardcore?: number
  MostRecentAwardedDate?: string | null
  HighestAwardKind?: string | null
  HighestAwardDate?: string | null
}

interface RaCompletionResponse {
  Count?: number
  Total?: number
  Results?: RaCompletionEntry[]
}

interface RaRecentEntry {
  GameID: number
  Title: string
  ConsoleName: string
  LastPlayed?: string
  NumPossibleAchievements?: number
  NumAchieved?: number
}

const COMPLETED_AWARDS = new Set(['beaten-softcore', 'beaten-hardcore', 'completed', 'mastered'])

export function mapRaAwardToStatus(kind?: string | null): PlayStatus | undefined {
  if (!kind) return undefined
  return COMPLETED_AWARDS.has(kind) ? 'completed' : undefined
}

function mapRaConsoleToPlatform(consoleName?: string): Platform {
  const c = (consoleName ?? '').toLowerCase()
  if (c.includes('playstation portable') || c === 'psp') return 'psp'
  if (c.includes('playstation 2') || c === 'ps2') return 'ps2'
  if (c.includes('playstation 3') || c === 'ps3') return 'ps3'
  if (c.includes('playstation 4') || c === 'ps4') return 'ps4'
  if (c.includes('playstation 5') || c === 'ps5') return 'ps5'
  if (c.includes('playstation') || c === 'ps1' || c === 'psx') return 'ps1'
  if (c.includes('nintendo 64') || c === 'n64') return 'n64'
  if (c.includes('wii u')) return 'wii-u'
  if (c.includes('wii')) return 'wii'
  if (c.includes('switch')) return 'nintendo-switch'
  return 'other'
}

export async function syncRetroAchievements(dataDir: string): Promise<void> {
  const apiKey = process.env.RETROACHIEVEMENTS_API_KEY
  const username = process.env.RETROACHIEVEMENTS_USERNAME
  if (!apiKey || !username) {
    throw new Error('RETROACHIEVEMENTS_API_KEY and RETROACHIEVEMENTS_USERNAME are required')
  }

  const byGameId = new Map<string, SourceCopy>()

  const recentUrl =
    `https://retroachievements.org/API/API_GetUserRecentlyPlayedGames.php` +
    `?u=${encodeURIComponent(username)}&y=${encodeURIComponent(apiKey)}&c=50`
  const recentRes = await fetch(recentUrl)
  if (!recentRes.ok) {
    throw new Error(`RetroAchievements recently played failed: ${recentRes.status}`)
  }
  const recentList = (await recentRes.json()) as RaRecentEntry[]
  for (const entry of recentList) {
    if (!entry.Title) continue
    const id = String(entry.GameID)
    const copy: SourceCopy = {
      title: entry.Title.trim(),
      platform: mapRaConsoleToPlatform(entry.ConsoleName),
      account: entry.ConsoleName || 'RetroAchievements',
      ownership: 'owned',
      externalId: id,
    }
    if (entry.LastPlayed) copy.lastPlayedAt = entry.LastPlayed.slice(0, 10)
    if (entry.NumPossibleAchievements && entry.NumPossibleAchievements > 0) {
      copy.note = `${entry.NumAchieved ?? 0}/${entry.NumPossibleAchievements} achievements`
    }
    byGameId.set(id, copy)
  }

  let offset = 0
  const count = 500
  while (true) {
    const compUrl =
      `https://retroachievements.org/API/API_GetUserCompletionProgress.php` +
      `?u=${encodeURIComponent(username)}&y=${encodeURIComponent(apiKey)}&c=${count}&o=${offset}`
    const compRes = await fetch(compUrl)
    if (!compRes.ok) {
      throw new Error(`RetroAchievements completion progress failed: ${compRes.status}`)
    }
    const comp = (await compRes.json()) as RaCompletionResponse
    const results = comp.Results ?? []
    if (results.length === 0) break

    for (const entry of results) {
      if (!entry.Title) continue
      const id = String(entry.GameID)
      const prev = byGameId.get(id)
      const statusHint = mapRaAwardToStatus(entry.HighestAwardKind)
      const lastDate =
        prev?.lastPlayedAt ??
        entry.MostRecentAwardedDate?.slice(0, 10) ??
        entry.HighestAwardDate?.slice(0, 10)
      const awarded = Math.max(entry.NumAwarded ?? 0, entry.NumAwardedHardcore ?? 0)
      const note =
        entry.MaxPossible && entry.MaxPossible > 0
          ? `${awarded}/${entry.MaxPossible} achievements${entry.HighestAwardKind ? ` (${entry.HighestAwardKind})` : ''}`
          : prev?.note

      const copy: SourceCopy = {
        title: entry.Title.trim(),
        platform: mapRaConsoleToPlatform(entry.ConsoleName),
        account: entry.ConsoleName || 'RetroAchievements',
        ownership: 'owned',
        externalId: id,
      }
      if (lastDate) copy.lastPlayedAt = lastDate
      if (statusHint) copy.statusHint = statusHint
      if (note) copy.note = note
      byGameId.set(id, copy)
    }

    offset += results.length
    if (results.length < count || (comp.Total !== undefined && offset >= comp.Total)) break
  }

  const items = [...byGameId.values()].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'retroachievements',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(join(dataDir, 'sources/retro.json'), `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(`synced retroachievements: ${items.length} games`)
}
