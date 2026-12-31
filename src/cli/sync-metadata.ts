import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildCatalog, steamHeaderUrl, steamLibraryCoverUrl } from '../lib/catalog'
import { cleanTitle, normalizeKey } from '../lib/slug'
import type { CatalogGame, GameMetadata, MetadataCacheFile, Platform } from '../types'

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
    width?: number
    height?: number
  }>
}

interface SteamBrowseInfo {
  name?: string
  coverUrl?: string
  headerUrl?: string
}

const CJK_RE = /[\u4e00-\u9fff]/
const STEAM_ASSET_BASE = 'https://shared.fastly.steamstatic.com/store_item_assets/'

const CONSOLE_PLATFORMS = new Set<Platform>([
  'psp',
  'ps1',
  'ps2',
  'ps3',
  'ps4',
  'ps5',
  'n64',
  'wii',
  'wii-u',
  'nintendo-switch',
])

const LIBRETRO_SYSTEMS: Partial<Record<Platform, string>> = {
  psp: 'Sony - PlayStation Portable',
  ps2: 'Sony - PlayStation 2',
  ps1: 'Sony - PlayStation',
  ps3: 'Sony - PlayStation 3',
  n64: 'Nintendo - Nintendo 64',
  wii: 'Nintendo - Wii',
  'wii-u': 'Nintendo - Wii U',
}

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

function stripParensAndRegions(raw: string): string {
  return raw
    .replace(/\.png$/i, '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/,\s*(The|A|An)$/i, '')
    .trim()
}

function regionPriority(filename: string): number {
  const lower = filename.toLowerCase()
  if (lower.includes('(demo)') || lower.includes('(beta)') || lower.includes('(proto)')) return 0
  if (lower.includes('(usa')) return 5
  if (lower.includes('(world')) return 4
  if (lower.includes('(europe')) return 3
  if (lower.includes('(asia') || lower.includes('(china') || lower.includes('(taiwan')) return 2
  return 1
}

async function loadLibretroBoxarts(
  platformsNeeded: Platform[],
): Promise<Map<Platform, Map<string, string>>> {
  const indexes = new Map<Platform, Map<string, string>>()
  const targets = platformsNeeded.filter((p) => Boolean(LIBRETRO_SYSTEMS[p]))
  await Promise.all(
    targets.map(async (plat) => {
      const sysName = LIBRETRO_SYSTEMS[plat]
      if (!sysName) return
      const base = `https://thumbnails.libretro.com/${encodeURIComponent(sysName)}/Named_Boxarts/`
      try {
        const res = await fetch(base, {
          headers: { 'User-Agent': 'playlog-metadata-sync/1.0' },
        })
        if (!res.ok) return
        const html = await res.text()
        const byNorm = new Map<string, { url: string; score: number }>()
        for (const match of html.matchAll(/href="([^"]+\.png)"/g)) {
          const href = match[1]
          if (!href) continue
          const decoded = decodeURIComponent(href)
          const score = regionPriority(decoded)
          if (score === 0) continue
          const baseName = stripParensAndRegions(decoded)
          const keys = new Set<string>([normalizeKey(baseName)])
          if (/,\s*The$/i.test(decoded.replace(/\s*\([^)]*\).*$/i, ''))) {
            keys.add(normalizeKey(`The ${baseName}`))
          }
          const fullUrl = `${base}${href}`
          for (const k of keys) {
            if (!k) continue
            const prev = byNorm.get(k)
            if (!prev || score > prev.score) {
              byNorm.set(k, { url: fullUrl, score })
            }
          }
        }
        const flat = new Map<string, string>()
        for (const [k, v] of byNorm.entries()) flat.set(k, v.url)
        indexes.set(plat, flat)
      } catch {
        // Non-fatal if a specific Libretro system index is unreachable
      }
    }),
  )
  return indexes
}

function matchLibretroCover(
  game: CatalogGame,
  indexes: Map<Platform, Map<string, string>>,
): string | undefined {
  const candidates = [game.titleEn, game.title]
    .filter((t): t is string => Boolean(t))
    .flatMap((t) => {
      const stripped = stripParensAndRegions(t)
      return [
        normalizeKey(t),
        normalizeKey(stripped),
        normalizeKey(stripped.replace(/^the\s+/i, '')),
      ]
    })
    .filter(Boolean)

  for (const plat of game.platforms) {
    const idx = indexes.get(plat)
    if (!idx) continue
    for (const key of candidates) {
      const hit = idx.get(key)
      if (hit) return hit
    }
    let bestUrl: string | undefined
    let bestScore = 0
    for (const key of candidates) {
      if (key.split(' ').length < 2) continue
      for (const [idxKey, url] of idx.entries()) {
        const score = tokenOverlapScore(key, idxKey)
        if (score >= 0.75 && score > bestScore) {
          bestScore = score
          bestUrl = url
        }
      }
    }
    if (bestUrl) return bestUrl
  }
  return undefined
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

function tokenOverlapScore(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter((w) => w.length > 1))
  const tb = new Set(b.split(' ').filter((w) => w.length > 1))
  if (ta.size === 0 || tb.size === 0) return 0
  let inter = 0
  for (const w of ta) if (tb.has(w)) inter += 1
  return inter / Math.max(ta.size, tb.size)
}

