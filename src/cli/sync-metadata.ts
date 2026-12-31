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

interface SteamBrowseAssets {
  asset_url_format?: string
  library_capsule?: string
  library_capsule_2x?: string
  header?: string
}

interface SteamBrowseItemsResponse {
  response?: {
    store_items?: Array<{
      appid?: number
      name?: string
      assets?: SteamBrowseAssets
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

interface SteamBrowseInfo {
  name?: string
  coverUrl?: string
  headerUrl?: string
}

const CJK_RE = /[\u4e00-\u9fff]/
const STEAM_ASSET_BASE = 'https://shared.fastly.steamstatic.com/store_item_assets/'

function buildSteamAssetUrl(format?: string, filename?: string): string | undefined {
  if (!format || !filename) return undefined
  return `${STEAM_ASSET_BASE}${format.replace('${FILENAME}', filename)}`
}

function isLegacyUnverifiedSteamUrl(url?: string): boolean {
  if (!url) return false
  return /^https:\/\/shared\.fastly\.steamstatic\.com\/store_item_assets\/steam\/apps\/\d+\/(?:library_600x900|header)\.jpg$/.test(
    url,
  )
}

async function fetchSteamBrowseBatch(
  appIds: number[],
  language: 'english' | 'schinese',
  countryCode: 'US' | 'CN',
  includeAssets: boolean,
): Promise<Map<number, SteamBrowseInfo>> {
  const out = new Map<number, SteamBrowseInfo>()
  for (let i = 0; i < appIds.length; i += 100) {
    const chunk = appIds.slice(i, i + 100)
    const payload = {
      ids: chunk.map((appid) => ({ appid })),
      context: { language, country_code: countryCode },
      data_request: { include_basic_info: false, include_assets: includeAssets },
    }
    const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(payload))}`
    try {
      const res = await fetch(url)
      if (!res.ok) continue
      const data = (await res.json()) as SteamBrowseItemsResponse
      for (const item of data.response?.store_items ?? []) {
        if (!item.appid) continue
        const assets = item.assets
        const coverFile = assets?.library_capsule_2x ?? assets?.library_capsule
        out.set(item.appid, {
          name: item.name ? cleanTitle(item.name) : undefined,
          coverUrl: buildSteamAssetUrl(assets?.asset_url_format, coverFile),
          headerUrl: buildSteamAssetUrl(assets?.asset_url_format, assets?.header),
        })
      }
    } catch {
      continue
    }
    if (i + 100 < appIds.length) {
      await Bun.sleep(150)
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

async function fetchSteamStoreMatch(title: string): Promise<number | undefined> {
  const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=english&cc=US`
  const res = await fetch(url)
  if (!res.ok) return undefined
  const data = (await res.json()) as SteamStoreSearchResponse
  const targetNorm = normalizeKey(title)
  const exact = (data.items ?? []).find((item) => normalizeKey(item.name) === targetNorm)
  return exact?.id
}

export async function syncMetadata(dataDir: string, limit = 60): Promise<void> {
  const cachePath = join(dataDir, 'metadata/games-meta.json')
  const cache: MetadataCacheFile = (await Bun.file(cachePath).exists())
    ? ((await Bun.file(cachePath).json()) as MetadataCacheFile)
    : { updatedAt: '', games: {} }

  const sgdbKey = process.env.STEAMGRIDDB_API_KEY
  const { catalog } = await buildCatalog(dataDir)

  // Step 1: Refresh real hashed Steam CDN asset URLs and localized titles via IStoreBrowseService
  const steamItems = catalog.games
    .map((g) => {
      const cur = cache.games[g.slug]
      const appId = cur?.steamAppId ?? g.steamAppId
      const needsAssets =
        typeof appId === 'number' &&
        (!cur?.coverUrl || isLegacyUnverifiedSteamUrl(cur.coverUrl) || !cur?.headerUrl)
      const needsTitles = typeof appId === 'number' && (!cur?.titleZh || !cur?.titleEn)
      return { slug: g.slug, appId, needsAssets, needsTitles }
    })
    .filter(
      (x): x is { slug: string; appId: number; needsAssets: boolean; needsTitles: boolean } =>
        typeof x.appId === 'number' && (x.needsAssets || x.needsTitles),
    )

  let refreshedAssets = 0
  let titled = 0
  if (steamItems.length > 0) {
    const assetAppIds = Array.from(
      new Set(steamItems.filter((x) => x.needsAssets || x.needsTitles).map((x) => x.appId)),
    )
    const zhAppIds = Array.from(
      new Set(steamItems.filter((x) => x.needsTitles).map((x) => x.appId)),
    )
    const [enInfo, zhInfo] = await Promise.all([
      fetchSteamBrowseBatch(assetAppIds, 'english', 'US', true),
      zhAppIds.length > 0
        ? fetchSteamBrowseBatch(zhAppIds, 'schinese', 'CN', false)
        : Promise.resolve(new Map<number, SteamBrowseInfo>()),
    ])

    for (const item of steamItems) {
      const cur = cache.games[item.slug] ?? {}
      const en = enInfo.get(item.appId)
      const zh = zhInfo.get(item.appId)
      let changed = false

      if (item.needsAssets && en) {
        if (en.coverUrl && cur.coverUrl !== en.coverUrl) {
          cur.coverUrl = en.coverUrl
          refreshedAssets += 1
          changed = true
        } else if (isLegacyUnverifiedSteamUrl(cur.coverUrl) && !en.coverUrl) {
          delete cur.coverUrl
          changed = true
        }
        if (en.headerUrl && cur.headerUrl !== en.headerUrl) {
          cur.headerUrl = en.headerUrl
          changed = true
        }
      }
      if (!cur.titleEn && en?.name) {
        cur.titleEn = en.name
        changed = true
        titled += 1
      }
      if (!cur.titleZh && zh?.name && CJK_RE.test(zh.name)) {
        cur.titleZh = zh.name
        changed = true
        titled += 1
      }
      if (changed) {
        cache.games[item.slug] = cur
      }
    }
  }

  // Step 2: Enrich missing covers (non-Steam games and Steam apps without library_capsule) via SteamStore + SteamGridDB
  const candidates = catalog.games.filter((g) => {
    const cachedCover = cache.games[g.slug]?.coverUrl
    if (cachedCover && !isLegacyUnverifiedSteamUrl(cachedCover)) return false
    return !cachedCover
  })
  const priority = candidates.sort((a, b) => {
    const score = (x: typeof a): number =>
      (x.recordings.length > 0 ? 10 : 0) +
      (x.status === 'playing' || x.status === 'completed' ? 5 : 0) +
      (x.playtimeMinutes > 0 ? 4 : 0) +
      (x.lastPlayedAt ? 3 : 0) +
      (x.primaryOwnership === 'owned' || x.primaryOwnership === 'physical' ? 2 : 0)
    return score(b) - score(a)
  })

  let enriched = 0
  for (const game of priority.slice(0, limit)) {
    try {
      let meta: GameMetadata | undefined
      if (!game.steamAppId && !cache.games[game.slug]?.steamAppId) {
        const matchedAppId = await fetchSteamStoreMatch(game.title)
        if (matchedAppId) {
          const browse = await fetchSteamBrowseBatch([matchedAppId], 'english', 'US', true)
          const info = browse.get(matchedAppId)
          if (info?.coverUrl) {
            meta = {
              steamAppId: matchedAppId,
              coverUrl: info.coverUrl,
              headerUrl: info.headerUrl ?? steamHeaderUrl(matchedAppId),
            }
          } else {
            meta = {
              steamAppId: matchedAppId,
              coverUrl: steamLibraryCoverUrl(matchedAppId),
              headerUrl: info?.headerUrl ?? steamHeaderUrl(matchedAppId),
            }
          }
        }
      }
      if ((!meta || isLegacyUnverifiedSteamUrl(meta.coverUrl)) && sgdbKey) {
        const sgdb = await fetchSteamGridDbCover(game.title, sgdbKey)
        if (sgdb) {
          meta = { ...meta, ...sgdb }
        }
      }
      if (meta?.coverUrl) {
        cache.games[game.slug] = { ...cache.games[game.slug], ...meta }
        enriched += 1
      }
      await Bun.sleep(200)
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
    `refreshed ${refreshedAssets} Steam assets, enriched ${enriched} covers via SteamStore${sgdbKey ? '+SteamGridDB' : ''}, ` +
      `localized ${titled} Steam titles (cache size: ${Object.keys(sortedGames).length})`,
  )
}
