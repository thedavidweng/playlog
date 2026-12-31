import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { OWNERSHIPS, PLATFORMS, PLAY_STATUSES } from '../types'
import { scanTextForPii } from './pii'

export interface ValidationResult {
  errors: string[]
  filesChecked: number
}

const PLATFORM_SET = new Set<string>(PLATFORMS)
const SOURCE_SET = new Set<string>([
  ...PLATFORMS,
  'local-archive',
  'xbox-gamepass',
  'retroachievements',
])
const OWNERSHIP_SET = new Set<string>(OWNERSHIPS)
const STATUS_SET = new Set<string>(PLAY_STATUSES)

function assertRecord(
  value: unknown,
  label: string,
  errors: string[],
): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${label}: expected object`)
    return null
  }
  return value as Record<string, unknown>
}

function validateSourceFile(file: string, data: unknown, errors: string[]): void {
  const obj = assertRecord(data, file, errors)
  if (!obj) return
  if (typeof obj.source !== 'string' || !SOURCE_SET.has(obj.source)) {
    errors.push(`${file}: invalid source '${String(obj.source)}'`)
  }
  if (typeof obj.syncedAt !== 'string' || Number.isNaN(Date.parse(obj.syncedAt))) {
    errors.push(`${file}: invalid syncedAt`)
  }
  if (!Array.isArray(obj.items)) {
    errors.push(`${file}: items must be an array`)
    return
  }
  for (let i = 0; i < obj.items.length; i += 1) {
    const item = assertRecord(obj.items[i], `${file}#items[${i}]`, errors)
    if (!item) continue
    if (typeof item.title !== 'string' || item.title.trim().length === 0) {
      errors.push(`${file}#items[${i}]: missing title`)
    }
    if (typeof item.platform !== 'string' || !PLATFORM_SET.has(item.platform)) {
      errors.push(`${file}#items[${i}]: invalid platform`)
    }
    if (typeof item.account !== 'string' || item.account.trim().length === 0) {
      errors.push(`${file}#items[${i}]: missing account`)
    }
    if (typeof item.ownership !== 'string' || !OWNERSHIP_SET.has(item.ownership)) {
      errors.push(`${file}#items[${i}]: invalid ownership`)
    }
    if (
      item.statusHint !== undefined &&
      (typeof item.statusHint !== 'string' || !STATUS_SET.has(item.statusHint))
    ) {
      errors.push(`${file}#items[${i}]: invalid statusHint`)
    }
    if (
      item.playtimeMinutes !== undefined &&
      (typeof item.playtimeMinutes !== 'number' || item.playtimeMinutes < 0)
    ) {
      errors.push(`${file}#items[${i}]: invalid playtimeMinutes`)
    }
  }
}

function validateYouTubeFile(file: string, data: unknown, errors: string[]): void {
  const obj = assertRecord(data, file, errors)
  if (!obj) return
  if (typeof obj.channelId !== 'string' || obj.channelId.length === 0) {
    errors.push(`${file}: missing channelId`)
  }
  if (!Array.isArray(obj.videos) || !Array.isArray(obj.playlists)) {
    errors.push(`${file}: videos and playlists must be arrays`)
  }
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const out: string[] = []
  let entries: Array<{ name: string; isDirectory: () => boolean }>
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...(await listFilesRecursive(full)))
    } else if (
      entry.name.endsWith('.json') ||
      entry.name.endsWith('.yaml') ||
      entry.name.endsWith('.yml')
    ) {
      out.push(full)
    }
  }
  return out.sort()
}

export async function validateDataDir(dataDir: string): Promise<ValidationResult> {
  const errors: string[] = []
  const files = await listFilesRecursive(dataDir)
  for (const file of files) {
    const rel = file.startsWith(dataDir) ? file.slice(dataDir.length + 1) : file
    const text = await Bun.file(file).text()
    for (const v of scanTextForPii(rel, text)) {
      errors.push(`${v.file}: PII violation (${v.rule}): ${v.snippet}`)
    }
    let parsed: unknown
    try {
      parsed = file.endsWith('.json') ? JSON.parse(text) : Bun.YAML.parse(text)
    } catch (err) {
      errors.push(`${rel}: parse error: ${String(err)}`)
      continue
    }
    if (rel.startsWith('sources/youtube-')) {
      validateYouTubeFile(rel, parsed, errors)
    } else if (rel.startsWith('sources/') && rel.endsWith('.json')) {
      validateSourceFile(rel, parsed, errors)
    } else if (rel === 'curated/games.yaml') {
      const obj = assertRecord(parsed, rel, errors)
      if (obj && !assertRecord(obj.games, `${rel}#games`, errors)) continue
      const games = (obj?.games ?? {}) as Record<string, unknown>
      for (const [slug, val] of Object.entries(games)) {
        const entry = assertRecord(val, `${rel}#${slug}`, errors)
        if (!entry) continue
        if (
          entry.status !== undefined &&
          (typeof entry.status !== 'string' || !STATUS_SET.has(entry.status))
        ) {
          errors.push(`${rel}#${slug}: invalid status`)
        }
        if (
          entry.rating !== undefined &&
          (typeof entry.rating !== 'number' || entry.rating < 0.5 || entry.rating > 5)
        ) {
          errors.push(`${rel}#${slug}: rating must be 0.5..5`)
        }
        if (Array.isArray(entry.copyOverrides)) {
          for (const ov of entry.copyOverrides) {
            const ovRec = assertRecord(ov, `${rel}#${slug}.copyOverrides`, errors)
            if (!ovRec) continue
            if (typeof ovRec.platform !== 'string' || !PLATFORM_SET.has(ovRec.platform)) {
              errors.push(`${rel}#${slug}.copyOverrides: invalid platform`)
            }
            if (
              ovRec.ownership !== undefined &&
              (typeof ovRec.ownership !== 'string' || !OWNERSHIP_SET.has(ovRec.ownership))
            ) {
              errors.push(`${rel}#${slug}.copyOverrides: invalid ownership`)
            }
          }
        }
      }
    }
  }
  return { errors, filesChecked: files.length }
}
