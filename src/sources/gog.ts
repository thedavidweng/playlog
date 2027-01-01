import type { Source } from '../lib/config'
import { mapPool } from '../lib/pool'
import { persistSecret } from '../lib/secrets'
import { readItems, writeItems } from '../lib/snapshot'
import { isoDay } from '../lib/time'
import type { SourceCopy } from '../types'

// The public client of GOG Galaxy.
const CLIENT = {
  client_id: '46899977096215655',
  client_secret: '9d85c43b1482497dbbce61f6e4aa173a433796eeae2ca8c5f6129f2dc4de46d9',
}
const REDIRECT_URI = 'https://embed.gog.com/on_login_success?origin=client'

interface GogTokens {
  access_token: string
  refresh_token: string
  user_id: string
}

interface GogProductsPage {
  totalPages: number
  products: Array<{ id: number; title: string; isGame: boolean }>
}

async function fetchTokens(grant: Record<string, string>): Promise<GogTokens> {
  const res = await fetch(
    `https://auth.gog.com/token?${new URLSearchParams({ ...CLIENT, ...grant })}`,
  )
  if (!res.ok) throw new Error(`GOG login failed: HTTP ${res.status}`)
  return (await res.json()) as GogTokens
}

async function sync(dataDir: string): Promise<void> {
  const refreshToken = process.env.GOG_REFRESH_TOKEN ?? ''
  const tokens = await fetchTokens({ grant_type: 'refresh_token', refresh_token: refreshToken })
  if (tokens.refresh_token !== refreshToken) {
    await persistSecret('GOG_REFRESH_TOKEN', tokens.refresh_token)
  }
  const get = async <T>(url: string): Promise<T> => {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    if (!res.ok) throw new Error(`GOG request failed: HTTP ${res.status}`)
    return (await res.json()) as T
  }
  const getPage = (page: number) =>
    get<GogProductsPage>(
      `https://embed.gog.com/account/getFilteredProducts?mediaType=1&page=${page}`,
    )

  const [user, first] = await Promise.all([
    get<{ username: string }>('https://embed.gog.com/userData.json'),
    getPage(1),
  ])
  const rest = Array.from({ length: first.totalPages - 1 }, (_, i) => i + 2)
  const pages = [first, ...(await mapPool(rest, 4, getPage))]
  const products = new Map(
    pages.flatMap((p) => p.products.filter((g) => g.isGame).map((g) => [String(g.id), g.title])),
  )

  const before = new Map((await readItems(dataDir, 'gog')).map((i) => [i.externalId, i]))
  const items = await mapPool([...products], 16, async ([id, title]): Promise<SourceCopy> => {
    const played = await get<{ time_sum?: number; last_session_date?: number }>(
      `https://gameplay.gog.com/games/${id}/users/${tokens.user_id}/sessions`,
    )
    return {
      ownership: 'owned',
      ...before.get(id),
      title: title.trim(),
      platform: 'gog',
      account: user.username,
      externalId: id,
      ...(played.time_sum
        ? { playtimeMinutes: played.time_sum, lastPlayedAt: isoDay(played.last_session_date) }
        : {}),
    }
  })
  await writeItems(dataDir, 'gog', items)
  console.log(`synced gog: ${items.length} games`)
}

async function auth([code]: string[]): Promise<void> {
  if (!code) {
    const query = new URLSearchParams({
      client_id: CLIENT.client_id,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      layout: 'client2',
    })
    console.log(`1. Sign in to GOG: https://auth.gog.com/auth?${query}`)
    console.log('2. Copy the code from the address you land on, then run:')
    console.log('   bun run cli auth gog <CODE>')
    return
  }
  const tokens = await fetchTokens({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
  })
  await persistSecret('GOG_REFRESH_TOKEN', tokens.refresh_token, true)
}

export default { needs: ['GOG_REFRESH_TOKEN'], sync, auth } satisfies Source
