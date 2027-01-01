import { join } from 'node:path'

import type { SourceCopy, SourceSnapshot, SyncMode } from '../types'

const pathOf = (dataDir: string, source: string) => join(dataDir, `sources/${source}.json`)

export async function writeJson(path: string, data: unknown): Promise<void> {
  await Bun.write(path, `${JSON.stringify(data, null, 2)}\n`)
}

export async function readSnapshot(
  dataDir: string,
  source: string,
): Promise<SourceSnapshot | undefined> {
  const file = Bun.file(pathOf(dataDir, source))
  return (await file.exists()) ? ((await file.json()) as SourceSnapshot) : undefined
}

export async function readItems(dataDir: string, source: string): Promise<SourceCopy[]> {
  return (await readSnapshot(dataDir, source))?.items ?? []
}

export async function writeItems(
  dataDir: string,
  source: string,
  items: SourceCopy[],
  syncMode: SyncMode = 'ci',
): Promise<void> {
  const key = (i: SourceCopy) => `${i.account}:${i.title}:${i.externalId ?? ''}`
  const snapshot: SourceSnapshot = {
    source,
    syncedAt: new Date().toISOString(),
    syncMode,
    items: items.toSorted((a, b) => key(a).localeCompare(key(b))),
  }
  await writeJson(pathOf(dataDir, source), snapshot)
}
