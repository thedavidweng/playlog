import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { runPool } from '../lib/pool'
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

interface XboxTitleStats {
  content?: {
    statlistscollection?: Array<{ stats?: Array<{ name?: string; value?: string }> }>
  }
}

async function fetchMinutesPlayed(
  titleId: string,
  headers: Record<string, string>,
): Promise<number> {
  const res = await fetch(`https://api.xbl.io/v2/achievements/stats/${titleId}`, { headers })
  if (!res.ok) throw new Error(`OpenXBL title stats failed: ${res.status}`)
  const data = (await res.json()) as XboxTitleStats
  const stats = data.content?.statlistscollection?.flatMap((l) => l.stats ?? []) ?? []
  return Number(stats.find((s) => s.name === 'MinutesPlayed')?.value ?? 0)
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
  let gamertag = process.env.XBOX_ACCOUNT_LABEL?.trim() || ''
  if (!gamertag && acctRes.ok) {
    const acctData = (await acctRes.json()) as {
      content?: { profileUsers?: Array<{ settings?: Array<{ id?: string; value?: string }> }> }
      profileUsers?: Array<{ settings?: Array<{ id?: string; value?: string }> }>
    }
    const users = acctData.content?.profileUsers ?? acctData.profileUsers ?? []
    gamertag = users[0]?.settings?.find((s) => s.id === 'Gamertag')?.value?.trim() ?? ''
  }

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

  const played: Array<{ copy: SourceCopy; titleId: string }> = []
  let updated = 0
  for (const title of titles) {
    if (!title.name || (title.type && title.type !== 'Game')) continue
    const lastPlayedAt = title.titleHistory?.lastTimePlayed?.slice(0, 10)
    const norm = normalizeKey(title.name)
    const prev = byNorm.get(norm)
    if (prev) {
      if (title.titleId) {
        prev.externalId = title.titleId
        played.push({ copy: prev, titleId: title.titleId })
      }
      if (lastPlayedAt && (!prev.lastPlayedAt || lastPlayedAt > prev.lastPlayedAt)) {
        prev.lastPlayedAt = lastPlayedAt
      }
      updated += 1
    }
  }

  // OpenXBL allows 150 requests an hour, so only library titles that were launched are queried.
  await runPool(played, 4, async ({ copy, titleId }) => {
    const minutes = await fetchMinutesPlayed(titleId, xblHeaders)
    if (minutes > (copy.playtimeMinutes ?? 0)) copy.playtimeMinutes = minutes
  })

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
    `synced xbox: ${items.length} total (${updated} titles updated from OpenXBL, ${items.filter((i) => i.playtimeMinutes).length} with playtime)`,
  )
}
