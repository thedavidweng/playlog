import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { cleanTitle, normalizeKey } from '../lib/slug'
import type { SourceCopy, SourceSnapshot } from '../types'

const LUNA_GET_PAGE_URL = 'https://proxy-prod.us-east-1.tempo.digital.a2z.com/getPage'
const LUNA_PRIME_CHANNEL = 'amzn1.adg.product.primegaming'

interface LunaAction {
  url?: string
  target?: string
}

interface LunaWidget {
  id?: string
  presentationData?: string
  actions?: LunaAction[]
  widgets?: LunaWidget[]
}

interface LunaPresentationData {
  gameId?: string
  title?: string
  imagePortrait?: string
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

export async function syncLuna(dataDir: string): Promise<void> {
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
    },
    body: JSON.stringify({
      timeout: 10000,
      searchContext: {
        query: 'title_a_to_z',
        sort: 'TITLE_A_TO_Z',
        filtersList: [{ key: 'CHANNEL', value: LUNA_PRIME_CHANNEL }],
      },
      featureScheme: 'WEB_V1',
      pageContext: {
        pageType: 'multistate_browse_channel_games_results',
        pageId: 'default',
      },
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
    }),
  })
  if (!res.ok) {
    throw new Error(`Amazon Luna catalog fetch failed: HTTP ${res.status}`)
  }

  const data = (await res.json()) as LunaPageResponse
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

  const items = [...byNorm.values()].sort((a, b) => a.title.localeCompare(b.title))
  if (items.length === 0) {
    throw new Error('Amazon Luna catalog returned 0 titles; refusing to overwrite snapshot')
  }

  const snapshot: SourceSnapshot = {
    source: 'amazon-luna',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }
  const outPath = join(dataDir, 'sources/amazon-luna.json')
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(`synced amazon-luna: ${items.length} active Luna Standard titles`)
}
