import { join } from 'node:path'

import { buildCatalog } from '../lib/catalog'
import { normalizeKey, stripEdition } from '../lib/slug'
import type { Platform, SourceSnapshot } from '../types'

export interface ClaimAuditReport {
  totalClaims: number
  matchedClaims: number
  unmatchedClaims: number
  byDeliverySource: Record<string, number>
  unmatchedByHint: Record<string, number>
  unmatchedSample: Array<{ title: string; hint?: string }>
}

const DELIVERY_PLATFORMS: Platform[] = [
  'amazon-games',
  'gog',
  'epic',
  'steam',
  'xbox',
  'ea',
  'ubisoft',
]

function extractDeliveryHint(note?: string): string | undefined {
  if (!note) return undefined
  const m = /Delivery:\s*([^;,.]+)/i.exec(note)
  return m ? m[1].trim() : undefined
}

export async function auditClaims(dataDir: string, asJson = false): Promise<ClaimAuditReport> {
  const lunaPath = join(dataDir, 'sources/amazon-luna.json')
  const lunaExists = await Bun.file(lunaPath).exists()
  const lunaItems = lunaExists
    ? (((await Bun.file(lunaPath).json()) as SourceSnapshot).items ?? []).filter(
        (i) => i.ownership === 'free_claim',
      )
    : []

  const { catalog } = await buildCatalog(dataDir)
  const gameByNorm = new Map<string, Set<Platform>>()
  for (const g of catalog.games) {
    const delivered = new Set<Platform>(
      g.copies.map((c) => c.platform).filter((p) => DELIVERY_PLATFORMS.includes(p)),
    )
    if (delivered.size === 0) continue
    const keys = [
      normalizeKey(g.title),
      normalizeKey(stripEdition(g.title)),
      ...(g.titleEn ? [normalizeKey(g.titleEn), normalizeKey(stripEdition(g.titleEn))] : []),
      ...g.copies.map((c) => normalizeKey(c.title)),
    ]
    for (const k of keys) {
      if (!k) continue
      const existing = gameByNorm.get(k) ?? new Set<Platform>()
      for (const p of delivered) existing.add(p)
      gameByNorm.set(k, existing)
    }
  }

  const byDeliverySource: Record<string, number> = {}
  const unmatchedByHint: Record<string, number> = {}
  const unmatchedSample: Array<{ title: string; hint?: string }> = []
  let matchedClaims = 0

  for (const claim of lunaItems) {
    const k1 = normalizeKey(claim.title)
    const k2 = normalizeKey(stripEdition(claim.title))
    const hits = gameByNorm.get(k1) ?? gameByNorm.get(k2)
    if (hits && hits.size > 0) {
      matchedClaims += 1
      for (const p of hits) {
        byDeliverySource[p] = (byDeliverySource[p] ?? 0) + 1
      }
    } else {
      const hint = extractDeliveryHint(claim.note) ?? 'unverified'
      unmatchedByHint[hint] = (unmatchedByHint[hint] ?? 0) + 1
      if (unmatchedSample.length < 30) {
        unmatchedSample.push({ title: claim.title, hint })
      }
    }
  }

  const report: ClaimAuditReport = {
    totalClaims: lunaItems.length,
    matchedClaims,
    unmatchedClaims: lunaItems.length - matchedClaims,
    byDeliverySource,
    unmatchedByHint,
    unmatchedSample,
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(
      `Prime/Luna claims audit: ${report.matchedClaims}/${report.totalClaims} reconciled against delivery stores (${report.unmatchedClaims} unmatched)`,
    )
    console.log('Matched by delivery store:', byDeliverySource)
    console.log('Unmatched by delivery hint:', unmatchedByHint)
  }

  return report
}
