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

export async function syncXbox(dataDir: string): Promise<void> {
  const apiKey = process.env.OPENXBL_API_KEY
  if (!apiKey) {
    throw new Error('OPENXBL_API_KEY is required for Xbox CI sync')
  }
  const account = process.env.XBOX_ACCOUNT_LABEL || 'David-Main'

  const res = await fetch('https://api.xbl.io/v2/player/titleHistory', {
    headers: {
      'X-Authorization': apiKey,
      Accept: 'application/json',
      'Accept-Language': 'en-US',
    },
  })
  if (!res.ok) {
    throw new Error(`OpenXBL API failed: ${res.status}`)
  }

  const data = (await res.json()) as OpenXblResponse
  const titles = data.content?.titles ?? data.titles ?? []
  const outPath = join(dataDir, 'sources/xbox.json')

  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const byNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    byNorm.set(normalizeKey(item.title), { ...item })
  }

  let updated = 0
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
      updated += 1
    } else if (lastPlayedAt) {
      byNorm.set(norm, {
        title: title.name,
        platform: 'xbox',
        account,
        ownership: 'subscription',
        externalId: title.titleId,
        lastPlayedAt,
      })
      updated += 1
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
  console.log(`synced xbox: ${items.length} total (${updated} titles updated from OpenXBL)`)
}
