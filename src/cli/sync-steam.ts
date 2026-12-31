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

export async function syncSteam(dataDir: string): Promise<void> {
  const apiKey = process.env.STEAM_API_KEY
  const rawAccounts = process.env.STEAM_ACCOUNT_MAP_JSON
  if (!apiKey || !rawAccounts) {
    throw new Error('STEAM_API_KEY and STEAM_ACCOUNT_MAP_JSON are required')
  }

  const accountMap = JSON.parse(rawAccounts) as Record<string, string>
  const outPath = join(dataDir, 'sources/steam.json')

  let existingItems: SourceCopy[] = []
  if (await Bun.file(outPath).exists()) {
    const prev = (await Bun.file(outPath).json()) as SourceSnapshot
    existingItems = prev.items
  }

  const preservedNonOwned = existingItems.filter((item) => item.ownership === 'family_shared')
  const prevByKey = new Map<string, SourceCopy>()
  for (const item of existingItems) {
    if (item.ownership !== 'family_shared' && item.externalId) {
      prevByKey.set(`${item.account}:${item.externalId}`, item)
    }
  }

  const syncedOwned: SourceCopy[] = []
  for (const [account, steamId] of Object.entries(accountMap)) {
    const url =
      `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/` +
      `?key=${encodeURIComponent(apiKey)}&steamid=${encodeURIComponent(steamId)}` +
      `&include_appinfo=1&include_played_free_games=1&format=json`
    const res = await fetch(url)
    if (!res.ok) {
      throw new Error(`Steam API failed for ${account}: ${res.status}`)
    }
    const data = (await res.json()) as SteamOwnedResponse
    for (const game of data.response?.games ?? []) {
      const appId = String(game.appid)
      const prev = prevByKey.get(`${account}:${appId}`)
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
      syncedOwned.push(copy)
    }
  }

  const merged = [...syncedOwned, ...preservedNonOwned].sort((a, b) =>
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
    `synced steam: ${syncedOwned.length} owned across ${Object.keys(accountMap).length} accounts + ${preservedNonOwned.length} preserved family_shared`,
  )
}
