import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { cleanTitle, normalizeKey } from '../lib/slug'
import type { SourceCopy, SourceSnapshot } from '../types'

const NINTENDO_CLIENT_ID = '5c38e31cd085304b'
const NINTENDO_USER_AGENT = 'com.nintendo.znej/3.0.3 (iOS/26.0.1)'
const SAVANNA_GRAPHQL_URL = 'https://wb.lp1.savanna.srv.nintendo.net/graphql'
const SAVANNA_CLIENT_ID = 'cb610bc1048f7abce1a9a81a5cdb9b63b2add68c8bf5a4616e5eb8ea27b9e7ba'

const NON_GAME_TITLES = new Set(['youtube', 'hulu', 'crunchyroll', 'twitch', 'niconico'])

interface NintendoAccountConfig {
  sessionToken: string
  country?: string
}

interface NintendoTokenResponse {
  access_token?: string
  id_token?: string
}

interface VgcView {
  applicationId?: string
  applicationName?: string
  ownerNaId?: string
  userNaId?: string
  isHidden?: boolean
  isLending?: boolean
  hasApplication?: boolean
  hasNxApplication?: boolean
  hasOunceApplication?: boolean
}

interface VgcResponse {
  data?: {
    account?: {
      vgc?: {
        vgcViews?: {
          offsetInfo?: { total?: number; offset?: number }
          views?: VgcView[]
        }
      }
    }
  }
}

interface PlayHistoryEntry {
  titleId?: string
  titleName?: string
  platform?: string
  deviceType?: string
  totalPlayedMinutes?: number
  lastPlayedAt?: string
  firstPlayedAt?: string
}

interface PlayHistoryResponse {
  playHistories?: PlayHistoryEntry[]
}

function buildGetVgcsQuery(isHidden: boolean): string {
  return `query getVgcs(
  $idToken: String!
  $country: CountryCode!
  $language: LanguageCode!
  $shopId: Int!
  $limit: Int!
  $nasLanguage: String!
  $offset: Int!
  $order: RequestableVgcViewOrder!
  $sortBy: RequestableVgcViewSortBy!
) @inContext(country: $country, language: $language, shopId: $shopId) {
  account {
    vgc {
      vgcViews: vgcViewsV2(
        idToken: $idToken,
        limit: $limit,
        language: $nasLanguage,
        offset: $offset,
        order: $order,
        sortBy: $sortBy,
        isHidden: ${isHidden},
      ) {
        offsetInfo { total offset }
        views {
          applicationId
          applicationName
          ownerNaId
          userNaId
          isHidden
          isLending
          hasApplication: hasReleasedApplication
          hasNxApplication: hasReleasedNxApplication
          hasOunceApplication: hasReleasedOunceApplication
        }
      }
    }
  }
}`
}

function decodeJwtCountry(idToken: string): string {
  try {
    const payload = JSON.parse(
      Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { country?: string }
    return payload.country || 'US'
  } catch {
    return 'US'
  }
}

async function exchangeSessionToken(
  sessionToken: string,
): Promise<{ accessToken: string; idToken: string; country: string }> {
  const res = await fetch('https://accounts.nintendo.com/connect/1.0.0/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': NINTENDO_USER_AGENT,
    },
    body: JSON.stringify({
      client_id: NINTENDO_CLIENT_ID,
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer-session-token',
      session_token: sessionToken,
    }),
  })
  if (!res.ok) {
    throw new Error(`Nintendo session token exchange failed: HTTP ${res.status}`)
  }
  const data = (await res.json()) as NintendoTokenResponse
  if (!data.access_token || !data.id_token) {
    throw new Error('Nintendo token exchange returned empty access_token or id_token')
  }
  return {
    accessToken: data.access_token,
    idToken: data.id_token,
    country: decodeJwtCountry(data.id_token),
  }
}

async function fetchAccountVgcs(idToken: string, country: string): Promise<VgcView[]> {
  const allViews: VgcView[] = []
  const seenAppIds = new Set<string>()
  for (const isHidden of [false, true]) {
    let offset = 0
    while (true) {
      const res = await fetch(SAVANNA_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-nintendo-savanna-client-id': SAVANNA_CLIENT_ID,
        },
        body: JSON.stringify({
          query: buildGetVgcsQuery(isHidden),
          variables: {
            country,
            idToken,
            language: 'en',
            limit: 300,
            nasLanguage: 'en-US',
            offset,
            order: 'ASC',
            shopId: 3,
            sortBy: 'ACTIVATED_DATE',
          },
        }),
      })
      if (!res.ok) {
        if (isHidden) break
        throw new Error(`Nintendo getVgcs failed (${country}): HTTP ${res.status}`)
      }
      const json = (await res.json()) as VgcResponse
      const block = json.data?.account?.vgc?.vgcViews
      const views = block?.views ?? []
      for (const view of views) {
        const appId = view.applicationId?.trim()
        if (!appId || seenAppIds.has(appId)) continue
        seenAppIds.add(appId)
        allViews.push(view)
      }
      const total = block?.offsetInfo?.total ?? views.length
      offset += views.length
      if (views.length === 0 || offset >= total) break
    }
  }
  return allViews
}

async function fetchPlayHistories(accessToken: string): Promise<PlayHistoryEntry[]> {
  const res = await fetch('https://app-api.znej.nintendo.com/api/v2.0/users/me/play_histories', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'gentry-locale': 'en-US',
      'User-Agent': NINTENDO_USER_AGENT,
    },
  })
  if (!res.ok) return []
  const data = (await res.json()) as PlayHistoryResponse
  return data.playHistories ?? []
}

