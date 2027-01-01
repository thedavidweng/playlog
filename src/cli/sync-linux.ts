import { join } from 'node:path'

import { buildCatalog } from '../lib/catalog'
import { runPool } from '../lib/pool'
import type { DeckStatus, LinuxSupport, MetadataCacheFile, ProtonTier } from '../types'

interface SteamPlatforms {
  steamos_linux?: boolean
  steam_deck_compat_category?: number
}

interface ProtonSummary {
  tier: string
  total: number
}

const DECK_STATUS: Record<number, DeckStatus> = { 1: 'unsupported', 2: 'playable', 3: 'verified' }
const TIERS = new Set(['native', 'platinum', 'gold', 'silver', 'bronze', 'borked'])
const REFRESH_DAYS = 7

export function toLinuxSupport(
  platforms: SteamPlatforms,
  proton: Pick<LinuxSupport, 'proton' | 'reports'>,
): LinuxSupport {
  const out: LinuxSupport = {}
  if (platforms.steamos_linux) out.native = true
  if (proton.proton) out.proton = proton.proton
  if (proton.reports) out.reports = proton.reports
  const deck = DECK_STATUS[platforms.steam_deck_compat_category ?? 0]
  if (deck) out.deck = deck
  return out
}

async function fetchSteamPlatforms(appIds: number[]): Promise<Map<number, SteamPlatforms>> {
  const out = new Map<number, SteamPlatforms>()
  for (let i = 0; i < appIds.length; i += 100) {
    const input = {
      ids: appIds.slice(i, i + 100).map((appid) => ({ appid })),
      context: { language: 'english', country_code: 'US' },
      data_request: { include_platforms: true },
    }
    const res = await fetch(
      `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`,
    )
    if (!res.ok) throw new Error(`Steam platform lookup failed: HTTP ${res.status}`)
    const data = (await res.json()) as {
      response?: { store_items?: Array<{ appid?: number; platforms?: SteamPlatforms }> }
    }
    for (const item of data.response?.store_items ?? []) {
      if (item.appid && item.platforms) out.set(item.appid, item.platforms)
    }
  }
  return out
}

async function fetchProton(appId: number): Promise<Pick<LinuxSupport, 'proton' | 'reports'>> {
  const res = await fetch(`https://www.protondb.com/api/v1/reports/summaries/${appId}.json`, {
    headers: { 'User-Agent': 'playlog-metadata-sync/1.0' },
  })
  if (res.status === 404) return {}
  if (!res.ok) throw new Error(`ProtonDB lookup failed: HTTP ${res.status}`)
  const { tier, total } = (await res.json()) as ProtonSummary
  return TIERS.has(tier) ? { proton: tier as ProtonTier, reports: total } : {}
}

export async function syncLinux(dataDir: string): Promise<void> {
  const cachePath = join(dataDir, 'metadata/games-meta.json')
  const cache = (await Bun.file(cachePath).json()) as MetadataCacheFile
  const { catalog } = await buildCatalog(dataDir)
  const games = catalog.games.flatMap((g) =>
    g.steamAppId && !g.tags.includes('utility') ? [{ slug: g.slug, appId: g.steamAppId }] : [],
  )
  const platforms = await fetchSteamPlatforms([...new Set(games.map((g) => g.appId))])

  const today = Math.floor(Date.now() / 86_400_000) % REFRESH_DAYS
  let refreshed = 0
  await runPool(games, 6, async ({ slug, appId }) => {
    const previous = cache.games[slug]?.linux
    const isDue = !previous || appId % REFRESH_DAYS === today
    const proton = isDue ? await fetchProton(appId) : previous
    if (isDue) refreshed += 1
    cache.games[slug] = {
      ...cache.games[slug],
      linux: toLinuxSupport(platforms.get(appId) ?? {}, proton),
    }
  })

  cache.games = Object.fromEntries(
    Object.entries(cache.games).sort((a, b) => a[0].localeCompare(b[0])),
  )
  await Bun.write(cachePath, `${JSON.stringify(cache, null, 2)}\n`)
  console.log(`checked Linux support for ${games.length} games (${refreshed} from ProtonDB)`)
}
