import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { persistBwsSecret } from '../lib/bws'
import type { SourceCopy, SourceSnapshot } from '../types'

interface LegendaryGame {
  app_name?: string
  app_title?: string
  cover_url?: string | null
  playtime_seconds?: number
}

// legendary-gl 0.21+ hits launcher.store.epicgames.com/graphql once per app for achievements
// on a cold config directory, tripping HTTP 429 on large libraries. Skip achievements since
// playlog only reads app_name and app_title.
const LEGENDARY_EXPORT_PY = `
import json, sys
from legendary.core import LegendaryCore

core = LegendaryCore()
core.egs.request_timeout = 60.0
if not core.login():
    sys.stderr.write("legendary login failed\\n")
    sys.exit(1)

core.egs.get_game_achievements = lambda *args, **kwargs: {"data": {"Achievement": {"productAchievementsRecordBySandbox": {"achievements": []}}}}
games, _ = core.get_game_and_dlc_list(platform="Windows")

def is_non_game_asset(g):
    meta = getattr(g, "metadata", None) or {}
    ns = str(meta.get("namespace") or "").lower()
    if ns in ("ue", "fab"):
        return True
    cats = {str(c.get("path") or "").lower() for c in (meta.get("categories") or []) if isinstance(c, dict)}
    if cats and not any(c == "games" or c.startswith("games/") for c in cats):
        if any(c.startswith(("assets", "plugins", "projects", "applications", "engines", "unreal")) for c in cats):
            return True
    return False

def pick_cover(g):
    meta = getattr(g, "metadata", None) or {}
    imgs = meta.get("keyImages") or []
    for preferred in ("DieselGameBoxTall", "OfferImageTall", "Thumbnail", "DieselGameBox"):
        for img in imgs:
            if isinstance(img, dict) and img.get("type") == preferred and img.get("url"):
                return img["url"]
    return None

res = core.egs.session.get(
    "https://library-service.live.use1a.on.epicgames.com/library/api/public/playtime/account/"
    + core.lgd.userdata["account_id"] + "/all", timeout=60.0)
res.raise_for_status()
playtime = {p["artifactId"]: p["totalTime"] for p in res.json()}

seen = set()
out = []
for g in games:
    if g.app_name in seen or is_non_game_asset(g):
        continue
    seen.add(g.app_name)
    out.append({"app_name": g.app_name, "app_title": g.app_title, "cover_url": pick_cover(g), "playtime_seconds": playtime.get(g.app_name, 0)})
for g in core.get_non_asset_library_items(skip_ue=True)[0]:
    if g.app_name in seen or is_non_game_asset(g):
        continue
    seen.add(g.app_name)
    out.append({"app_name": g.app_name, "app_title": g.app_title, "cover_url": pick_cover(g), "playtime_seconds": playtime.get(g.app_name, 0)})
print(json.dumps(out))
`

export async function syncEpic(dataDir: string): Promise<void> {
  const rawAccounts = process.env.EPIC_LEGENDARY_ACCOUNTS_JSON
  if (!rawAccounts) {
    throw new Error('EPIC_LEGENDARY_ACCOUNTS_JSON is required')
  }
  const accounts = JSON.parse(rawAccounts) as Record<string, Record<string, unknown>>
  const outPath = join(dataDir, 'sources/epic.json')

  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const prevByKey = new Map<string, SourceCopy>()
  for (const item of existing) {
    prevByKey.set(`${item.account}:${item.externalId ?? item.title}`, item)
  }

  const syncedAccounts = new Set<string>(Object.keys(accounts))
  const updatedAccountConfigs: Record<string, Record<string, unknown>> = {}
  let tokenRotated = false
  const syncedItems: SourceCopy[] = []

  for (const [account, userJson] of Object.entries(accounts)) {
    const cfgDir = await mkdtemp(join(tmpdir(), 'playlog-legendary-'))
    try {
      await chmod(cfgDir, 0o700)
      const userPath = join(cfgDir, 'user.json')
      const originalText = JSON.stringify(userJson)
      await Bun.write(userPath, originalText)
      await chmod(userPath, 0o600)

      const cmd = ['uvx', '--from', 'legendary-gl', 'python3', '-c', LEGENDARY_EXPORT_PY]
      const proc = Bun.spawn(cmd, {
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, LEGENDARY_CONFIG_PATH: cfgDir },
      })
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ])
      if (code !== 0) {
        throw new Error(`legendary sync failed for ${account} (exit ${code}): ${stderr.trim()}`)
      }

      const games = JSON.parse(stdout) as LegendaryGame[]
      for (const game of games) {
        const title = game.app_title?.trim()
        if (!title) continue
        const key = `${account}:${game.app_name ?? title}`
        const prev = prevByKey.get(key)
        const copy: SourceCopy = {
          title,
          platform: 'epic',
          account,
          ownership: prev?.ownership ?? 'free_claim',
        }
        if (game.app_name) copy.externalId = game.app_name
        if (game.cover_url?.startsWith('https://')) copy.coverUrl = game.cover_url
        const minutes = Math.round((game.playtime_seconds ?? 0) / 60)
        if (minutes > 0) copy.playtimeMinutes = minutes
        if (prev?.lastPlayedAt) copy.lastPlayedAt = prev.lastPlayedAt
        if (prev?.acquiredAt) copy.acquiredAt = prev.acquiredAt
        if (prev?.price) copy.price = prev.price
        syncedItems.push(copy)
      }

      const updatedUser = (await Bun.file(userPath).json()) as Record<string, unknown>
      updatedAccountConfigs[account] = updatedUser
      if (updatedUser.refresh_token !== userJson.refresh_token) {
        tokenRotated = true
      }
    } finally {
      await rm(cfgDir, { recursive: true, force: true })
    }
  }

  if (tokenRotated) {
    await persistBwsSecret('EPIC_LEGENDARY_ACCOUNTS_JSON', JSON.stringify(updatedAccountConfigs))
  }

  const preservedOther = existing.filter((item) => !syncedAccounts.has(item.account))
  const merged = [...preservedOther, ...syncedItems].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'epic',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items: merged,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced epic: ${syncedItems.length} games across ${syncedAccounts.size} account(s), ${syncedItems.filter((i) => i.playtimeMinutes).length} with playtime (total ${merged.length})`,
  )
}