async function fetchSteamGridDbCover(
  rawTitle: string,
  apiKey: string,
  altTitle?: string,
): Promise<GameMetadata | undefined> {
  const headers = { Authorization: `Bearer ${apiKey}` }
  const queries = Array.from(
    new Set(
      [rawTitle, altTitle, stripParensAndRegions(rawTitle)]
        .filter((s): s is string => Boolean(s?.trim()))
        .map((s) => s.trim()),
    ),
  )

  let bestGame: { id: number; name: string; release_date?: number } | undefined
  for (const q of queries) {
    const searchRes = await fetch(
      `https://www.steamgriddb.com/api/v2/search/autocomplete/${encodeURIComponent(q)}`,
      { headers },
    )
    if (!searchRes.ok) continue
    const searchData = (await searchRes.json()) as SgdbSearchResponse
    const results = searchData.data ?? []
    if (results.length === 0) continue

    const targetNorm = normalizeKey(q)
    const exact = results.find((item) => normalizeKey(item.name) === targetNorm)
    if (exact) {
      bestGame = exact
      break
    }
    const scored = results
      .map((item) => ({ item, score: tokenOverlapScore(targetNorm, normalizeKey(item.name)) }))
      .sort((a, b) => b.score - a.score)
    if (scored[0] && scored[0].score >= 0.6) {
      bestGame = scored[0].item
      break
    }
  }
  if (!bestGame) return undefined

  // Prefer 600x900 vertical grid; fall back to any static portrait grid (older console titles)
  for (const qs of [
    'dimensions=600x900&types=static&nsfw=false&humor=false',
    'types=static&nsfw=false&humor=false',
  ]) {
    const gridRes = await fetch(
      `https://www.steamgriddb.com/api/v2/grids/game/${bestGame.id}?${qs}`,
      { headers },
    )
    if (!gridRes.ok) continue
    const gridData = (await gridRes.json()) as SgdbGridsResponse
    const grids = gridData.data ?? []
    const portrait =
      grids.find((g) => g.url && (!g.width || !g.height || g.height >= g.width)) ?? grids[0]
    if (portrait?.url) {
      const meta: GameMetadata = { coverUrl: portrait.url }
      if (bestGame.release_date && bestGame.release_date > 0) {
        meta.releaseYear = new Date(bestGame.release_date * 1000).getUTCFullYear()
      }
      return meta
    }
  }
  return undefined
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

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let idx = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx]
      idx += 1
      if (cur !== undefined) await worker(cur)
    }
  })
  await Promise.all(runners)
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

  // Step 2: Enrich missing covers (console games + non-Steam PC) via SteamGridDB + Libretro Boxarts + SteamStore
  const candidates = catalog.games.filter((g) => {
    if (g.coverUrl && !isLegacyUnverifiedSteamUrl(g.coverUrl)) return false
    const cachedCover = cache.games[g.slug]?.coverUrl
    if (cachedCover && !isLegacyUnverifiedSteamUrl(cachedCover)) return false
    return true
  })

  const priority = candidates.sort((a, b) => {
    const score = (x: CatalogGame): number =>
      (x.recordings.length > 0 ? 12 : 0) +
      (x.platforms.some((p) => CONSOLE_PLATFORMS.has(p)) ? 8 : 0) +
      (x.status === 'playing' || x.status === 'completed' ? 5 : 0) +
      (x.playtimeMinutes > 0 ? 4 : 0) +
      (x.lastPlayedAt ? 3 : 0) +
      (x.primaryOwnership === 'owned' || x.primaryOwnership === 'physical' ? 2 : 0)
    return score(b) - score(a)
  })

  const batch = priority.slice(0, limit)
  const consolePlatformsNeeded = Array.from(
    new Set(batch.flatMap((g) => g.platforms).filter((p) => Boolean(LIBRETRO_SYSTEMS[p]))),
  )
  const libretroIndexes =
    consolePlatformsNeeded.length > 0
      ? await loadLibretroBoxarts(consolePlatformsNeeded)
      : new Map<Platform, Map<string, string>>()

  let enriched = 0
  let libretroHits = 0
  await runPool(batch, 8, async (game) => {
    try {
      let meta: GameMetadata | undefined
      const isConsoleOnly = game.platforms.every((p) => CONSOLE_PLATFORMS.has(p))

      if (!isConsoleOnly && !game.steamAppId && !cache.games[game.slug]?.steamAppId) {
        const matchedAppId = await fetchSteamStoreMatch(game.titleEn ?? game.title)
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
        const sgdb = await fetchSteamGridDbCover(game.titleEn ?? game.title, sgdbKey, game.title)
        if (sgdb) {
          meta = { ...meta, ...sgdb }
        }
      }

      if ((!meta || !meta.coverUrl) && libretroIndexes.size > 0) {
        const boxart = matchLibretroCover(game, libretroIndexes)
        if (boxart) {
          meta = { ...meta, coverUrl: boxart }
          libretroHits += 1
        }
      }

      if (meta?.coverUrl) {
        cache.games[game.slug] = { ...cache.games[game.slug], ...meta }
        enriched += 1
      }
    } catch {
      // Skip individual lookup failures
    }
  })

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
    `refreshed ${refreshedAssets} Steam assets, enriched ${enriched} covers ` +
      `(SteamStore${sgdbKey ? '+SteamGridDB' : ''}${libretroHits > 0 ? `+Libretro:${libretroHits}` : ''}), ` +
      `localized ${titled} Steam titles (cache size: ${Object.keys(sortedGames).length})`,
  )
}
