import type { Source } from '../lib/config'
import { chunk, mapPool } from '../lib/pool'
import { cleanTitle, normalizeKey } from '../lib/slug'
import { readItems, writeItems } from '../lib/snapshot'
import type { SourceCopy } from '../types'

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
  const pages = await mapPool(chunk(productIds, 20), 8, async (ids) => {
    const res = await fetch(
      `https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${ids.join(',')}&market=US&languages=en-us&MS-CV=DGU1mcuYo0WMMp+F.1`,
    )
    if (!res.ok) throw new Error(`Microsoft Store catalog failed: HTTP ${res.status}`)
    return ((await res.json()) as DisplayCatalogResponse).Products ?? []
  })
  return pages.flat()
}

/** Carries over playtime from xbox.ts, and keeps played titles after they leave Game Pass. */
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

async function sync(dataDir: string): Promise<void> {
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
  const tiersByTitle = new Map<string, Set<string>>()
  for (const product of products) {
    const pid = product.ProductId
    const loc = product.LocalizedProperties?.[0]
    const rawTitle = loc?.ProductTitle
    if (!pid || !rawTitle) continue
    const coverUrl = pickXboxPosterUrl(loc?.Images)
    const title = cleanTitle(rawTitle)
    const norm = normalizeKey(title)
    if (!norm) continue
    const tiers = tiersByTitle.get(norm) ?? new Set()
    for (const tier of tiersById.get(pid) ?? []) tiers.add(tier)
    tiersByTitle.set(norm, tiers)
    const note = `Active on Game Pass (${[...tiers].sort().join(' / ')})`
    const existing = byNorm.get(norm)
    if (existing) {
      existing.note = note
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

  const previous = await readItems(dataDir, 'xbox-gamepass')
  const items = keepPlayed([...byNorm.values()], previous)
  await writeItems(dataDir, 'xbox-gamepass', items)
  console.log(
    `synced xbox-gamepass: ${items.length} active catalog titles (${allIds.length} product IDs)`,
  )
}

export default { needs: [], sync } satisfies Source
