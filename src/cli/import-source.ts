import { scrubNote } from '../lib/pii'
import { readItems, writeItems } from '../lib/snapshot'
import {
  type Ownership,
  OWNERSHIPS,
  type Platform,
  PLATFORMS,
  type SourceCopy,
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

  const existing = await readItems(dataDir, platform)
  const kept = isSteamFamily
    ? existing.filter((i) => i.ownership !== 'family_shared')
    : existing.filter((i) => defaultAccount && i.account !== defaultAccount)
  await writeItems(dataDir, platform, [...kept, ...imported], syncMode)
  console.log(`imported ${imported.length} items into sources/${platform}.json`)
}
