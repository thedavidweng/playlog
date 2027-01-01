import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { cleanTitle, normalizeKey } from '../lib/slug'
import type { AliasesFile, SourceCopy, SourceSnapshot } from '../types'

interface ExophaseGame {
  master_id?: number
  earned_awards?: number
  total_awards?: number
  percent?: number
  lastplayed_utc?: number
  resource_standard?: string
  playtimeUnits?: { hours?: number; minutes?: number }
  meta?: {
    title?: string
    environment_slug?: string
    platforms?: Array<{ name?: string; slug?: string }>
  }
}

const NON_GAME_APPLE = new Set(['apple news'])
const NON_GAME_SWITCH_RE = /\b(demo|beta|trial|splatfest world premiere)\b|체험판|体験版/i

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

async function fetchExophaseEnvironment(playerId: string, env: string): Promise<ExophaseGame[]> {
  const proc = Bun.spawn(
    ['uvx', '--with', 'curl_cffi', 'python3', '-c', FETCH_EXOPHASE_PY, playerId, env],
    { stdout: 'pipe', stderr: 'pipe' },
  )
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) {
    throw new Error(`exophase fetch failed for ${env} (exit ${code}): ${stderr.trim()}`)
  }
  return JSON.parse(stdout) as ExophaseGame[]
}

function unixToIsoDate(ts?: number): string | undefined {
  if (!ts || ts <= 0) return undefined
  const d = new Date(ts * 1000)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toISOString().slice(0, 10)
}

function playtimeToMinutes(units?: { hours?: number; minutes?: number }): number {
  if (!units) return 0
  return Math.max(0, (units.hours ?? 0) * 60 + (units.minutes ?? 0))
}

function maxDate(a?: string, b?: string): string | undefined {
  if (!a) return b
  if (!b) return a
  return a >= b ? a : b
}

