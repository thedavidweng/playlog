import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { scrubNote } from '../lib/pii'
import {
  type Ownership,
  OWNERSHIPS,
  type Platform,
  PLATFORMS,
  type SourceCopy,
  type SourceSnapshot,
  type SyncMode,
} from '../types'

interface RawImportItem {
  title?: string
  app_title?: string
  name?: string
  account?: string
  ownership?: Ownership
  externalId?: string
  app_name?: string
  appid?: number | string
  playtimeMinutes?: number
  lastPlayedAt?: string
  acquiredAt?: string
  price?: string
  note?: string
}

export async function importSource(
  sourceArg: string,
  inputPath: string,
  dataDir: string,
  syncMode: SyncMode = 'local-browser',
  defaultAccount?: string,
  defaultOwnership: Ownership = 'owned',
): Promise<void> {
  const isSteamFamily = sourceArg === 'steam-family'
  const platform = (isSteamFamily ? 'steam' : sourceArg) as Platform
  if (!PLATFORMS.includes(platform)) {
    throw new Error(`Unsupported platform: ${sourceArg}`)
  }
  if (!OWNERSHIPS.includes(defaultOwnership)) {
    throw new Error(`Unsupported ownership: ${defaultOwnership}`)
  }

  const raw = (await Bun.file(inputPath).json()) as RawImportItem[] | { items: RawImportItem[] }
  const rows = Array.isArray(raw) ? raw : raw.items
  if (!Array.isArray(rows)) {
    throw new Error('Input JSON must be an array or { items: [...] }')
  }

  const imported: SourceCopy[] = []
  for (const row of rows) {
    const title = (row.title ?? row.app_title ?? row.name ?? '').trim()
    if (!title) continue
    const account = (row.account ?? defaultAccount ?? `${platform}-main`).trim()
    const ownership: Ownership = isSteamFamily
      ? 'family_shared'
      : (row.ownership ?? defaultOwnership)
    const copy: SourceCopy = { title, platform, account, ownership }
    const ext =
      row.externalId ?? row.app_name ?? (row.appid !== undefined ? String(row.appid) : undefined)
    if (ext) copy.externalId = ext
    if (typeof row.playtimeMinutes === 'number' && row.playtimeMinutes > 0) {
      copy.playtimeMinutes = Math.round(row.playtimeMinutes)
    }
    if (row.lastPlayedAt) copy.lastPlayedAt = row.lastPlayedAt
    if (row.acquiredAt) copy.acquiredAt = row.acquiredAt
    if (row.price) copy.price = row.price
    if (row.note) {
      const cleaned = scrubNote(row.note)
      if (cleaned) copy.note = cleaned
    }
    imported.push(copy)
  }

  const outPath = join(dataDir, `sources/${platform}.json`)
  let finalItems = imported

  if (isSteamFamily && (await Bun.file(outPath).exists())) {
    const existing = (await Bun.file(outPath).json()) as SourceSnapshot
    finalItems = [...existing.items.filter((i) => i.ownership !== 'family_shared'), ...imported]
  } else if (defaultAccount && (await Bun.file(outPath).exists())) {
    const existing = (await Bun.file(outPath).json()) as SourceSnapshot
    finalItems = [...existing.items.filter((i) => i.account !== defaultAccount), ...imported]
  }

  finalItems.sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: platform,
    syncedAt: new Date().toISOString(),
    syncMode,
    items: finalItems,
  }

  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `imported ${imported.length} items into sources/${platform}.json (total ${finalItems.length})`,
  )
}
