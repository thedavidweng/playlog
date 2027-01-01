import { chmod, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { NileBundle } from '../lib/amazon'
import type { Source } from '../lib/config'
import { persistSecret } from '../lib/secrets'
import { normalizeKey } from '../lib/slug'
import { readItems, writeItems } from '../lib/snapshot'
import { isoDay } from '../lib/time'

const NILE = 'github:imLinguin/nile[bin=nile]@1.2.0'

interface NileLibraryEntry {
  product?: {
    id?: string
    title?: string
  }
  entitlementDateFromEpoch?: number
  purchasedDate?: string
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

async function sync(dataDir: string): Promise<void> {
  const rawUser = process.env.AMAZON_NILE_USER_JSON ?? ''
  const dir = await mkdtemp(join(tmpdir(), 'playlog-nile-'))
  const nileDir = join(dir, 'nile')
  let entries: NileLibraryEntry[]
  try {
    await restoreNileFiles(nileDir, rawUser)
    await Bun.$`mise x ${NILE} -- nile library sync`
      .env({ ...process.env, NILE_CONFIG_PATH: dir })
      .quiet()
    entries = (await Bun.file(join(nileDir, 'library.json')).json()) as NileLibraryEntry[]
    const updated = await snapshotNileFiles(nileDir)
    if (updated !== rawUser.trim()) await persistSecret('AMAZON_NILE_USER_JSON', updated)
  } finally {
    await rm(dir, { recursive: true })
  }

  const byTitle = new Map(
    (await readItems(dataDir, 'amazon-games')).map((i) => [normalizeKey(i.title), i]),
  )
  for (const { product, entitlementDateFromEpoch, purchasedDate } of entries) {
    const title = product?.title?.trim()
    if (!title) continue
    const prev = byTitle.get(normalizeKey(title))
    byTitle.set(normalizeKey(title), {
      title,
      platform: 'amazon-games',
      account: prev?.account ?? 'Amazon Games',
      ownership: prev?.ownership ?? 'free_claim',
      externalId: product?.id,
      acquiredAt:
        isoDay(entitlementDateFromEpoch) ?? purchasedDate?.slice(0, 10) ?? prev?.acquiredAt,
    })
  }
  await writeItems(dataDir, 'amazon-games', [...byTitle.values()])
  console.log(`synced amazon-games: ${byTitle.size} games`)
}

export default { needs: ['AMAZON_NILE_USER_JSON'], sync } satisfies Source
