import { join } from 'node:path'

import type { MetadataCacheFile, TimeToBeat } from '../types'

interface IgdbTimeToBeat {
  game_id: number
  count: number
  hastily?: number
  normally?: number
  completely?: number
}

const PAGE_SIZE = 500
const MIN_SUBMISSIONS = 3

/** Player-submitted averages; too few submissions or times out of order are not trusted. */
export function toTimeToBeat(row: IgdbTimeToBeat): TimeToBeat | undefined {
  if (row.count < MIN_SUBMISSIONS) return undefined
  const known = [row.hastily, row.normally, row.completely].filter((v) => v !== undefined)
  if (known.some((v, i) => i > 0 && v < known[i - 1])) return undefined
  const minutes = (seconds?: number) => (seconds ? Math.round(seconds / 60) : undefined)
  const out: TimeToBeat = {
    main: minutes(row.hastily),
    extra: minutes(row.normally),
    complete: minutes(row.completely),
  }
  return Object.values(out).some(Boolean) ? out : undefined
}

export async function syncIgdb(dataDir: string): Promise<void> {
  const clientId = process.env.TWITCH_CLIENT_ID
  const clientSecret = process.env.TWITCH_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error('TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are required')
  }
  const tokenRes = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
    }),
  })
  if (!tokenRes.ok) throw new Error(`Twitch token request failed: HTTP ${tokenRes.status}`)
  const { access_token: token } = (await tokenRes.json()) as { access_token: string }

  async function query<T>(endpoint: string, body: string): Promise<T[]> {
    const headers = { 'Client-ID': String(clientId), Authorization: `Bearer ${token}` }
    const res = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
      method: 'POST',
      headers,
      body,
    })
    if (!res.ok) throw new Error(`IGDB ${endpoint} failed: HTTP ${res.status}`)
    await Bun.sleep(300)
    return (await res.json()) as T[]
  }

  const cachePath = join(dataDir, 'metadata/games-meta.json')
  const cache = (await Bun.file(cachePath).json()) as MetadataCacheFile
  const slugs = [
    ...new Set(Object.values(cache.games).flatMap((m) => (m.links?.igdb ? [m.links.igdb] : []))),
  ]
  const timeBySlug = new Map<string, TimeToBeat>()
  for (let i = 0; i < slugs.length; i += PAGE_SIZE) {
    const list = slugs.slice(i, i + PAGE_SIZE).map((s) => JSON.stringify(s))
    const games = await query<{ id: number; slug: string }>(
      'games',
      `fields slug; where slug = (${list.join(',')}); limit ${PAGE_SIZE};`,
    )
    if (games.length === 0) continue
    const slugById = new Map(games.map((g) => [g.id, g.slug]))
    const times = await query<IgdbTimeToBeat>(
      'game_time_to_beats',
      `fields game_id,count,hastily,normally,completely; where game_id = (${[...slugById.keys()].join(',')}); limit ${PAGE_SIZE};`,
    )
    for (const row of times) {
      const slug = slugById.get(row.game_id)
      const time = toTimeToBeat(row)
      if (slug && time) timeBySlug.set(slug, time)
    }
  }

  for (const meta of Object.values(cache.games)) {
    const time = meta.links?.igdb ? timeBySlug.get(meta.links.igdb) : undefined
    if (time) meta.timeToBeat = time
    else delete meta.timeToBeat
  }
  await Bun.write(cachePath, `${JSON.stringify(cache, null, 2)}\n`)
  console.log(`synced IGDB completion times for ${timeBySlug.size} of ${slugs.length} games`)
}
