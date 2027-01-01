import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { persistBwsSecret } from '../lib/bws'
import { cleanTitle, normalizeKey } from '../lib/slug'
import type { Ownership, SourceCopy, SourceSnapshot } from '../types'

const EA_SILENT_AUTH_URL =
  'https://accounts.ea.com/connect/auth' +
  '?client_id=DX_DROP_JS_WEB_APP' +
  '&response_type=token' +
  '&prompt=none' +
  '&redirect_uri=https%3A%2F%2Fwww.ea.com%2Fstatic-pages%2Fauth.html'

const EA_GRAPHQL_URL = 'https://service-aggregation-layer.juno.ea.com/graphql'
const EA_CLIENT_ID = 'EAX-JUNO-CLIENT'
// Juno GraphQL drops the connection for clients without a browser user agent.
const EA_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

interface EaAuthCookies {
  remid?: string
  sid?: string
  /** Device ID the login is bound to; EA rejects the other two without it. */
  _nx_mpcid?: string
}

const cookieHeader = (cookies: EaAuthCookies): string =>
  Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ')

interface EaEntitlementItem {
  id?: string
  status?: string
  product?: {
    id?: string
    name?: string
    downloadable?: boolean
    gameSlug?: string
    trialDetails?: { trialType?: string } | null
    baseItem?: { title?: string; gameType?: string } | null
    gameProductUser?: {
      ownershipMethods?: string[]
      initialEntitlementDate?: string
    } | null
  } | null
}

interface EaRecentGame {
  gameSlug?: string
  totalPlayTimeSeconds?: number
  lastSessionEndDate?: string
}

interface EaGqlResponse<T> {
  data?: T
  errors?: Array<{ message?: string }>
}

function normalizeIsoDate(ts?: string | null): string | undefined {
  if (!ts) return undefined
  const ms = Date.parse(ts)
  if (!Number.isFinite(ms) || ms <= 86_400_000) return undefined
  return new Date(ms).toISOString().slice(0, 10)
}

function updateCookiesFromHeaders(cookies: EaAuthCookies, headers: Headers): boolean {
  const setCookies = headers.getSetCookie?.() ?? []
  let changed = false
  for (const raw of setCookies) {
    const first = raw.split(';')[0] ?? ''
    const eq = first.indexOf('=')
    if (eq === -1) continue
    const name = first.slice(0, eq).trim()
    const val = first.slice(eq + 1).trim()
    if (!val || val === 'deleted') continue
    if (name === 'remid' && val !== cookies.remid) {
      cookies.remid = val
      changed = true
    } else if (name === 'sid' && val !== cookies.sid) {
      cookies.sid = val
      changed = true
    }
  }
  return changed
}

async function exchangeCookiesForAccessToken(
  cookies: EaAuthCookies,
): Promise<{ accessToken: string; cookiesChanged: boolean }> {
  if (!cookies.remid && !cookies.sid) {
    throw new Error('EA_AUTH_COOKIES_JSON must include remid and/or sid')
  }

  let url = EA_SILENT_AUTH_URL
  let cookiesChanged = false
  for (let hop = 0; hop < 5; hop += 1) {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: {
        Cookie: cookieHeader(cookies),
        'User-Agent': EA_UA,
      },
    })
    if (updateCookiesFromHeaders(cookies, res.headers)) cookiesChanged = true
    const location = res.headers.get('location')
    if (!location) {
      throw new Error(`EA silent auth did not redirect (HTTP ${res.status}); session expired`)
    }
    const hashIdx = location.indexOf('#')
    if (hashIdx !== -1) {
      const params = new URLSearchParams(location.slice(hashIdx + 1))
      const token = params.get('access_token')
      if (token) return { accessToken: token, cookiesChanged }
      const err = params.get('error') ?? params.get('error_code') ?? 'unknown'
      throw new Error(`EA silent auth rejected (${err}); refresh EA_AUTH_COOKIES_JSON`)
    }
    url = new URL(location, url).toString()
  }
  throw new Error('EA silent auth exceeded redirect limit')
}

