import type { Source } from '../lib/config'
import { cleanTitle, normalizeKey } from '../lib/slug'
import { readItems, writeItems } from '../lib/snapshot'
import { isoDay, laterDay } from '../lib/time'
import type { AliasesFile, SourceCopy } from '../types'

interface ExophaseGame {
  master_id: number
  earned_awards?: number
  total_awards?: number
  percent?: number
  lastplayed_utc?: number
  resource_standard?: string
  playtimeUnits?: { hours?: number; minutes?: number }
  meta: { title: string }
}

const NON_GAME_APPLE = new Set(['apple news'])
const NON_GAME_SWITCH_RE = /\b(demo|beta|trial)\b|체험판|体験版/i

const FETCH_EXOPHASE_PY = `
import json, sys
from curl_cffi import requests

player_id, env = sys.argv[1], sys.argv[2]
headers = {"Referer": "https://www.exophase.com/", "Accept": "application/json"}
out = []
for page in range(1, 50):
    url = f"https://api.exophase.com/public/player/{player_id}/games?page={page}&environment={env}&sort=1&showHidden=0"
    r = requests.get(url, impersonate="chrome", headers=headers, timeout=30)
    if r.status_code != 200:
        sys.stderr.write(f"exophase HTTP {r.status_code} for {env} page {page}\\n")
        sys.exit(1)
    data = r.json()
    games = data.get("games") or []
    if not games:
        break
    out.extend(games)
    if len(games) < 50:
        break
print(json.dumps(out))
`

async function fetchGames(environment: string): Promise<ExophaseGame[]> {
  const playerId = process.env.EXOPHASE_PLAYER_ID ?? ''
  return (await Bun.$`mise x uv@latest -- uvx --with curl_cffi python3 -c ${FETCH_EXOPHASE_PY} ${playerId} ${environment}`
    .quiet()
    .json()) as ExophaseGame[]
}

const coverOf = (g: ExophaseGame) =>
  g.resource_standard?.startsWith('https://') ? g.resource_standard : undefined

function toAppleCopy(g: ExophaseGame): SourceCopy {
  const title = g.meta.title.trim()
  const percent = Math.round(g.percent ?? 0)
  return {
    title,
    platform: 'ios',
    account: 'GameCenter',
    ownership: title.endsWith('+') || /\bArcade Edition$/i.test(title) ? 'subscription' : 'owned',
    externalId: String(g.master_id),
    coverUrl: coverOf(g),
    lastPlayedAt: isoDay(g.lastplayed_utc),
    ...(g.total_awards
      ? {
          note: `${g.earned_awards ?? 0}/${g.total_awards} achievements (${percent}%)`,
          statusHint: percent >= 100 ? 'completed' : undefined,
        }
      : {}),
  }
}

async function addSwitchPlaytime(dataDir: string, games: ExophaseGame[]): Promise<void> {
  const aliases = Bun.file(`${dataDir}/curated/aliases.yaml`)
  const { titleMerges } = (
    (await aliases.exists()) ? Bun.YAML.parse(await aliases.text()) : {}
  ) as Partial<AliasesFile>
  const merges = new Map(
    Object.entries(titleMerges ?? {}).map(([variant, title]) => [normalizeKey(variant), title]),
  )
  const keyOf = (title: string) => normalizeKey(merges.get(normalizeKey(title)) ?? title)

  // Exophase lists the Switch and Switch 2 editions of one game apart.
  const played = new Map<string, SourceCopy>()
  for (const g of games) {
    const title = cleanTitle(g.meta.title)
    const minutes = (g.playtimeUnits?.hours ?? 0) * 60 + (g.playtimeUnits?.minutes ?? 0)
    if (minutes === 0 || NON_GAME_SWITCH_RE.test(title)) continue
    const same = played.get(keyOf(title))
    played.set(keyOf(title), {
      title,
      platform: 'nintendo-switch',
      account: 'Switch-Exophase',
      ownership: 'owned',
      externalId: `exophase:${g.master_id}`,
      coverUrl: coverOf(g),
      ...same,
      playtimeMinutes: minutes + (same?.playtimeMinutes ?? 0),
      lastPlayedAt: laterDay(same?.lastPlayedAt, isoDay(g.lastplayed_utc)),
    })
  }

  const items = await readItems(dataDir, 'nintendo-switch')
  for (const copy of items) {
    const exophase = played.get(keyOf(copy.title))
    if (!exophase) continue
    played.delete(keyOf(copy.title))
    copy.playtimeMinutes = Math.max(copy.playtimeMinutes ?? 0, exophase.playtimeMinutes ?? 0)
    copy.lastPlayedAt = laterDay(copy.lastPlayedAt, exophase.lastPlayedAt)
    copy.coverUrl ??= exophase.coverUrl
  }
  await writeItems(dataDir, 'nintendo-switch', [...items, ...played.values()])
}

async function sync(dataDir: string): Promise<void> {
  const [apple, nintendo] = await Promise.all([fetchGames('apple'), fetchGames('nintendo')])
  const ios = new Map(
    apple
      .filter((g) => !NON_GAME_APPLE.has(g.meta.title.trim().toLowerCase()))
      .map((g) => [g.master_id, toAppleCopy(g)]),
  )
  await writeItems(dataDir, 'exophase', [...ios.values()], 'local-cli')
  if (nintendo.length > 0) await addSwitchPlaytime(dataDir, nintendo)
  console.log(`synced exophase: ${ios.size} iOS games, ${nintendo.length} Switch games`)
}

export default { needs: ['EXOPHASE_PLAYER_ID'], after: 'nintendo-switch', sync } satisfies Source
