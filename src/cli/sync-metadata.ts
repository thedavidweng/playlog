import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildCatalog, steamHeaderUrl, steamLibraryCoverUrl } from '../lib/catalog'
import { normalizeKey } from '../lib/slug'
import type { GameMetadata, MetadataCacheFile } from '../types'

interface SteamStoreSearchResponse {
  items?: Array<{
    id: number
    name: string
  }>
}

interface SgdbSearchResponse {
  success?: boolean
  data?: Array<{
    id: number
    name: string
    release_date?: number
  }>
}

interface SgdbGridsResponse {
  success?: boolean
  data?: Array<{
    url?: string
  }>
}

async function fetchSteamGridDbCover(
  title: string,
  apiKey: string,
): Promise<GameMetadata | undefined> {
  const headers = { Authorization: `Bearer ${apiKey}` }
  const searchRes = await fetch(
    `https://www.steamgriddb.com/api/v2/search/autocomplete/${encodeURIComponent(title)}`,
    { headers },
  )
  if (!searchRes.ok) return undefined
  const searchData = (await searchRes.json()) as SgdbSearchResponse
  const targetNorm = normalizeKey(title)
  const hit =
    (searchData.data ?? []).find((item) => normalizeKey(item.name) === targetNorm) ??
    searchData.data?.[0]
  if (!hit) return undefined

  const gridRes = await fetch(
    `https://www.steamgriddb.com/api/v2/grids/game/${hit.id}?dimensions=600x900&types=static&nsfw=false&humor=false`,
    { headers },
  )
  if (!gridRes.ok) return undefined
  const gridData = (await gridRes.json()) as SgdbGridsResponse
  const coverUrl = gridData.data?.[0]?.url
  if (!coverUrl) return undefined

  const meta: GameMetadata = { coverUrl }
  if (hit.release_date && hit.release_date > 0) {
    meta.releaseYear = new Date(hit.release_date * 1000).getUTCFullYear()
  }
  return meta
}

async function fetchSteamStoreCover(title: string): Promise<GameMetadata | undefined> {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=english&cc=US`
  const res = await fetch(url)
  if (!res.ok) return undefined
  const data = (await res.json()) as SteamStoreSearchResponse
  const targetNorm = normalizeKey(title)
  const exact = (data.items ?? []).find((item) => normalizeKey(item.name) === targetNorm)
  if (!exact) return undefined
  return {
    steamAppId: exact.id,
    coverUrl: steamLibraryCoverUrl(exact.id),
    headerUrl: steamHeaderUrl(exact.id),
  }
}

export async function syncMetadata(dataDir: string, limit = 60): Promise<void> {
  const cachePath = join(dataDir, 'metadata/games-meta.json')
  const cache: MetadataCacheFile = (await Bun.file(cachePath).exists())
    ? ((await Bun.file(cachePath).json()) as MetadataCacheFile)
    : { updatedAt: '', games: {} }

  const sgdbKey = process.env.STEAMGRIDDB_API_KEY
  const { catalog } = await buildCatalog(dataDir)
  const candidates = catalog.games.filter((g) => !g.coverUrl && !cache.games[g.slug])
  const priority = candidates.sort((a, b) => {
    const score = (x: typeof a): number =>
      (x.recordings.length > 0 ? 10 : 0) +
      (x.status === 'playing' || x.status === 'completed' ? 5 : 0) +
      (x.lastPlayedAt ? 3 : 0) +
      (x.primaryOwnership === 'owned' || x.primaryOwnership === 'physical' ? 2 : 0)
    return score(b) - score(a)
  })

  let enriched = 0
  for (const game of priority.slice(0, limit)) {
    try {
      let meta = await fetchSteamStoreCover(game.title)
      if (!meta && sgdbKey) {
        meta = await fetchSteamGridDbCover(game.title, sgdbKey)
      }
      if (meta) {
        cache.games[game.slug] = meta
        enriched += 1
      }
      await Bun.sleep(250)
    } catch {
      continue
    }
  }

  cache.updatedAt = new Date().toISOString()
  await mkdir(join(dataDir, 'metadata'), { recursive: true })
  const sortedGames = Object.fromEntries(
    Object.entries(cache.games).sort((a, b) => a[0].localeCompare(b[0])),
  )
  await Bun.write(
    cachePath,
    `${JSON.stringify({ updatedAt: cache.updatedAt, games: sortedGames }, null, 2)}\n`,
  )
  console.log(
    `enriched ${enriched} games via SteamStore${sgdbKey ? '+SteamGridDB' : ''} (cache size: ${Object.keys(sortedGames).length})`,
  )
}
