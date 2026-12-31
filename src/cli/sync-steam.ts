import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { SourceCopy, SourceSnapshot } from '../types'

interface SteamGameApi {
  appid: number
  name?: string
  playtime_forever?: number
  rtime_last_played?: number
}

interface SteamOwnedResponse {
  response?: {
    games?: SteamGameApi[]
  }
}

interface SteamRecentResponse {
  response?: {
    games?: SteamGameApi[]
  }
}

interface PublicRecentItem {
  appId: string
  title: string
  playtimeMinutes?: number
  lastPlayedAt?: string
}

const MONTHS: Record<string, string> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
}

function parseSteamProfileDate(raw: string, now = new Date()): string | undefined {
  const m = /(\d{1,2})\s+([A-Z][a-z]{2})(?:,\s*(\d{4}))?/.exec(raw)
  if (!m) return undefined
  const month = MONTHS[m[2]]
  if (!month) return undefined
  const day = m[1].padStart(2, '0')
  let year = m[3] ? Number(m[3]) : now.getUTCFullYear()
  if (!m[3]) {
    const candidate = `${year}-${month}-${day}`
    const today = now.toISOString().slice(0, 10)
    if (candidate > today) year -= 1
  }
  return `${year}-${month}-${day}`
}

export function parseSteamPublicRecentHtml(html: string, now = new Date()): PublicRecentItem[] {
  const items: PublicRecentItem[] = []
  const blocks = html.split('<div class="recent_game">').slice(1)
  for (const block of blocks) {
    const appId = /\/app\/(\d+)/.exec(block)?.[1]
    const rawTitle = /class="game_name"><a[^>]+>([^<]+)/.exec(block)?.[1]?.trim()
    if (!appId || !rawTitle) continue
    const title = rawTitle
      .replaceAll('&amp;', '&')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
    const detailsMatch = /class="game_info_details">\s*([\s\S]*?)\s*<\/div>/.exec(block)?.[1] ?? ''
    const details = detailsMatch
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const hrs = /([\d,.]+)\s*hrs on record/i.exec(details)?.[1]
    const playtimeMinutes = hrs ? Math.round(Number(hrs.replaceAll(',', '')) * 60) : undefined
    const dateRaw = /last played on\s+([A-Za-z0-9, ]+)/i.exec(details)?.[1]
    const lastPlayedAt = dateRaw ? parseSteamProfileDate(dateRaw, now) : undefined
    items.push({ appId, title, playtimeMinutes, lastPlayedAt })
  }
  return items
}

async function fetchPublicRecent(steamId: string): Promise<PublicRecentItem[]> {
  const res = await fetch(`https://steamcommunity.com/profiles/${encodeURIComponent(steamId)}/`)
  if (!res.ok) return []
  return parseSteamPublicRecentHtml(await res.text())
}

export async function syncSteam(dataDir: string): Promise<void> {
  const apiKey = process.env.STEAM_API_KEY
  const rawAccounts = process.env.STEAM_ACCOUNT_MAP_JSON ?? process.env.STEAM_PUBLIC_PROFILES_JSON
  if (!rawAccounts) {
    throw new Error('STEAM_ACCOUNT_MAP_JSON or STEAM_PUBLIC_PROFILES_JSON is required')
  }

  const accountMap = JSON.parse(rawAccounts) as Record<string, string>
  const outPath = join(dataDir, 'sources/steam.json')

  let existingItems: SourceCopy[] = []
  if (await Bun.file(outPath).exists()) {
    const prev = (await Bun.file(outPath).json()) as SourceSnapshot
    existingItems = prev.items
  }

  const byKey = new Map<string, SourceCopy>()
  for (const item of existingItems) {
    const key = `${item.account}:${item.externalId ?? item.title}`
    byKey.set(key, { ...item })
  }

  let updatedOwned = 0
  let updatedRecent = 0

  for (const [account, steamId] of Object.entries(accountMap)) {
    if (apiKey) {
      const ownedUrl =
        `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/` +
        `?key=${encodeURIComponent(apiKey)}&steamid=${encodeURIComponent(steamId)}` +
        `&include_appinfo=1&include_played_free_games=1&format=json`
      const res = await fetch(ownedUrl)
      if (!res.ok) throw new Error(`Steam API failed for ${account}: ${res.status}`)
      const data = (await res.json()) as SteamOwnedResponse
      for (const game of data.response?.games ?? []) {
        const appId = String(game.appid)
        const key = `${account}:${appId}`
        const prev = byKey.get(key)
        const lastPlayedAt =
          game.rtime_last_played && game.rtime_last_played > 0
            ? new Date(game.rtime_last_played * 1000).toISOString().slice(0, 10)
            : prev?.lastPlayedAt
        const copy: SourceCopy = {
          title: game.name ?? prev?.title ?? `Steam App ${appId}`,
          platform: 'steam',
          account,
          ownership: prev?.ownership ?? 'owned',
          externalId: appId,
        }
        if (game.playtime_forever && game.playtime_forever > 0) {
          copy.playtimeMinutes = game.playtime_forever
        }
        if (lastPlayedAt) copy.lastPlayedAt = lastPlayedAt
        if (prev?.acquiredAt) copy.acquiredAt = prev.acquiredAt
        if (prev?.price) copy.price = prev.price
        if (prev?.note) copy.note = prev.note
        byKey.set(key, copy)
        updatedOwned += 1
      }

      const recentUrl =
        `https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v1/` +
        `?key=${encodeURIComponent(apiKey)}&steamid=${encodeURIComponent(steamId)}&format=json`
      const recentRes = await fetch(recentUrl)
      if (recentRes.ok) {
        const recentData = (await recentRes.json()) as SteamRecentResponse
        for (const game of recentData.response?.games ?? []) {
          const appId = String(game.appid)
          const key = `${account}:${appId}`
          const existing = byKey.get(key)
          if (existing) {
            if (game.playtime_forever && game.playtime_forever > 0) {
              existing.playtimeMinutes = Math.max(
                existing.playtimeMinutes ?? 0,
                game.playtime_forever,
              )
            }
          } else {
            byKey.set(key, {
              title: game.name ?? `Steam App ${appId}`,
              platform: 'steam',
              account,
              ownership: 'free_claim',
              externalId: appId,
              playtimeMinutes: game.playtime_forever,
            })
          }
          updatedRecent += 1
        }
      }
    }

    const publicRecent = await fetchPublicRecent(steamId)
    for (const rec of publicRecent) {
      const key = `${account}:${rec.appId}`
      const existing = byKey.get(key)
      if (existing) {
        if (rec.playtimeMinutes) {
          existing.playtimeMinutes = Math.max(existing.playtimeMinutes ?? 0, rec.playtimeMinutes)
        }
        if (
          rec.lastPlayedAt &&
          (!existing.lastPlayedAt || rec.lastPlayedAt > existing.lastPlayedAt)
        ) {
          existing.lastPlayedAt = rec.lastPlayedAt
        }
      } else {
        byKey.set(key, {
          title: rec.title,
          platform: 'steam',
          account,
          ownership: 'free_claim',
          externalId: rec.appId,
          playtimeMinutes: rec.playtimeMinutes,
          lastPlayedAt: rec.lastPlayedAt,
        })
      }
      updatedRecent += 1
    }
  }

  const merged = [...byKey.values()].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'steam',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items: merged,
  }

  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced steam: ${merged.length} total (${updatedOwned} owned API, ${updatedRecent} recent updates)`,
  )
}
