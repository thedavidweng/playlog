import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { runPool } from '../lib/pool'
import { normalizeKey } from '../lib/slug'
import { readSnapshot } from '../lib/snapshot'
import type { SourceCopy, SourceSnapshot } from '../types'

interface OpenXblTitle {
  titleId?: string
  name?: string
  type?: string
  devices?: string[]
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

// OpenXBL's free plan allows 150 requests an hour; titles over the cap wait for the next sync.
const MAX_STATS_REQUESTS = 120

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

  const previous = await readSnapshot(outPath)
  const existing = previous?.items ?? []
  const lastSyncDay = previous?.syncedAt.slice(0, 10) ?? ''

  // OpenXBL titleHistory includes Windows Game Bar launches and departed titles, so it never adds
  // games; sync-gamepass.ts owns the Game Pass list and keeps the playtime written here.
  const byNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    if (item.ownership === 'subscription') continue
    byNorm.set(normalizeKey(item.title), { ...item, ...(gamertag ? { account: gamertag } : {}) })
  }

  const gamePassPath = join(dataDir, 'sources/xbox-gamepass.json')
  const gamePass = await readSnapshot(gamePassPath)
  const gamePassItems = gamePass?.items ?? []
  const gamePassByNorm = new Map(gamePassItems.map((i) => [normalizeKey(i.title), i]))

  const due: Array<{ copy: SourceCopy; titleId: string; lastPlayedAt: string }> = []
  let updated = 0
  for (const title of titles) {
    if (!title.name || (title.type && title.type !== 'Game')) continue
    // Win32 is Game Bar noticing a copy from another PC store: no minutes, and not an Xbox session.
    if (title.devices?.every((d) => d === 'Win32')) continue
    const lastPlayedAt = title.titleHistory?.lastTimePlayed?.slice(0, 10) ?? ''
    const norm = normalizeKey(title.name)
    const owned = byNorm.get(norm)
    if (owned) {
      if (title.titleId) owned.externalId = title.titleId
      if (lastPlayedAt > (owned.lastPlayedAt ?? '')) owned.lastPlayedAt = lastPlayedAt
      updated += 1
    }
    const copy = owned ?? gamePassByNorm.get(norm)
    if (!copy || !title.titleId) continue
    // A stored zero means Xbox was asked and keeps no time for this title.
    if (copy.playtimeMinutes === undefined || lastPlayedAt >= lastSyncDay) {
      due.push({ copy, titleId: title.titleId, lastPlayedAt })
    }
  }

  const batch = due
    .sort((a, b) => b.lastPlayedAt.localeCompare(a.lastPlayedAt))
    .slice(0, MAX_STATS_REQUESTS)
  await runPool(batch, 4, async ({ copy, titleId, lastPlayedAt }) => {
    copy.playtimeMinutes = Math.max(
      await fetchMinutesPlayed(titleId, xblHeaders),
      copy.playtimeMinutes ?? 0,
    )
    // Game Pass copies only count as played once Xbox reports minutes.
    if (copy.ownership === 'subscription' && copy.playtimeMinutes > 0 && lastPlayedAt) {
      copy.lastPlayedAt = lastPlayedAt
    }
  })
  if (gamePass) await Bun.write(gamePassPath, `${JSON.stringify(gamePass, null, 2)}\n`)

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
  const timed = (list: SourceCopy[]) => list.filter((i) => i.playtimeMinutes).length
  console.log(
    `synced xbox: ${items.length} total (${updated} titles updated from OpenXBL, ${timed(items)} with playtime, ${timed(gamePassItems)} more on Game Pass; asked for ${batch.length} of ${due.length} due)`,
  )
}
