import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { persistBwsSecret } from '../lib/bws'
import { runPool } from '../lib/pool'
import { cleanTitle, normalizeKey } from '../lib/slug'
import type { SourceCopy, SourceSnapshot } from '../types'

const UBISOFT_APP_ID = 'f68a4bb5-608a-4ff2-8123-be8ef797e0a6'
const UBISOFT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

interface UbisoftAuthState {
  ticket?: string
  sessionId?: string
  rememberMeTicket?: string
  userId?: string
  username?: string
}

interface UbisoftSessionResponse {
  ticket?: string
  sessionId?: string
  rememberMeTicket?: string
  userId?: string
  nameOnPlatform?: string
  username?: string
}

interface UbisoftGameNode {
  id?: string
  spaceId?: string
  name?: string
  viewer?: {
    meta?: {
      ownedPlatformGroups?: Array<{ name?: string; type?: string }>
    }
  }
}

interface UbisoftAllGamesResponse {
  data?: {
    viewer?: {
      ownedGames?: {
        nodes?: UbisoftGameNode[]
      }
    }
  }
}

export interface UbisoftStat {
  statName?: string
  unit?: string
  value?: string
}

// Every game names its stats differently. These are whole-game totals, or the solo/co-op/PvP
// and per-title parts that only add up to one; activity timers such as skiing are left out.
const PLAYTIME_STAT =
  /^(playtime(absolute)?|(absolute|total)playtime|(p?total)?timeplayed(total)?|timeingame|totaldancetime|timeplayed\.contextid\.game|timeplayed\.gameplayed\..+|(solo|coop|pvp)(global)?playtime)$/i

export function playtimeFromStats(stats: UbisoftStat[]): number {
  const seconds = stats
    .filter((s) => s.unit === 'Seconds' && PLAYTIME_STAT.test(s.statName ?? ''))
    .reduce((sum, s) => sum + Number(s.value ?? 0), 0)
  return Math.round(seconds / 60)
}

async function refreshUbisoftSession(auth: UbisoftAuthState): Promise<UbisoftAuthState> {
  const baseHeaders = {
    'Content-Type': 'application/json',
    'Ubi-AppId': UBISOFT_APP_ID,
    'User-Agent': UBISOFT_UA,
    Origin: 'https://connect.ubisoft.com',
    Referer: 'https://connect.ubisoft.com/',
  }

  // Prefer rememberMeTicket (long-lived) to mint a fresh session ticket
  if (auth.rememberMeTicket) {
    const res = await fetch('https://public-ubiservices.ubi.com/v3/profiles/sessions', {
      method: 'POST',
      headers: {
        ...baseHeaders,
        Authorization: `rm_v1 t=${auth.rememberMeTicket}`,
      },
      body: JSON.stringify({ rememberMe: true }),
    })
    if (res.ok) {
      const data = (await res.json()) as UbisoftSessionResponse
      return {
        ticket: data.ticket ?? auth.ticket,
        sessionId: data.sessionId ?? auth.sessionId,
        rememberMeTicket: data.rememberMeTicket ?? auth.rememberMeTicket,
        userId: data.userId ?? auth.userId,
        username: data.nameOnPlatform ?? data.username ?? auth.username,
      }
    }
  }

  if (auth.ticket) {
    const res = await fetch('https://public-ubiservices.ubi.com/v3/profiles/sessions', {
      method: 'PUT',
      headers: {
        ...baseHeaders,
        Authorization: `Ubi_v1 t=${auth.ticket}`,
      },
    })
    if (res.ok) {
      const data = (await res.json()) as UbisoftSessionResponse
      return {
        ticket: data.ticket ?? auth.ticket,
        sessionId: data.sessionId ?? auth.sessionId,
        rememberMeTicket: data.rememberMeTicket ?? auth.rememberMeTicket,
        userId: data.userId ?? auth.userId,
        username: data.nameOnPlatform ?? data.username ?? auth.username,
      }
    }
  }

  throw new Error('Ubisoft session refresh failed; re-authenticate UBISOFT_AUTH_JSON')
}

