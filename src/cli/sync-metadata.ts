import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildCatalog, steamHeaderUrl, steamLibraryCoverUrl } from '../lib/catalog'
import { cleanTitle, normalizeKey } from '../lib/slug'
import type { GameMetadata, MetadataCacheFile } from '../types'

interface SteamStoreSearchResponse {
  items?: Array<{
    id: number
    name: string
  }>
}

interface SteamBrowseItemsResponse {
  response?: {
    store_items?: Array<{
      appid?: number
      name?: string
    }>
  }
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

const CJK_RE = /[\u4e00-\u9fff]/

async function fetchSteamLocalizedBatch(
  appIds: number[],
  language: 'english' | 'schinese',
  countryCode: 'US' | 'CN',
): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  for (let i = 0; i < appIds.length; i += 100) {
    const chunk = appIds.slice(i, i + 100)
    const payload = {
      ids: chunk.map((appid) => ({ appid })),
      context: { language, country_code: countryCode },
      data_request: { include_basic_info: false },
    }
    const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(payload))}`
    try {
      const res = await fetch(url)
      if (!res.ok) continue
      const data = (await res.json()) as SteamBrowseItemsResponse
      for (const item of data.response?.store_items ?? []) {
        if (item.appid && item.name) {
          out.set(item.appid, cleanTitle(item.name))
        }
      }
    } catch {
      continue
    }
    if (i + 100 < appIds.length) {
      await Bun.sleep(200)
    }
  }
  return out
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
  const candidates = catalog.games.filter((g) => !g.coverUrl && !cache.games[g.slug]?.coverUrl)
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
        cache.games[game.slug] = { ...cache.games[game.slug], ...meta }
        enriched += 1
      }
      await Bun.sleep(250)
    } catch {
      continue
    }
  }

  const steamNeedingTitles = catalog.games
    .map((g) => ({
      slug: g.slug,
      title: g.title,
      appId: g.steamAppId ?? cache.games[g.slug]?.steamAppId,
    }))
    .filter(
      (x): x is { slug: string; title: string; appId: number } =>
        typeof x.appId === 'number' &&
        (!cache.games[x.slug]?.titleZh || !cache.games[x.slug]?.titleEn),
    )

  let titled = 0
  if (steamNeedingTitles.length > 0) {
    const appIds = Array.from(new Set(steamNeedingTitles.map((x) => x.appId)))
    const [zhNames, enNames] = await Promise.all([
      fetchSteamLocalizedBatch(appIds, 'schinese', 'CN'),
      fetchSteamLocalizedBatch(appIds, 'english', 'US'),
    ])
    for (const item of steamNeedingTitles) {
      const zh = zhNames.get(item.appId)
      const en = enNames.get(item.appId)
      const cur = cache.games[item.slug] ?? {}
      let changed = false
      if (!cur.titleEn && en) {
        cur.titleEn = en
        changed = true
      }
      if (!cur.titleZh && zh && CJK_RE.test(zh)) {
        cur.titleZh = zh
        changed = true
      }
      if (changed) {
        cache.games[item.slug] = cur
        titled += 1
      }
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
    `enriched ${enriched} covers via SteamStore${sgdbKey ? '+SteamGridDB' : ''}, ` +
      `localized ${titled} Steam titles (cache size: ${Object.keys(sortedGames).length})`,
  )
}