export async function syncExophase(dataDir: string): Promise<void> {
  const playerId = process.env.EXOPHASE_PLAYER_ID?.trim()
  if (!playerId || !/^\d+$/.test(playerId)) {
    throw new Error('EXOPHASE_PLAYER_ID (numeric playerProfileId) is required')
  }

  const [appleGames, nintendoGames] = await Promise.all([
    fetchExophaseEnvironment(playerId, 'apple'),
    fetchExophaseEnvironment(playerId, 'nintendo'),
  ])

  const now = new Date().toISOString()
  await mkdir(join(dataDir, 'sources'), { recursive: true })

  // 1. Apple Game Center -> data/sources/ios.json
  const iosItems: SourceCopy[] = []
  const seenApple = new Set<string>()
  for (const g of appleGames) {
    const rawTitle = g.meta?.title?.trim()
    if (!rawTitle || NON_GAME_APPLE.has(rawTitle.toLowerCase())) continue
    const extId = g.master_id ? String(g.master_id) : rawTitle
    if (seenApple.has(extId)) continue
    seenApple.add(extId)

    const isArcade = rawTitle.endsWith('+') || /\bArcade Edition$/i.test(rawTitle)
    const earned = g.earned_awards ?? 0
    const total = g.total_awards ?? 0
    const pct = Math.round(g.percent ?? 0)

    const copy: SourceCopy = {
      title: rawTitle,
      platform: 'ios',
      account: 'GameCenter',
      ownership: isArcade ? 'subscription' : 'owned',
      externalId: extId,
    }
    if (g.resource_standard?.startsWith('https://')) copy.coverUrl = g.resource_standard
    const lastPlayed = unixToIsoDate(g.lastplayed_utc)
    if (lastPlayed) copy.lastPlayedAt = lastPlayed
    if (total > 0) {
      copy.note = `${earned}/${total} achievements (${pct}%)`
      if (pct >= 100) copy.statusHint = 'completed'
    }
    iosItems.push(copy)
  }

  iosItems.sort((a, b) => a.title.localeCompare(b.title))
  const iosSnapshot: SourceSnapshot = {
    source: 'ios',
    syncedAt: now,
    syncMode: 'ci',
    items: iosItems,
  }
  await Bun.write(join(dataDir, 'sources/ios.json'), `${JSON.stringify(iosSnapshot, null, 2)}\n`)

  // 2. Enrich data/sources/nintendo-switch.json with Exophase Switch / Switch 2 playtimes
  const switchPath = join(dataDir, 'sources/nintendo-switch.json')
  let switchUpdated = 0
  let switchAdded = 0
  if (nintendoGames.length > 0 && (await Bun.file(switchPath).exists())) {
    const aliasesPath = join(dataDir, 'curated/aliases.yaml')
    const titleMerges = new Map<string, string>()
    if (await Bun.file(aliasesPath).exists()) {
      const parsed = Bun.YAML.parse(await Bun.file(aliasesPath).text()) as AliasesFile | null
      for (const [variant, canonical] of Object.entries(parsed?.titleMerges ?? {})) {
        titleMerges.set(normalizeKey(cleanTitle(variant)), canonical)
      }
    }
    const canonicalKey = (title: string): string => {
      const cleaned = cleanTitle(title)
      const mapped = titleMerges.get(normalizeKey(cleaned)) ?? cleaned
      return normalizeKey(mapped)
    }

    const switchSnap = (await Bun.file(switchPath).json()) as SourceSnapshot
    const items = switchSnap.items.map((item) => ({ ...item }))
    const byNorm = new Map<string, SourceCopy[]>()
    for (const item of items) {
      const key = canonicalKey(item.title)
      const list = byNorm.get(key) ?? []
      list.push(item)
      byNorm.set(key, list)
    }

    const bestExophaseSwitch = new Map<
      string,
      { title: string; mins: number; lastPlayed?: string; coverUrl?: string; extId?: string }
    >()
    for (const g of nintendoGames) {
      const rawTitle = g.meta?.title?.trim()
      if (!rawTitle || NON_GAME_SWITCH_RE.test(rawTitle)) continue
      const mins = playtimeToMinutes(g.playtimeUnits)
      if (mins <= 0) continue
      const key = canonicalKey(rawTitle)
      const lastPlayed = unixToIsoDate(g.lastplayed_utc)
      const prev = bestExophaseSwitch.get(key)
      if (prev) {
        // Combine Switch 1 + Switch 2 playtime when Exophase splits editions of the same title
        prev.mins += mins
        prev.lastPlayed = maxDate(prev.lastPlayed, lastPlayed)
      } else {
        bestExophaseSwitch.set(key, {
          title: cleanTitle(rawTitle),
          mins,
          lastPlayed,
          coverUrl: g.resource_standard?.startsWith('https://') ? g.resource_standard : undefined,
          extId: g.master_id ? `exophase:${g.master_id}` : undefined,
        })
      }
    }

    for (const [key, exo] of bestExophaseSwitch.entries()) {
      const matches = byNorm.get(key)
      if (matches && matches.length > 0) {
        const primary = matches[0]
        const nextMins = Math.max(primary.playtimeMinutes ?? 0, exo.mins)
        if (nextMins > (primary.playtimeMinutes ?? 0)) {
          primary.playtimeMinutes = nextMins
          switchUpdated += 1
        }
        const nextDate = maxDate(primary.lastPlayedAt, exo.lastPlayed)
        if (nextDate) primary.lastPlayedAt = nextDate
        if (!primary.coverUrl && exo.coverUrl) primary.coverUrl = exo.coverUrl
      } else {
        const copy: SourceCopy = {
          title: exo.title,
          platform: 'nintendo-switch',
          account: 'Switch-Exophase',
          ownership: 'owned',
          playtimeMinutes: exo.mins,
        }
        if (exo.extId) copy.externalId = exo.extId
        if (exo.lastPlayed) copy.lastPlayedAt = exo.lastPlayed
        if (exo.coverUrl) copy.coverUrl = exo.coverUrl
        items.push(copy)
        switchAdded += 1
      }
    }

    items.sort((a, b) =>
      `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
        `${b.account}:${b.title}:${b.externalId ?? ''}`,
      ),
    )
    const updatedSnap: SourceSnapshot = {
      ...switchSnap,
      syncedAt: now,
      items,
    }
    await Bun.write(switchPath, `${JSON.stringify(updatedSnap, null, 2)}\n`)
  }

  console.log(
    `synced exophase: ${iosItems.length} Apple Game Center games -> ios.json; ` +
      `Switch playtime enriched (${switchUpdated} updated, ${switchAdded} added)`,
  )
}