async function eaGraphql<T>(accessToken: string, query: string): Promise<T> {
  const res = await fetch(`${EA_GRAPHQL_URL}?query=${encodeURIComponent(query)}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'x-client-id': EA_CLIENT_ID,
      'User-Agent': EA_UA,
      Accept: 'application/json',
    },
  })
  if (!res.ok) {
    throw new Error(`EA GraphQL failed: HTTP ${res.status}`)
  }
  const json = (await res.json()) as EaGqlResponse<T>
  if (!json.data) {
    throw new Error(`EA GraphQL error: ${json.errors?.[0]?.message ?? 'empty data'}`)
  }
  return json.data
}

function isDlcOrTrial(item: EaEntitlementItem): boolean {
  const product = item.product
  if (!product) return true
  if (product.trialDetails?.trialType) return true
  const gameType = (product.baseItem?.gameType ?? '').toLowerCase()
  return gameType === 'extra_content' || gameType === 'expansion' || gameType === 'dlc'
}

function resolveOwnership(methods?: string[], prev?: SourceCopy): Ownership {
  if (prev?.price) return 'owned'
  const upper = (methods ?? []).map((m) => m.toUpperCase())
  if (upper.some((m) => m.includes('SUBSCRIPTION') || m.includes('EA_PLAY'))) return 'subscription'
  if (prev?.ownership === 'free_claim') return 'free_claim'
  if (upper.includes('PURCHASE') || upper.includes('RETAIL')) return 'owned'
  return prev?.ownership ?? 'owned'
}

export async function syncEa(dataDir: string): Promise<void> {
  const raw = process.env.EA_AUTH_COOKIES_JSON
  if (!raw) {
    throw new Error('EA_AUTH_COOKIES_JSON is required')
  }
  const cookies = JSON.parse(raw) as EaAuthCookies
  const { accessToken, cookiesChanged } = await exchangeCookiesForAccessToken(cookies)
  if (cookiesChanged) {
    await persistBwsSecret('EA_AUTH_COOKIES_JSON', JSON.stringify(cookies))
  }

  const ownedQuery =
    'query getOwnedGames {' +
    ' me {' +
    '  player { pd displayName }' +
    '  ownedGameProducts(storefronts: [EA], locale: "DEFAULT", paging: {limit: 9999, next: null}, orderBy: {field: NAME, direction: ASC}) {' +
    '   items {' +
    '    id: originOfferId' +
    '    status' +
    '    product {' +
    '     id name downloadable gameSlug' +
    '     trialDetails { trialType }' +
    '     baseItem(availabilities: [VISIBLE]) { title gameType }' +
    '     gameProductUser(storefronts: [EA]) { ownershipMethods initialEntitlementDate }' +
    '    }' +
    '   }' +
    '  }' +
    ' }' +
    '}'

  const ownedData = await eaGraphql<{
    me?: {
      player?: { displayName?: string }
      ownedGameProducts?: { items?: EaEntitlementItem[] }
    }
  }>(accessToken, ownedQuery)

  const account = process.env.EA_ACCOUNT_LABEL || ownedData.me?.player?.displayName || 'EA-Main'
  const rawItems = ownedData.me?.ownedGameProducts?.items ?? []

  // Deduplicate by gameSlug, preferring downloadable / earliest entitlement
  const bySlug = new Map<string, EaEntitlementItem>()
  for (const item of rawItems) {
    if (isDlcOrTrial(item)) continue
    const slug = item.product?.gameSlug?.trim() || item.id?.trim() || ''
    if (!slug) continue
    const prev = bySlug.get(slug)
    if (!prev || (!prev.product?.downloadable && item.product?.downloadable)) {
      bySlug.set(slug, item)
    }
  }

  // Fetch playtime via recentGames in batches of 25 slugs
  const slugs = [...bySlug.values()]
    .map((x) => x.product?.gameSlug?.trim())
    .filter((s): s is string => Boolean(s))
  const playtimes = new Map<string, { minutes: number; lastPlayedAt?: string }>()
  for (let i = 0; i < slugs.length; i += 25) {
    const batch = slugs.slice(i, i + 25)
    const ptQuery = `query{me{recentGames(gameSlugs:${JSON.stringify(batch)}){items{gameSlug totalPlayTimeSeconds lastSessionEndDate}}}}`
    try {
      const ptData = await eaGraphql<{ me?: { recentGames?: { items?: EaRecentGame[] } } }>(
        accessToken,
        ptQuery,
      )
      for (const row of ptData.me?.recentGames?.items ?? []) {
        if (!row.gameSlug) continue
        const sec = Number(row.totalPlayTimeSeconds ?? 0)
        playtimes.set(row.gameSlug, {
          minutes: Number.isFinite(sec) && sec > 0 ? Math.round(sec / 60) : 0,
          lastPlayedAt: normalizeIsoDate(row.lastSessionEndDate),
        })
      }
    } catch {
      // Non-fatal if playtime endpoint temporarily fails for a batch
    }
  }

  const outPath = join(dataDir, 'sources/ea.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []
  const existingByNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    existingByNorm.set(normalizeKey(item.title), item)
  }

  const items: SourceCopy[] = []
  for (const ent of bySlug.values()) {
    const rawName = ent.product?.name?.trim() || ent.product?.baseItem?.title?.trim()
    if (!rawName) continue
    const title = cleanTitle(rawName)
    const prev = existingByNorm.get(normalizeKey(title))
    const slug = ent.product?.gameSlug?.trim()
    const pt = slug ? playtimes.get(slug) : undefined

    const copy: SourceCopy = {
      title,
      platform: 'ea',
      account,
      ownership: resolveOwnership(ent.product?.gameProductUser?.ownershipMethods, prev),
    }
    if (ent.id) copy.externalId = ent.id
    const acquiredAt =
      normalizeIsoDate(ent.product?.gameProductUser?.initialEntitlementDate) ?? prev?.acquiredAt
    if (acquiredAt) copy.acquiredAt = acquiredAt
    if (pt && pt.minutes > 0) copy.playtimeMinutes = pt.minutes
    else if (prev?.playtimeMinutes) copy.playtimeMinutes = prev.playtimeMinutes
    if (pt?.lastPlayedAt) copy.lastPlayedAt = pt.lastPlayedAt
    else if (prev?.lastPlayedAt) copy.lastPlayedAt = prev.lastPlayedAt
    if (prev?.price) copy.price = prev.price
    items.push(copy)
  }

  items.sort((a, b) => a.title.localeCompare(b.title))
  const snapshot: SourceSnapshot = {
    source: 'ea',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(`synced ea: ${items.length} games (${playtimes.size} with playtime)`)
}