export async function syncUbisoft(dataDir: string): Promise<void> {
  const raw = process.env.UBISOFT_AUTH_JSON
  if (!raw) {
    throw new Error('UBISOFT_AUTH_JSON is required')
  }
  const initial = JSON.parse(raw) as UbisoftAuthState
  const auth = await refreshUbisoftSession(initial)
  if (!auth.ticket || !auth.sessionId) {
    throw new Error('Ubisoft session missing ticket or sessionId')
  }

  const serialized = JSON.stringify(auth)
  if (serialized !== raw.trim()) {
    await persistBwsSecret('UBISOFT_AUTH_JSON', serialized)
  }

  const query = `query AllGames {
    viewer {
      id
      ownedGames: games(filterBy: {isOwned: true}) {
        totalCount
        nodes {
          id
          spaceId
          name
          viewer {
            meta {
              ownedPlatformGroups { name type }
            }
          }
        }
      }
    }
  }`

  const gqlRes = await fetch('https://public-ubiservices.ubi.com/v1/profiles/me/uplay/graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Ubi_v1 t=${auth.ticket}`,
      'Ubi-AppId': UBISOFT_APP_ID,
      'Ubi-SessionId': auth.sessionId,
      'User-Agent': UBISOFT_UA,
    },
    body: JSON.stringify({ operationName: 'AllGames', variables: { owned: true }, query }),
  })
  if (!gqlRes.ok) {
    throw new Error(`Ubisoft AllGames GraphQL failed: HTTP ${gqlRes.status}`)
  }

  const gqlData = (await gqlRes.json()) as UbisoftAllGamesResponse
  const nodes = gqlData.data?.viewer?.ownedGames?.nodes ?? []
  const account = process.env.UBISOFT_ACCOUNT_LABEL || auth.username || 'Ubisoft-Main'

  const outPath = join(dataDir, 'sources/ubisoft.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []
  const existingByNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    existingByNorm.set(normalizeKey(item.title), item)
  }

  const byNorm = new Map<string, SourceCopy>()
  for (const node of nodes) {
    const rawTitle = node.name?.trim()
    if (!rawTitle) continue
    const title = cleanTitle(rawTitle)
    const norm = normalizeKey(title)
    if (!norm || byNorm.has(norm)) continue
    const prev = existingByNorm.get(norm)
    const copy: SourceCopy = {
      title,
      platform: 'ubisoft',
      account,
      ownership: prev?.ownership ?? 'owned',
    }
    const extId = node.spaceId ?? node.id
    if (extId) copy.externalId = extId
    if (prev?.acquiredAt) copy.acquiredAt = prev.acquiredAt
    if (prev?.price) copy.price = prev.price
    if (prev?.playtimeMinutes) copy.playtimeMinutes = prev.playtimeMinutes
    byNorm.set(norm, copy)
  }

  await runPool([...byNorm.values()], 4, async (copy) => {
    const res = await fetch(
      `https://public-ubiservices.ubi.com/v1/profiles/${auth.userId}/statscard?spaceId=${copy.externalId}`,
      {
        headers: {
          Authorization: `Ubi_v1 t=${auth.ticket}`,
          'Ubi-AppId': UBISOFT_APP_ID,
          'Ubi-SessionId': String(auth.sessionId),
          'Ubi-RequestedPlatformType': 'uplay',
          'Ubi-LocaleCode': 'en-GB',
          'User-Agent': UBISOFT_UA,
        },
      },
    )
    // 412 is how Ubisoft says a game keeps no stats for this player.
    if (res.status === 412) return
    if (!res.ok) throw new Error(`Ubisoft stats failed: HTTP ${res.status}`)
    const { Statscards } = (await res.json()) as { Statscards?: UbisoftStat[] }
    const minutes = playtimeFromStats(Statscards ?? [])
    if (minutes > 0) copy.playtimeMinutes = minutes
  })

  const items = [...byNorm.values()].sort((a, b) => a.title.localeCompare(b.title))
  const snapshot: SourceSnapshot = {
    source: 'ubisoft',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced ubisoft: ${items.length} owned games, ${items.filter((i) => i.playtimeMinutes).length} with playtime`,
  )
}
