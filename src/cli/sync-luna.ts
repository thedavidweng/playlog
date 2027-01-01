import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { fetchAmazonAccessToken, type NileBundle, type NileLogin } from '../lib/amazon'
import { cleanTitle, normalizeKey } from '../lib/slug'
import { readSnapshot } from '../lib/snapshot'
import type { SourceCopy, SourceSnapshot } from '../types'

const LUNA_GET_PAGE_URL = 'https://proxy-prod.us-east-1.tempo.digital.a2z.com/getPage'
const LUNA_PRIME_CHANNEL = 'amzn1.adg.product.primegaming'

interface LunaAction {
  url?: string
  target?: string
}

interface LunaWidget {
  id?: string
  type?: string
  presentationData?: string
  actions?: LunaAction[]
  widgets?: LunaWidget[]
}

interface LunaPresentationData {
  gameId?: string
  title?: string
  imagePortrait?: string
}

interface LunaPlayedTile {
  gameTitle: string
  lastPlayedDate: string
}

interface LunaPageResponse {
  pageMemberGroups?: {
    mainContent?: {
      widgets?: LunaWidget[]
    }
  }
}

function resolveLunaStoreUrl(actions?: LunaAction[]): string | undefined {
  for (const action of actions ?? []) {
    const raw = action.url ?? action.target
    if (!raw) continue
    if (raw.startsWith('https://')) return raw
    if (raw.startsWith('/game/')) return `https://luna.amazon.com${raw}`
  }
  return undefined
}

async function fetchLunaPage(page: object, accessToken?: string): Promise<LunaPageResponse> {
  const res = await fetch(LUNA_GET_PAGE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': 'en-US',
      'x-amz-device-type': 'browser',
      'x-amz-platform': 'web',
      'x-amz-locale': 'en_US',
      'x-amz-marketplace-id': 'ATVPDKIKX0DER',
      'x-amz-country-of-residence': 'US',
      'x-amz-timezone': 'America/Los_Angeles',
      Origin: 'https://luna.amazon.com',
      Referer: 'https://luna.amazon.com/',
      ...(accessToken ? { 'x-amz-access-token': accessToken } : {}),
    },
    body: JSON.stringify({
      timeout: 10000,
      featureScheme: 'WEB_V1',
      clientContext: {
        browserMetadata: {
          browserClientRole: 'browser',
          browserType: 'Chrome',
          browserVersion: '131.0.0.0',
          deviceModel: 'unknown',
          deviceType: 'unknown',
          osName: 'Linux',
          osVersion: 'x86_64',
        },
        refMarker: null,
        referrer: null,
      },
      inputContext: { gamepadTypes: [] },
      dynamicFeatures: [],
      ...page,
    }),
  })
  if (!res.ok) throw new Error(`Amazon Luna page fetch failed: HTTP ${res.status}`)
  return (await res.json()) as LunaPageResponse
}

export interface LunaPlay {
  title: string
  /** Month and day only, such as "Dec 03". */
  day: string
}

/** Luna lists plays newest first without a year, so each date is the latest one not after the one before. */
export function datePlays(plays: LunaPlay[], now: Date): Map<string, string> {
  const dates = new Map<string, string>()
  let latest = now.toISOString().slice(0, 10)
  for (const { title, day } of plays) {
    if (!/^[A-Z][a-z]{2} \d{1,2}$/.test(day)) throw new Error(`Unknown Luna play date: ${day}`)
    let date = new Date(`${day} ${latest.slice(0, 4)} UTC`).toISOString().slice(0, 10)
    if (date > latest) date = `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`
    dates.set(normalizeKey(title), date)
    latest = date
  }
  return dates
}

async function fetchPlays(accessToken: string): Promise<LunaPlay[]> {
  const page = await fetchLunaPage(
    { pageContext: { pageType: 'landing_library', pageId: 'default' } },
    accessToken,
  )
  return (page.pageMemberGroups?.mainContent?.widgets ?? [])
    .flatMap((collection) => collection.widgets ?? [])
    .filter((tile) => tile.type === 'RECENTLY_PLAYED_TILE' && tile.presentationData)
    .map((tile) => JSON.parse(tile.presentationData ?? '') as LunaPlayedTile)
    .map((pd) => ({ title: pd.gameTitle, day: pd.lastPlayedDate }))
}

export async function syncLuna(dataDir: string): Promise<void> {
  const data = await fetchLunaPage({
    searchContext: {
      query: 'title_a_to_z',
      sort: 'TITLE_A_TO_Z',
      filtersList: [{ key: 'CHANNEL', value: LUNA_PRIME_CHANNEL }],
    },
    pageContext: { pageType: 'multistate_browse_channel_games_results', pageId: 'default' },
  })
  const collections = data.pageMemberGroups?.mainContent?.widgets ?? []
  const byNorm = new Map<string, SourceCopy>()

  for (const collection of collections) {
    for (const tile of collection.widgets ?? []) {
      if (!tile.presentationData) continue
      let pd: LunaPresentationData
      try {
        pd = JSON.parse(tile.presentationData) as LunaPresentationData
      } catch {
        continue
      }
      const rawTitle = pd.title?.trim()
      if (!rawTitle) continue
      const title = cleanTitle(rawTitle)
      const norm = normalizeKey(title)
      if (!norm || byNorm.has(norm)) continue

      const copy: SourceCopy = {
        title,
        platform: 'amazon-luna',
        account: 'Amazon Luna Standard',
        ownership: 'subscription',
        note: 'Included with Amazon Prime (Luna Standard)',
      }
      const extId = pd.gameId ?? tile.id?.replace(/^game_tile_/, '')
      if (extId) copy.externalId = extId
      const storeUrl = resolveLunaStoreUrl(tile.actions)
      if (storeUrl) copy.storeUrl = storeUrl
      if (pd.imagePortrait?.startsWith('https://')) copy.coverUrl = pd.imagePortrait
      byNorm.set(norm, copy)
    }
  }

  if (byNorm.size === 0) {
    throw new Error('Amazon Luna catalog returned 0 titles; refusing to overwrite snapshot')
  }

  const outPath = join(dataDir, 'sources/amazon-luna.json')
  for (const before of (await readSnapshot(outPath))?.items ?? []) {
    if (!before.lastPlayedAt) continue
    const norm = normalizeKey(before.title)
    const active = byNorm.get(norm)
    if (active) active.lastPlayedAt = before.lastPlayedAt
    else byNorm.set(norm, { ...before, note: 'No longer on Luna Standard' })
  }

  const login = process.env.AMAZON_NILE_USER_JSON
  const plays = login
    ? await fetchPlays(await fetchAmazonAccessToken(JSON.parse(login) as NileBundle | NileLogin))
    : []
  for (const [norm, date] of datePlays(plays, new Date())) {
    const copy = byNorm.get(norm)
    if (copy) copy.lastPlayedAt = date
    else console.log(`played on Luna but not in Luna Standard: ${norm}`)
  }

  const items = [...byNorm.values()].sort((a, b) => a.title.localeCompare(b.title))

  const snapshot: SourceSnapshot = {
    source: 'amazon-luna',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced amazon-luna: ${items.length} Luna Standard titles, ${plays.length} recently played`,
  )
}
