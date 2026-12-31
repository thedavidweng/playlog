import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildCatalog, steamHeaderUrl, steamLibraryCoverUrl } from '../lib/catalog'
import { normalizeKey } from '../lib/slug'
import type { MetadataCacheFile } from '../types'

interface SteamStoreSearchResponse {
  items?: Array<{
    id: number
    name: string
    tiny_image?: string
  }>
}

export async function syncMetadata(dataDir: string, limit = 60): Promise<void> {
  const cachePath = join(dataDir, 'metadata/games-meta.json')
  const cache: MetadataCacheFile = (await Bun.file(cachePath).exists())
    ? ((await Bun.file(cachePath).json()) as MetadataCacheFile)
    : { updatedAt: '', games: {} }

  const { catalog } = await buildCatalog(dataDir)
  const candidates = catalog.games.filter((g) => !g.coverUrl && !cache.games[g.slug])
  const priority = candidates.sort((a, b) => {
    const score = (x: typeof a): number =>
      (x.recordings.length > 0 ? 10 : 0) +
      (x.status === 'playing' || x.status === 'completed' ? 5 : 0) +
      (x.primaryOwnership === 'owned' || x.primaryOwnership === 'physical' ? 2 : 0)
    return score(b) - score(a)
  })

  let enriched = 0
  for (const game of priority.slice(0, limit)) {
    const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(game.title)}&l=english&cc=US`
    try {
      const res = await fetch(url)
      if (!res.ok) continue
      const data = (await res.json()) as SteamStoreSearchResponse
      const targetNorm = normalizeKey(game.title)
      const exact = (data.items ?? []).find((item) => normalizeKey(item.name) === targetNorm)
      if (exact) {
        cache.games[game.slug] = {
          steamAppId: exact.id,
          coverUrl: steamLibraryCoverUrl(exact.id),
          headerUrl: steamHeaderUrl(exact.id),
        }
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
  console.log(`enriched ${enriched} games (cache size: ${Object.keys(sortedGames).length})`)
}
