import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { scrubNote } from '../lib/pii'
import type { Ownership, Platform, PlayStatus, SourceCopy, SourceSnapshot } from '../types'

interface NotionRichText {
  plain_text?: string
}

interface NotionPage {
  properties: Record<
    string,
    {
      title?: NotionRichText[]
      rich_text?: NotionRichText[]
      select?: { name?: string } | null
      date?: { start?: string } | null
    }
  >
}

const PLATFORM_MAP: Record<string, Platform> = {
  Steam: 'steam',
  GOG: 'gog',
  'EA Play': 'ea',
  'Ubisoft Connect': 'ubisoft',
  Xbox: 'xbox',
  'Nintendo Switch': 'nintendo-switch',
  'Epic Games Store': 'epic',
  'Amazon Luna': 'amazon-luna',
  PlayStation: 'playstation',
  其他: 'other',
}

const OWNERSHIP_MAP: Record<string, Ownership> = {
  数字版: 'owned',
  实体完整卡带: 'physical',
  'Game-Key Card': 'game_key_card',
  订阅包含: 'subscription',
  免费领取: 'free_claim',
  借阅: 'family_shared',
}

const STATUS_MAP: Record<string, PlayStatus> = {
  在玩: 'playing',
  已通关: 'completed',
  未开始: 'backlog',
  想买: 'wishlist',
}

const ACCOUNT_MAP: Record<string, string> = {
  'Steam-CN': 'Steam-CN',
  'Steam-US': 'Steam-US',
  'Steam-AR': 'Steam-AR',
  'Steam-TR': 'Steam-TR',
  TheMarcusPierce: 'TheMarcusPierce',
  'thedavidweng+jp@gmail.com (JP)': 'Switch-JP',
  'thedavidweng+hk@gmail.com (HK)': 'Switch-HK',
  'thedavidweng+us@gmail.com (US)': 'Switch-US',
  'thedavidweng+br@gmail.com (BR)': 'Switch-BR',
  'thedavidweng+ar@gmail.com (AR)': 'Switch-AR',
  'David (t*****g@gmail.com)': 'Luna-Main',
  'marcuspierce@pm.me': 'MarcusPierce',
  'thedavidweng@gmail.com': 'David-Main',
}

function readText(items?: NotionRichText[]): string {
  return (items ?? [])
    .map((item) => item.plain_text ?? '')
    .join('')
    .trim()
}

function normalizeAccount(raw: string, platform: Platform): string {
  if (ACCOUNT_MAP[raw]) return ACCOUNT_MAP[raw]
  if (raw.includes('@')) {
    const region = /\(([A-Z]{2})\)/.exec(raw)?.[1]
    if (region) return `${platform}-${region}`
    return `${platform}-main`
  }
  return raw || `${platform}-main`
}

function extractPrice(note: string, ownership: Ownership): string | undefined {
  if (ownership === 'free_claim' || ownership === 'family_shared' || ownership === 'subscription') {
    return undefined
  }
  const match = /(US\$|CN¥|HK\$|NT\$|CA\$|R\$|€|£|¥|￥|\$)\s*(\d+(?:\.\d{1,2})?)/.exec(note)
  if (!match) return undefined
  if (match[2] === '0' || match[2] === '0.00') return undefined
  return `${match[1]}${match[2]}`
}

function extractPlaytimeMinutes(note: string): number | undefined {
  const match = /已玩\s*(\d+(?:\.\d+)?)\s*小时/.exec(note)
  if (!match) return undefined
  const hours = Number(match[1])
  if (Number.isNaN(hours) || hours <= 0) return undefined
  return Math.round(hours * 60)
}

function extractExternalId(note: string, platform: Platform): string | undefined {
  if (platform === 'steam') {
    return /appid\s+(\d+)/i.exec(note)?.[1]
  }
  if (platform === 'epic') {
    return /app_name\s+([A-Za-z0-9_-]+)/.exec(note)?.[1]
  }
  return undefined
}

function extractShortNote(note: string, platform: Platform): string | undefined {
  if (platform === 'ea' || platform === 'ubisoft') {
    const cleaned = scrubNote(note)
      .replace(/网页无完整库列表.*$/i, '')
      .replace(/網頁無完整擁有庫列表.*$/i, '')
      .replace(/Ubisoft\+ 已取消無生效訂閱。?/g, '')
      .replace(/202\d-\d{2}-\d{2}\s*拉取[，。]?/g, '')
      .trim()
    return cleaned || undefined
  }
  return undefined
}

export async function migrateNotionExport(inputPath: string, dataDir: string): Promise<void> {
  const rows = (await Bun.file(inputPath).json()) as NotionPage[]
  const byPlatform = new Map<Platform, SourceCopy[]>()

  for (const row of rows) {
    const props = row.properties
    const title = readText(props['游戏名称']?.title)
    if (!title) continue

    const rawPlatform = props['平台']?.select?.name ?? '其他'
    const platform: Platform = PLATFORM_MAP[rawPlatform] ?? 'other'
    const rawAccount = readText(props['账号']?.rich_text)
    const account = normalizeAccount(rawAccount, platform)
    const rawOwnership = props['版本/载体']?.select?.name ?? '数字版'
    const ownership: Ownership = OWNERSHIP_MAP[rawOwnership] ?? 'owned'
    const rawStatus = props['状态']?.select?.name ?? ''
    const statusHint = STATUS_MAP[rawStatus]
    const acquiredAt = props['入库日期']?.date?.start ?? undefined
    const rawNote = readText(props['备注']?.rich_text)

    const copy: SourceCopy = {
      title,
      platform,
      account,
      ownership,
    }
    const externalId = extractExternalId(rawNote, platform)
    if (externalId) copy.externalId = externalId
    const playtimeMinutes = extractPlaytimeMinutes(rawNote)
    if (playtimeMinutes !== undefined) copy.playtimeMinutes = playtimeMinutes
    if (acquiredAt) copy.acquiredAt = acquiredAt
    const price = extractPrice(rawNote, ownership)
    if (price) copy.price = price
    if (statusHint === 'playing' || statusHint === 'completed') copy.statusHint = statusHint
    const note = extractShortNote(rawNote, platform)
    if (note) copy.note = note

    const list = byPlatform.get(platform) ?? []
    list.push(copy)
    byPlatform.set(platform, list)
  }

  const sourcesDir = join(dataDir, 'sources')
  await mkdir(sourcesDir, { recursive: true })
  const syncedAt = new Date().toISOString()

  for (const [platform, items] of [...byPlatform.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    items.sort((a, b) =>
      `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
        `${b.account}:${b.title}:${b.externalId ?? ''}`,
      ),
    )
    const snapshot: SourceSnapshot = {
      source: platform,
      syncedAt,
      syncMode: 'notion-migration',
      items,
    }
    await Bun.write(join(sourcesDir, `${platform}.json`), `${JSON.stringify(snapshot, null, 2)}\n`)
    console.log(`migrated ${platform}: ${items.length} items`)
  }
}