function parseAccountMap(raw: string): Record<string, NintendoAccountConfig> {
  const parsed = JSON.parse(raw) as Record<string, string | NintendoAccountConfig>
  const out: Record<string, NintendoAccountConfig> = {}
  for (const [label, val] of Object.entries(parsed)) {
    if (typeof val === 'string' && val.trim()) {
      out[label] = { sessionToken: val.trim() }
    } else if (val && typeof val === 'object' && val.sessionToken) {
      out[label] = val
    }
  }
  return out
}

export async function syncSwitch(dataDir: string): Promise<void> {
  const rawAccounts = process.env.NINTENDO_ACCOUNTS_JSON
  if (!rawAccounts) {
    throw new Error('NINTENDO_ACCOUNTS_JSON is required')
  }
  const accountMap = parseAccountMap(rawAccounts)
  const labels = Object.keys(accountMap)
  if (labels.length === 0) {
    throw new Error('NINTENDO_ACCOUNTS_JSON has no configured accounts')
  }

  const outPath = join(dataDir, 'sources/nintendo-switch.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const syncedAccounts = new Set<string>(labels)
  const existingByAccountNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    existingByAccountNorm.set(`${item.account}::${normalizeKey(item.title)}`, item)
  }

  const freshItems: SourceCopy[] = []
  let totalVgcs = 0
  let totalPlayed = 0

  for (const label of labels) {
    const cfg = accountMap[label]
    if (!cfg) continue
    const { accessToken, idToken, country } = await exchangeSessionToken(cfg.sessionToken)
    const effectiveCountry = cfg.country || country
    const [vgcs, histories] = await Promise.all([
      fetchAccountVgcs(idToken, effectiveCountry),
      fetchPlayHistories(accessToken),
    ])

    const historyByAppId = new Map<string, PlayHistoryEntry>()
    for (const h of histories) {
      if (!h.titleId) continue
      const key = h.titleId.toLowerCase()
      const prev = historyByAppId.get(key)
      if (!prev) {
        historyByAppId.set(key, { ...h })
      } else {
        prev.totalPlayedMinutes = (prev.totalPlayedMinutes ?? 0) + (h.totalPlayedMinutes ?? 0)
        if (h.lastPlayedAt && (!prev.lastPlayedAt || h.lastPlayedAt > prev.lastPlayedAt)) {
          prev.lastPlayedAt = h.lastPlayedAt
        }
      }
    }

    const seenAppIds = new Set<string>()
    for (const vgc of vgcs) {
      if (vgc.hasApplication === false) continue
      if (vgc.isLending) continue
      if (vgc.ownerNaId && vgc.userNaId && vgc.ownerNaId !== vgc.userNaId) continue
      const rawTitle = vgc.applicationName?.trim()
      const appId = vgc.applicationId?.trim()
      if (!rawTitle || !appId) continue
      const title = cleanTitle(rawTitle)
      if (NON_GAME_TITLES.has(title.toLowerCase())) continue

      seenAppIds.add(appId.toLowerCase())
      const prev = existingByAccountNorm.get(`${label}::${normalizeKey(title)}`)
      const hist = historyByAppId.get(appId.toLowerCase())

      const copy: SourceCopy = {
        title,
        platform: 'nintendo-switch',
        account: label,
        ownership: prev?.ownership ?? 'owned',
        externalId: appId,
      }
      const mins = Math.max(prev?.playtimeMinutes ?? 0, hist?.totalPlayedMinutes ?? 0)
      if (mins > 0) copy.playtimeMinutes = mins
      const lastPlayed = hist?.lastPlayedAt?.slice(0, 10) ?? prev?.lastPlayedAt
      if (lastPlayed) copy.lastPlayedAt = lastPlayed
      if (prev?.coverUrl) copy.coverUrl = prev.coverUrl
      if (prev?.acquiredAt) copy.acquiredAt = prev.acquiredAt
      if (prev?.price) copy.price = prev.price
      freshItems.push(copy)
      totalVgcs += 1
    }

    // Merge play history entries not covered by VGCs (e.g., physical cartridges played on this account)
    for (const [appIdKey, hist] of historyByAppId.entries()) {
      if (seenAppIds.has(appIdKey)) continue
      const rawTitle = hist.titleName?.trim()
      if (!rawTitle) continue
      const title = cleanTitle(rawTitle)
      if (NON_GAME_TITLES.has(title.toLowerCase())) continue
      const mins = hist.totalPlayedMinutes ?? 0
      if (mins <= 0) continue

      const prev = existingByAccountNorm.get(`${label}::${normalizeKey(title)}`)
      const copy: SourceCopy = {
        title,
        platform: 'nintendo-switch',
        account: label,
        ownership: prev?.ownership ?? 'physical',
        externalId: hist.titleId,
        playtimeMinutes: Math.max(prev?.playtimeMinutes ?? 0, mins),
      }
      const lastPlayed = hist.lastPlayedAt?.slice(0, 10) ?? prev?.lastPlayedAt
      if (lastPlayed) copy.lastPlayedAt = lastPlayed
      if (prev?.acquiredAt) copy.acquiredAt = prev.acquiredAt
      if (prev?.price) copy.price = prev.price
      freshItems.push(copy)
      totalPlayed += 1
    }
  }

  // Keep items from accounts not yet linked in NINTENDO_ACCOUNTS_JSON
  const preservedOtherAccounts = existing.filter((item) => !syncedAccounts.has(item.account))
  const merged = [...freshItems, ...preservedOtherAccounts].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'nintendo-switch',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items: merged,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced nintendo-switch: ${totalVgcs} digital VGCs + ${totalPlayed} played titles across ${labels.length} account(s) (total ${merged.length})`,
  )
}
