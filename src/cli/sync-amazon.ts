import { chmod, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { persistBwsSecret } from '../lib/bws'
import { normalizeKey } from '../lib/slug'
import type { SourceCopy, SourceSnapshot } from '../types'

interface NileLibraryEntry {
  id?: string
  product?: {
    id?: string
    title?: string
  }
  entitlementDateFromEpoch?: number
  purchasedDate?: string
}

interface NileBundle {
  version: 2
  files: Record<string, string>
}

async function restoreNileFiles(nileDir: string, rawUser: string): Promise<void> {
  await mkdir(nileDir, { recursive: true })
  const parsed = JSON.parse(rawUser) as Partial<NileBundle> & Record<string, unknown>
  if (parsed.version === 2 && parsed.files && typeof parsed.files === 'object') {
    for (const [name, b64] of Object.entries(parsed.files)) {
      const target = join(nileDir, name)
      await Bun.write(target, Buffer.from(b64, 'base64'))
      await chmod(target, 0o600)
    }
    return
  }
  const userPath = join(nileDir, 'user.json')
  await Bun.write(userPath, rawUser)
  await chmod(userPath, 0o600)
}

async function snapshotNileFiles(nileDir: string): Promise<string> {
  const names = (await readdir(nileDir))
    .filter((f) => f === 'current_user.json' || f === 'user.json' || f.endsWith('.enc'))
    .sort()
  const files: Record<string, string> = {}
  for (const name of names) {
    const buf = Buffer.from(await Bun.file(join(nileDir, name)).arrayBuffer())
    files[name] = buf.toString('base64')
  }
  return JSON.stringify({ version: 2, files } satisfies NileBundle)
}

export async function syncAmazon(dataDir: string): Promise<void> {
  const rawUser = process.env.AMAZON_NILE_USER_JSON
  if (!rawUser) {
    throw new Error('AMAZON_NILE_USER_JSON is required')
  }
  const account = process.env.AMAZON_ACCOUNT_LABEL || 'Amazon Games'
  const nileBin = process.env.NILE_BIN || 'nile'

  const cfgDir = await mkdtemp(join(tmpdir(), 'playlog-nile-'))
  const nileDir = join(cfgDir, 'nile')
  let entries: NileLibraryEntry[] = []

  try {
    await chmod(cfgDir, 0o700)
    await restoreNileFiles(nileDir, rawUser)

    const proc = Bun.spawn([nileBin, 'library', 'sync'], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, NILE_CONFIG_PATH: cfgDir },
    })
    const [, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (code !== 0) {
      throw new Error(`nile library sync failed (exit ${code}): ${stderr.trim()}`)
    }

    const libPath = join(nileDir, 'library.json')
    if (await Bun.file(libPath).exists()) {
      entries = (await Bun.file(libPath).json()) as NileLibraryEntry[]
    }

    const updatedBundle = await snapshotNileFiles(nileDir)
    if (updatedBundle !== rawUser.trim()) {
      await persistBwsSecret('AMAZON_NILE_USER_JSON', updatedBundle)
    }
  } finally {
    await rm(cfgDir, { recursive: true, force: true })
  }

  const outPath = join(dataDir, 'sources/amazon-games.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const byNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    byNorm.set(normalizeKey(item.title), { ...item })
  }

  let syncedCount = 0
  for (const entry of entries) {
    const title = entry.product?.title?.trim()
    if (!title) continue
    const norm = normalizeKey(title)
    const prev = byNorm.get(norm)
    const copy: SourceCopy = {
      title,
      platform: 'amazon-games',
      account,
      ownership: prev?.ownership === 'owned' ? 'owned' : 'free_claim',
    }
    const extId = entry.product?.id ?? entry.id
    if (extId) copy.externalId = extId
    if (entry.entitlementDateFromEpoch && entry.entitlementDateFromEpoch > 0) {
      copy.acquiredAt = new Date(entry.entitlementDateFromEpoch * 1000).toISOString().slice(0, 10)
    } else if (entry.purchasedDate) {
      copy.acquiredAt = entry.purchasedDate.slice(0, 10)
    } else if (prev?.acquiredAt) {
      copy.acquiredAt = prev.acquiredAt
    }
    if (prev?.playtimeMinutes) copy.playtimeMinutes = prev.playtimeMinutes
    if (prev?.lastPlayedAt) copy.lastPlayedAt = prev.lastPlayedAt
    byNorm.set(norm, copy)
    syncedCount += 1
  }

  const merged = [...byNorm.values()].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'amazon-games',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items: merged,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(`synced amazon-games: ${syncedCount} nile items merged (total ${merged.length})`)
}
