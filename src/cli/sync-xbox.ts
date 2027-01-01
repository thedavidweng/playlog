import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { normalizeKey } from '../lib/slug'
import type { SourceCopy, SourceSnapshot } from '../types'

interface OpenXblTitle {
  titleId?: string
  name?: string
  type?: string
  titleHistory?: {
    lastTimePlayed?: string
  }
}

interface OpenXblResponse {
  titles?: OpenXblTitle[]
  content?: {
    titles?: OpenXblTitle[]
  }
}

interface XboxAccount {
  profileUsers?: Array<{ id?: string; settings?: Array<{ id?: string; value?: string }> }>
}

interface XboxStatsResponse {
  content?: XboxStatsResponse
  statlistscollection?: Array<{
    stats?: Array<{ name?: string; titleid?: string; value?: string | number }>
  }>
}

async function fetchMinutesPlayed(
  xuid: string,
  titleIds: string[],
  headers: Record<string, string>,
): Promise<Map<string, number>> {
  const minutes = new Map<string, number>()
  for (let i = 0; i < titleIds.length; i += 100) {
    const batch = titleIds.slice(i, i + 100)
    const res = await fetch('https://api.xbl.io/v2/player/stats', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        arrangebyfield: 'xuid',
        xuids: [xuid],
        groups: batch.map((titleId) => ({ name: 'Hero', titleId })),
        stats: batch.map((titleId) => ({ name: 'MinutesPlayed', titleId })),
      }),
    })
    if (!res.ok) throw new Error(`OpenXBL player stats failed: ${res.status}`)
    const data = (await res.json()) as XboxStatsResponse
    const lists = data.content?.statlistscollection ?? data.statlistscollection ?? []
    for (const stat of lists.flatMap((l) => l.stats ?? [])) {
      const value = Number(stat.value)
      if (stat.name === 'MinutesPlayed' && stat.titleid && value > 0) {
        minutes.set(stat.titleid, value)
      }
    }
  }
  return minutes
}

export async function syncXbox(dataDir: string): Promise<void> {
  const apiKey = process.env.OPENXBL_API_KEY
  if (!apiKey) {
    throw new Error('OPENXBL_API_KEY is required for Xbox CI sync')
  }
  const xblHeaders = {
    'X-Authorization': apiKey,
    Accept: 'application/json',
    'Accept-Language': 'en-US',
  }
  const [res, acctRes] = await Promise.all([
    fetch('https://api.xbl.io/v2/player/titleHistory', { headers: xblHeaders }),
    fetch('https://api.xbl.io/v2/account', { headers: xblHeaders }),
  ])
  if (!res.ok) {
    throw new Error(`OpenXBL API failed: ${res.status}`)
  }
  if (!acctRes.ok) throw new Error(`OpenXBL account failed: ${acctRes.status}`)
  const acctData = (await acctRes.json()) as XboxAccount & { content?: XboxAccount }
  const profile = (acctData.content?.profileUsers ?? acctData.profileUsers)?.[0]
  if (!profile?.id) throw new Error('OpenXBL account response has no XUID')
  const gamertag =
    process.env.XBOX_ACCOUNT_LABEL?.trim() ||
    profile.settings?.find((s) => s.id === 'Gamertag')?.value?.trim()

  const data = (await res.json()) as OpenXblResponse
  const titles = data.content?.titles ?? data.titles ?? []
  const outPath = join(dataDir, 'sources/xbox.json')

  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  // OpenXBL titleHistory includes Windows Game Bar launches and departed titles;
  // live Game Pass subscriptions come exclusively from sync-gamepass.ts.
  const byNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    if (item.ownership === 'subscription') continue
    byNorm.set(normalizeKey(item.title), { ...item, ...(gamertag ? { account: gamertag } : {}) })
  }

  const minutesPlayed = await fetchMinutesPlayed(
    profile.id,
    titles.flatMap((t) => (t.titleId ? [t.titleId] : [])),
    xblHeaders,
  )

  let updated = 0
  let unmatchedPlayed = 0
  for (const title of titles) {
    if (!title.name || (title.type && title.type !== 'Game')) continue
    const lastPlayedAt = title.titleHistory?.lastTimePlayed?.slice(0, 10)
    const norm = normalizeKey(title.name)
    const prev = byNorm.get(norm)
    if (prev) {
      if (title.titleId) prev.externalId = title.titleId
      if (lastPlayedAt && (!prev.lastPlayedAt || lastPlayedAt > prev.lastPlayedAt)) {
        prev.lastPlayedAt = lastPlayedAt
      }
      const minutes = minutesPlayed.get(title.titleId ?? '')
      if (minutes) prev.playtimeMinutes = minutes
      updated += 1
    } else if (minutesPlayed.has(title.titleId ?? '')) {
      unmatchedPlayed += 1
    }
  }

  const items = [...byNorm.values()].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'xbox',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }

  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced xbox: ${items.length} total (${updated} titles updated from OpenXBL, ${minutesPlayed.size} with playtime, ${unmatchedPlayed} of those not in the library)`,
  )
}
