import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Source } from '../lib/config'
import { persistSecret } from '../lib/secrets'
import { readItems, writeItems } from '../lib/snapshot'
import type { SourceCopy } from '../types'

interface LegendaryGame {
  app_name: string
  app_title: string
  cover_url: string | null
  playtime_seconds: number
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

type EpicLogin = Record<string, unknown>

async function exportLibrary(
  login: EpicLogin,
): Promise<{ games: LegendaryGame[]; renewed: EpicLogin }> {
  const dir = await mkdtemp(join(tmpdir(), 'playlog-legendary-'))
  try {
    const loginPath = join(dir, 'user.json')
    await writeFile(loginPath, JSON.stringify(login), { mode: 0o600 })
    const games =
      (await Bun.$`mise x uv@latest -- uvx --from legendary-gl python3 -c ${LEGENDARY_EXPORT_PY}`
        .env({ ...process.env, LEGENDARY_CONFIG_PATH: dir })
        .quiet()
        .json()) as LegendaryGame[]
    return { games, renewed: (await Bun.file(loginPath).json()) as EpicLogin }
  } finally {
    await rm(dir, { recursive: true })
  }
}

async function sync(dataDir: string): Promise<void> {
  const logins = JSON.parse(process.env.EPIC_LEGENDARY_ACCOUNTS_JSON ?? '') as Record<
    string,
    EpicLogin
  >
  const existing = await readItems(dataDir, 'epic')
  const before = new Map(existing.map((i) => [`${i.account}:${i.externalId}`, i]))

  const results = await Promise.allSettled(
    Object.entries(logins).map(async ([account, login]) => {
      const { games, renewed } = await exportLibrary(login)
      const isRenewed = renewed.refresh_token !== login.refresh_token
      logins[account] = renewed
      const items = games.map((game): SourceCopy => {
        const prev = before.get(`${account}:${game.app_name}`)
        return {
          title: game.app_title.trim(),
          platform: 'epic',
          account,
          ownership: prev?.ownership ?? 'free_claim',
          externalId: game.app_name,
          coverUrl: game.cover_url ?? undefined,
          playtimeMinutes: Math.round(game.playtime_seconds / 60) || undefined,
          acquiredAt: prev?.acquiredAt,
          price: prev?.price,
        }
      })
      return { items, isRenewed }
    }),
  )
  // Epic has already replaced these logins, so store them even when another account failed.
  if (results.some((r) => r.status === 'fulfilled' && r.value.isRenewed)) {
    await persistSecret('EPIC_LEGENDARY_ACCOUNTS_JSON', JSON.stringify(logins))
  }
  const synced = results.flatMap((r) => {
    if (r.status === 'rejected') throw r.reason
    return r.value.items
  })
  await writeItems(dataDir, 'epic', [...existing.filter((i) => !logins[i.account]), ...synced])
  console.log(`synced epic: ${synced.length} games from ${results.length} accounts`)
}

export default { needs: ['EPIC_LEGENDARY_ACCOUNTS_JSON'], sync } satisfies Source
