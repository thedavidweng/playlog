import type { Source } from '../lib/config'
import { readItems, writeItems } from '../lib/snapshot'
import { isoDay, laterDay } from '../lib/time'

interface SteamGameApi {
  appid: number
  name?: string
  playtime_forever?: number
  rtime_last_played?: number
}

interface SteamGamesResponse {
  response?: { games?: SteamGameApi[] }
}

interface PublicRecentItem {
  appId: string
  title: string
  playtimeMinutes?: number
  lastPlayedAt?: string
}

const MONTHS: Record<string, string> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
}

function parseSteamProfileDate(raw: string, now = new Date()): string | undefined {
  const m = /(\d{1,2})\s+([A-Z][a-z]{2})(?:,\s*(\d{4}))?/.exec(raw)
  if (!m) return undefined
  const month = MONTHS[m[2]]
  if (!month) return undefined
  const day = m[1].padStart(2, '0')
  let year = m[3] ? Number(m[3]) : now.getUTCFullYear()
  if (!m[3]) {
    const candidate = `${year}-${month}-${day}`
    const today = now.toISOString().slice(0, 10)
    if (candidate > today) year -= 1
  }
  return `${year}-${month}-${day}`
}

export function parseSteamPublicRecentHtml(html: string, now = new Date()): PublicRecentItem[] {
  const items: PublicRecentItem[] = []
  const blocks = html.split('<div class="recent_game">').slice(1)
  for (const block of blocks) {
    const appId = /\/app\/(\d+)/.exec(block)?.[1]
    const rawTitle = /class="game_name"><a[^>]+>([^<]+)/.exec(block)?.[1]?.trim()
    if (!appId || !rawTitle) continue
    const title = rawTitle
      .replaceAll('&amp;', '&')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
    const detailsMatch = /class="game_info_details">\s*([\s\S]*?)\s*<\/div>/.exec(block)?.[1] ?? ''
    const details = detailsMatch
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const hrs = /([\d,.]+)\s*hrs on record/i.exec(details)?.[1]
    const playtimeMinutes = hrs ? Math.round(Number(hrs.replaceAll(',', '')) * 60) : undefined
    const dateRaw = /last played on\s+([A-Za-z0-9, ]+)/i.exec(details)?.[1]
    const lastPlayedAt = dateRaw ? parseSteamProfileDate(dateRaw, now) : undefined
    items.push({ appId, title, playtimeMinutes, lastPlayedAt })
  }
  return items
}

async function fetchPublicRecent(steamId: string): Promise<PublicRecentItem[]> {
  const res = await fetch(`https://steamcommunity.com/profiles/${encodeURIComponent(steamId)}/`)
  if (!res.ok) return []
  return parseSteamPublicRecentHtml(await res.text())
}

async function fetchGames(method: string, steamId: string, extra = ''): Promise<SteamGameApi[]> {
  const res = await fetch(
    `https://api.steampowered.com/IPlayerService/${method}/v1/?key=${process.env.STEAM_API_KEY}&steamid=${steamId}&format=json${extra}`,
  )
  if (!res.ok) throw new Error(`Steam ${method} failed: HTTP ${res.status}`)
  return ((await res.json()) as SteamGamesResponse).response?.games ?? []
}

async function sync(dataDir: string): Promise<void> {
  const accounts = JSON.parse(process.env.STEAM_ACCOUNT_MAP_JSON ?? '') as Record<string, string>
  const byKey = new Map(
    (await readItems(dataDir, 'steam')).map((i) => [`${i.account}:${i.externalId ?? i.title}`, i]),
  )

  for (const [account, steamId] of Object.entries(accounts)) {
    const [owned, recent, profile] = await Promise.all([
      fetchGames('GetOwnedGames', steamId, '&include_appinfo=1&include_played_free_games=1'),
      fetchGames('GetRecentlyPlayedGames', steamId),
      fetchPublicRecent(steamId),
    ])
    for (const game of owned) {
      const externalId = String(game.appid)
      const before = byKey.get(`${account}:${externalId}`)
      const prev = before?.ownership === 'family_shared' ? undefined : before
      byKey.set(`${account}:${externalId}`, {
        title: game.name ?? prev?.title ?? `Steam App ${externalId}`,
        platform: 'steam',
        account,
        ownership: prev?.ownership ?? 'owned',
        externalId,
        playtimeMinutes: game.playtime_forever || undefined,
        lastPlayedAt: isoDay(game.rtime_last_played) ?? prev?.lastPlayedAt,
        acquiredAt: prev?.acquiredAt,
        price: prev?.price,
        note: prev?.note,
      })
    }
    const played: PublicRecentItem[] = [
      ...recent.map((g) => ({
        appId: String(g.appid),
        title: g.name ?? `Steam App ${g.appid}`,
        playtimeMinutes: g.playtime_forever,
      })),
      ...profile,
    ]
    for (const { appId, title, playtimeMinutes, lastPlayedAt } of played) {
      const copy = byKey.get(`${account}:${appId}`) ?? {
        title,
        platform: 'steam',
        account,
        ownership: 'free_claim',
        externalId: appId,
      }
      copy.playtimeMinutes = Math.max(copy.playtimeMinutes ?? 0, playtimeMinutes ?? 0) || undefined
      copy.lastPlayedAt = laterDay(copy.lastPlayedAt, lastPlayedAt)
      byKey.set(`${account}:${appId}`, copy)
    }
  }

  await writeItems(dataDir, 'steam', [...byKey.values()])
  console.log(`synced steam: ${byKey.size} copies`)
}

export default { needs: ['STEAM_API_KEY', 'STEAM_ACCOUNT_MAP_JSON'], sync } satisfies Source
