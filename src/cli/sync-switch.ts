import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { normalizeKey } from '../lib/slug'
import type { SourceCopy, SourceSnapshot } from '../types'

interface SwitchPlayedApp {
  appId?: string
  title: string
  playtimeMinutes?: number
  lastPlayedAt?: string
}

const PY_SWITCH_SCRIPT = `
import asyncio, json, os
import aiohttp
from pynintendoparental import NintendoParental
from pynintendoparental.authenticator import Authenticator

async def main():
    token = os.environ["NINTENDO_PARENTAL_SESSION_TOKEN"]
    async with aiohttp.ClientSession() as session:
        auth = Authenticator(token, session)
        await auth.async_complete_login(use_session_token=True)
        np = await NintendoParental.create(auth)
        apps = {}
        for dev in np.devices.values():
            await dev.update()
            for app_id, app in (getattr(dev, "applications", None) or {}).items():
                title = getattr(app, "name", None) or getattr(app, "title", None)
                if not title:
                    continue
                cur = apps.get(app_id, {"appId": str(app_id), "title": str(title), "playtimeMinutes": 0})
                mins = getattr(app, "playing_time", None) or getattr(app, "playtime", 0) or 0
                cur["playtimeMinutes"] = max(cur["playtimeMinutes"], int(mins))
                apps[app_id] = cur
            for summary in (getattr(dev, "daily_summaries", None) or []):
                date_str = str(getattr(summary, "date", ""))[:10]
                for item in (getattr(summary, "played_apps", None) or []):
                    app_id = str(getattr(item, "application_id", "") or getattr(item, "id", ""))
                    title = getattr(item, "title", None) or getattr(item, "name", None)
                    if not title:
                        continue
                    cur = apps.get(app_id or title, {"appId": app_id or None, "title": str(title), "playtimeMinutes": 0})
                    cur["playtimeMinutes"] += int(getattr(item, "playing_time", 0) or 0)
                    if date_str and (not cur.get("lastPlayedAt") or date_str > cur["lastPlayedAt"]):
                        cur["lastPlayedAt"] = date_str
                    apps[app_id or title] = cur
        print(json.dumps(list(apps.values()), ensure_ascii=False))

asyncio.run(main())
`

export async function syncSwitch(dataDir: string): Promise<void> {
  if (!process.env.NINTENDO_PARENTAL_SESSION_TOKEN) {
    throw new Error('NINTENDO_PARENTAL_SESSION_TOKEN is required')
  }
  const defaultAccount = process.env.NINTENDO_DEFAULT_ACCOUNT || 'Switch-Played'

  const proc = Bun.spawn(
    ['uvx', '--with', 'pynintendoparental', 'python3', '-c', PY_SWITCH_SCRIPT],
    {
      stdout: 'pipe',
      stderr: 'pipe',
      env: process.env,
    },
  )
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) {
    throw new Error(`pynintendoparental sync failed (exit ${code}): ${stderr.trim()}`)
  }

  const played = JSON.parse(stdout) as SwitchPlayedApp[]
  const outPath = join(dataDir, 'sources/nintendo-switch.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const byNorm = new Map<string, SourceCopy>()
  for (const item of existing) {
    byNorm.set(normalizeKey(item.title), { ...item })
  }

  let updated = 0
  for (const app of played) {
    const norm = normalizeKey(app.title)
    const prev = byNorm.get(norm)
    if (prev) {
      if (app.appId) prev.externalId = app.appId
      if (app.playtimeMinutes && app.playtimeMinutes > 0) {
        prev.playtimeMinutes = Math.max(prev.playtimeMinutes ?? 0, app.playtimeMinutes)
      }
      if (app.lastPlayedAt && (!prev.lastPlayedAt || app.lastPlayedAt > prev.lastPlayedAt)) {
        prev.lastPlayedAt = app.lastPlayedAt
      }
      updated += 1
    } else {
      const copy: SourceCopy = {
        title: app.title,
        platform: 'nintendo-switch',
        account: defaultAccount,
        ownership: 'owned',
      }
      if (app.appId) copy.externalId = app.appId
      if (app.playtimeMinutes && app.playtimeMinutes > 0) {
        copy.playtimeMinutes = app.playtimeMinutes
      }
      if (app.lastPlayedAt) copy.lastPlayedAt = app.lastPlayedAt
      byNorm.set(norm, copy)
      updated += 1
    }
  }

  const merged = [...byNorm.values()].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'nintendo-switch',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items: merged,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(`synced nintendo-switch: ${updated} played apps merged (total ${merged.length})`)
}
