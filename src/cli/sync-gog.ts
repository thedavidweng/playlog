import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { persistBwsSecret } from '../lib/bws'
import { runPool } from '../lib/pool'
import type { SourceCopy, SourceSnapshot } from '../types'

const GOG_CLIENT_ID = '46899977096215655'
const GOG_CLIENT_SECRET = '9d85c43b1482497dbbce61f6e4aa173a433796eeae2ca8c5f6129f2dc4de46d9'
const GOG_REDIRECT_URI = 'https://embed.gog.com/on_login_success?origin=client'

interface GogTokenResponse {
  access_token: string
  refresh_token: string
  user_id: string
}

interface GogSessionsResponse {
  time_sum?: number
  last_session_date?: number
}

interface GogFilteredProduct {
  id?: number
  title?: string
  isGame?: boolean
}

interface GogFilteredProductsResponse {
  totalPages?: number
  products?: GogFilteredProduct[]
}

export async function syncGog(dataDir: string): Promise<void> {
  const refreshToken = process.env.GOG_REFRESH_TOKEN
  if (!refreshToken) {
    throw new Error('GOG_REFRESH_TOKEN is required')
  }
  const tokenUrl =
    `https://auth.gog.com/token?client_id=${GOG_CLIENT_ID}&client_secret=${GOG_CLIENT_SECRET}` +
    `&grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`
  const tokenRes = await fetch(tokenUrl)
  if (!tokenRes.ok) {
    throw new Error(`GOG OAuth refresh failed: ${tokenRes.status}`)
  }
  const tokens = (await tokenRes.json()) as GogTokenResponse
  if (tokens.refresh_token && tokens.refresh_token !== refreshToken) {
    await persistBwsSecret('GOG_REFRESH_TOKEN', tokens.refresh_token)
  }

  const headers = { Authorization: `Bearer ${tokens.access_token}` }
  let account = process.env.GOG_ACCOUNT_LABEL?.trim() || ''
  if (!account) {
    const userRes = await fetch('https://embed.gog.com/userData.json', { headers })
    if (userRes.ok) {
      const userData = (await userRes.json()) as { username?: string }
      account = userData.username?.trim() || ''
    }
  }
  if (!account) account = 'GOG'
  const products: GogFilteredProduct[] = []
  let page = 1
  let totalPages = 1
  while (page <= totalPages) {
    const res = await fetch(
      `https://embed.gog.com/account/getFilteredProducts?mediaType=1&page=${page}`,
      { headers },
    )
    if (!res.ok) {
      throw new Error(`GOG library page ${page} fetch failed: ${res.status}`)
    }
    const data = (await res.json()) as GogFilteredProductsResponse
    totalPages = Math.max(1, data.totalPages ?? 1)
    for (const product of data.products ?? []) {
      if (product.isGame !== false) products.push(product)
    }
    page += 1
  }

  const outPath = join(dataDir, 'sources/gog.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const byId = new Map<string, SourceCopy>()
  const withoutId: SourceCopy[] = []
  for (const item of existing) {
    if (item.externalId) byId.set(item.externalId, item)
    else withoutId.push(item)
  }

  let newlyAdded = 0
  const synced: SourceCopy[] = []
  const seenIds = new Set<string>()
  const seenTitles = new Set<string>()

  for (const product of products) {
    const id = product.id !== undefined ? String(product.id) : ''
    const title = product.title?.trim() ?? ''
    if (!id || !title || seenIds.has(id)) continue
    seenIds.add(id)
    const prev = byId.get(id)
    if (prev) {
      synced.push({ ...prev, title, account })
      seenTitles.add(title.toLowerCase())
      continue
    }
    const matchedLegacy = withoutId.find((i) => i.title.toLowerCase() === title.toLowerCase())
    const copy: SourceCopy = {
      title,
      platform: 'gog',
      account,
      ownership: matchedLegacy?.ownership ?? 'owned',
      externalId: id,
    }
    if (matchedLegacy?.playtimeMinutes) copy.playtimeMinutes = matchedLegacy.playtimeMinutes
    if (matchedLegacy?.acquiredAt) copy.acquiredAt = matchedLegacy.acquiredAt
    if (matchedLegacy?.price) copy.price = matchedLegacy.price
    synced.push(copy)
    seenTitles.add(title.toLowerCase())
    newlyAdded += 1
  }

  await runPool(synced, 8, async (copy) => {
    const res = await fetch(
      `https://gameplay.gog.com/games/${copy.externalId}/users/${tokens.user_id}/sessions`,
      { headers },
    )
    if (!res.ok) throw new Error(`GOG playtime fetch failed: ${res.status}`)
    const played = (await res.json()) as GogSessionsResponse
    if (!played.time_sum) return
    copy.playtimeMinutes = played.time_sum
    if (played.last_session_date) {
      copy.lastPlayedAt = new Date(played.last_session_date * 1000).toISOString().slice(0, 10)
    }
  })

  const keptLegacy = withoutId.filter((i) => !seenTitles.has(i.title.toLowerCase()))
  const merged = [...synced, ...keptLegacy].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'gog',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items: merged,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced gog: ${synced.length} games across ${totalPages} page(s) (${newlyAdded} new, ${synced.filter((i) => i.playtimeMinutes).length} with playtime, total ${merged.length})`,
  )
}

export async function authGog(code?: string): Promise<void> {
  if (!code) {
    const loginUrl =
      `https://auth.gog.com/auth?client_id=${GOG_CLIENT_ID}` +
      `&redirect_uri=${encodeURIComponent(GOG_REDIRECT_URI)}` +
      `&response_type=code&layout=client2`
    console.log('1. Open this URL in your browser and sign in to GOG:')
    console.log(loginUrl)
    console.log('\n2. Copy the ?code=... parameter from the redirected URL and run:')
    console.log('   bun run cli auth gog <CODE>')
    return
  }
  const url =
    `https://auth.gog.com/token?client_id=${GOG_CLIENT_ID}&client_secret=${GOG_CLIENT_SECRET}` +
    `&grant_type=authorization_code&code=${encodeURIComponent(code)}` +
    `&redirect_uri=${encodeURIComponent(GOG_REDIRECT_URI)}`
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`GOG code exchange failed: ${res.status}`)
  }
  const tokens = (await res.json()) as GogTokenResponse
  const persisted = await persistBwsSecret('GOG_REFRESH_TOKEN', tokens.refresh_token)
  if (persisted) {
    console.log('Saved GOG_REFRESH_TOKEN via configured secret store(s).')
  } else {
    console.log('Save this value as GOG_REFRESH_TOKEN (BWS + GitHub Secrets):')
    console.log(tokens.refresh_token)
  }
}
