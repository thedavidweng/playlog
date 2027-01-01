import type { Source } from '../lib/config'
import { cleanTitle, normalizeKey } from '../lib/slug'
import { readItems, writeItems } from '../lib/snapshot'
import type { SourceCopy } from '../types'

const OCULUS_GRAPHQL_URL = 'https://graph.oculus.com/graphql?locale=en_US'
const DOC_ID_QUEST = '29383114651302983'
const DOC_ID_RIFT = '9431935310238631'

interface OculusEntitlementItem {
  id?: string
  display_name?: string
  platform?: string
  is_released?: boolean | string
  cover_portrait_image?: { uri?: string }
  cover_landscape_image?: { uri?: string }
}

interface OculusEntitlementsBlock {
  edges?: Array<{
    node?: {
      item?: OculusEntitlementItem
    }
  }>
}

interface OculusGraphqlResponse {
  data?: {
    viewer?: {
      user?: {
        active_android_entitlements?: OculusEntitlementsBlock
        active_pc_entitlements?: OculusEntitlementsBlock
      }
    }
  }
  errors?: Array<{ message?: string }>
}

async function fetchEntitlements(
  accessToken: string,
  docId: string,
  field: 'active_android_entitlements' | 'active_pc_entitlements',
): Promise<OculusEntitlementItem[]> {
  const res = await fetch(OCULUS_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      access_token: accessToken,
      doc_id: docId,
    }),
  })
  if (!res.ok) {
    throw new Error(`Meta GraphQL (${docId}) failed: HTTP ${res.status}`)
  }
  const json = (await res.json()) as OculusGraphqlResponse
  if (!json.data?.viewer?.user) {
    throw new Error(
      `Meta GraphQL (${docId}) unauthenticated: ${json.errors?.[0]?.message ?? 'expired META_OCULUS_TOKEN'}`,
    )
  }
  const block = json.data.viewer.user[field]
  return (block?.edges ?? [])
    .map((e) => e.node?.item)
    .filter((item): item is OculusEntitlementItem => Boolean(item?.display_name))
}

async function sync(dataDir: string): Promise<void> {
  const accessToken = process.env.META_OCULUS_TOKEN ?? ''

  const [questItems, riftItems] = await Promise.all([
    fetchEntitlements(accessToken, DOC_ID_QUEST, 'active_android_entitlements'),
    fetchEntitlements(accessToken, DOC_ID_RIFT, 'active_pc_entitlements').catch(() => []),
  ])

  const existing = await readItems(dataDir, 'meta-quest')
  const prevByNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    prevByNorm.set(normalizeKey(item.title), item)
  }

  const byNorm = new Map<string, SourceCopy>()
  const ingest = (list: OculusEntitlementItem[], accountLabel: string) => {
    for (const item of list) {
      const rawTitle = item.display_name?.trim()
      if (!rawTitle) continue
      const title = cleanTitle(rawTitle)
      const norm = normalizeKey(title)
      if (!norm || byNorm.has(norm)) continue
      const prev = prevByNorm.get(norm)
      const copy: SourceCopy = {
        title,
        platform: 'meta-quest',
        account: accountLabel,
        ownership: prev?.ownership ?? 'owned',
      }
      if (item.id) {
        copy.externalId = item.id
        copy.storeUrl = `https://www.meta.com/experiences/${item.id}/`
      }
      const cover = item.cover_portrait_image?.uri
      if (cover?.startsWith('https://')) copy.coverUrl = cover
      if (prev?.acquiredAt) copy.acquiredAt = prev.acquiredAt
      if (prev?.price) copy.price = prev.price
      byNorm.set(norm, copy)
    }
  }

  ingest(questItems, 'Meta Quest')
  ingest(riftItems, 'Meta Rift')

  const items = [...byNorm.values()]
  await writeItems(dataDir, 'meta-quest', items)
  console.log(
    `synced meta-quest: ${items.length} apps (${questItems.length} Quest, ${riftItems.length} Rift)`,
  )
}

export default { needs: ['META_OCULUS_TOKEN'], sync } satisfies Source
