import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { cleanTitle, normalizeKey } from '../lib/slug'
import { readSnapshot } from '../lib/snapshot'
import type { SourceCopy, SourceSnapshot } from '../types'

const GAME_PASS_SIGLS: Array<{ label: string; id: string }> = [
  { label: 'Console', id: 'f6f1f99f-9b49-4ccd-b3bf-4d9767a77f5e' },
  { label: 'PC', id: 'fdd9e2a7-0fee-49f6-ad69-4354098401ff' },
  { label: 'EA Play', id: '1d33fbb9-b895-4732-a8ca-a55c8b99fa2c' },
]

interface SiglEntry {
  id?: string
}

interface DisplayCatalogImage {
  ImagePurpose?: string
  Uri?: string
  Width?: number
  Height?: number
}

interface DisplayCatalogProduct {
  ProductId?: string
  LocalizedProperties?: Array<{
    ProductTitle?: string
    Images?: DisplayCatalogImage[]
  }>
}

function pickXboxPosterUrl(images?: DisplayCatalogImage[]): string | undefined {
  if (!images || images.length === 0) return undefined
  const purposes = ['Poster', 'BrandedKeyArt', 'BoxArt']
  for (const purpose of purposes) {
    const match = images.find((img) => img.ImagePurpose === purpose && img.Uri)
    if (match?.Uri) {
      return match.Uri.startsWith('//') ? `https:${match.Uri}` : match.Uri
    }
  }
  return undefined
}

interface DisplayCatalogResponse {
  Products?: DisplayCatalogProduct[]
}

export function xboxGamePassStoreUrl(productId: string): string {
  return `https://www.xbox.com/en-US/games/store/_/${productId}`
}

async function fetchSiglIds(siglId: string): Promise<string[]> {
  const url = `https://catalog.gamepass.com/sigls/v2?id=${siglId}&language=en-us&market=US`
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`Game Pass SIGL ${siglId} failed: HTTP ${res.status}`)
  }
  const data = (await res.json()) as SiglEntry[]
  return data
    .map((entry) => entry.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
}

async function fetchDisplayCatalogProducts(productIds: string[]): Promise<DisplayCatalogProduct[]> {
  const out: DisplayCatalogProduct[] = []
  for (let i = 0; i < productIds.length; i += 20) {
    const chunk = productIds.slice(i, i + 20)
    const url =
      `https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${encodeURIComponent(chunk.join(','))}` +
      `&market=US&languages=en-us&MS-CV=DGU1mcuYo0WMMp+F.1`
    const res = await fetch(url)
    if (!res.ok) continue
    const data = (await res.json()) as DisplayCatalogResponse
    for (const p of data.Products ?? []) {
      out.push(p)
    }
  }
  return out
}

/** Carries over playtime from sync-xbox.ts, and keeps played titles after they leave Game Pass. */
export function keepPlayed(active: SourceCopy[], previous: SourceCopy[]): SourceCopy[] {
  const timed = new Map(
    previous.filter((i) => i.playtimeMinutes !== undefined).map((i) => [normalizeKey(i.title), i]),
  )
  const items = active.map((item) => {
    const before = timed.get(normalizeKey(item.title))
    if (!before) return item
    timed.delete(normalizeKey(item.title))
    const { playtimeMinutes, lastPlayedAt } = before
    return { ...item, playtimeMinutes, ...(lastPlayedAt ? { lastPlayedAt } : {}) }
  })
  const departed = [...timed.values()].filter((i) => i.playtimeMinutes)
  return [...items, ...departed.map((i) => ({ ...i, note: 'No longer on Game Pass' }))]
}

export async function syncGamePass(dataDir: string): Promise<void> {
  const tiersById = new Map<string, Set<string>>()
  const siglResults = await Promise.all(
    GAME_PASS_SIGLS.map(async (s) => ({ label: s.label, ids: await fetchSiglIds(s.id) })),
  )
  for (const { label, ids } of siglResults) {
    for (const id of ids) {
      const set = tiersById.get(id) ?? new Set<string>()
      set.add(label)
      tiersById.set(id, set)
    }
  }

  const allIds = Array.from(tiersById.keys())
  const products = await fetchDisplayCatalogProducts(allIds)

  const byNorm = new Map<string, SourceCopy>()
  for (const product of products) {
    const pid = product.ProductId
    const loc = product.LocalizedProperties?.[0]
    const rawTitle = loc?.ProductTitle
    if (!pid || !rawTitle) continue
    const coverUrl = pickXboxPosterUrl(loc?.Images)
    const title = cleanTitle(rawTitle)
    const norm = normalizeKey(title)
    if (!norm) continue
    const tiers = Array.from(tiersById.get(pid) ?? []).sort()
    const note =
      tiers.length > 0 ? `Active on Game Pass (${tiers.join(' / ')})` : 'Active on Game Pass'

    const existing = byNorm.get(norm)
    if (existing) {
      if (existing.note && !existing.note.includes(tiers.join(' / '))) {
        const mergedTiers = new Set<string>()
        for (const t of tiers) mergedTiers.add(t)
        const m = /\(([^)]+)\)/.exec(existing.note)
        if (m) {
          for (const part of m[1].split(' / ')) mergedTiers.add(part)
        }
        existing.note = `Active on Game Pass (${Array.from(mergedTiers).sort().join(' / ')})`
      }
      continue
    }

    const copy: SourceCopy = {
      title,
      platform: 'xbox',
      account: 'Xbox Game Pass',
      ownership: 'subscription',
      externalId: pid,
      storeUrl: xboxGamePassStoreUrl(pid),
      note,
    }
    if (coverUrl) copy.coverUrl = coverUrl
    byNorm.set(norm, copy)
  }

  const outPath = join(dataDir, 'sources/xbox-gamepass.json')
  const previous = (await readSnapshot(outPath))?.items ?? []
  const items = keepPlayed([...byNorm.values()], previous).sort((a, b) =>
    a.title.localeCompare(b.title),
  )
  const snapshot: SourceSnapshot = {
    source: 'xbox-gamepass',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }

  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced xbox-gamepass: ${items.length} active catalog titles (${allIds.length} product IDs)`,
  )
}
