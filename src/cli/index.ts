import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildCatalog } from '../lib/catalog'
import { validateDataDir } from '../lib/validate'
import type { Ownership, SyncMode } from '../types'
import { auditClaims } from './audit-claims'
import { type CsvFormat, type CsvScope, exportCsv } from './export-csv'
import { importSource } from './import-source'
import { migrateNotionExport } from './migrate-notion'
import { reportUnknownGames } from './report-unknown-games'
import { syncAmazon } from './sync-amazon'
import { syncEa } from './sync-ea'
import { syncEpic } from './sync-epic'
import { syncExophase } from './sync-exophase'
import { syncGamePass } from './sync-gamepass'
import { authGog, syncGog } from './sync-gog'
import { syncIgdb } from './sync-igdb'
import { syncLinks } from './sync-links'
import { syncLinux } from './sync-linux'
import { syncLuna } from './sync-luna'
import { syncMeta } from './sync-meta'
import { syncMetadata } from './sync-metadata'
import { syncPsn } from './sync-psn'
import { syncRetroAchievements } from './sync-retroachievements'
import { syncSteam } from './sync-steam'
import { authSteamFamily, syncSteamFamily } from './sync-steam-family'
import { syncSwitch } from './sync-switch'
import { syncUbisoft } from './sync-ubisoft'
import { syncXbox } from './sync-xbox'
import { syncYouTube } from './sync-youtube'

const ROOT = process.cwd()
const DATA_DIR = join(ROOT, 'data')
const OUT_CATALOG = join(ROOT, 'public/data/catalog.json')

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name)
  if (idx === -1) return undefined
  return args[idx + 1]
}

async function runOptionalSync(
  name: string,
  enabled: boolean,
  reason: string,
  fn: () => Promise<void>,
): Promise<boolean> {
  if (!enabled) {
    console.log(`skipping ${name} sync (${reason})`)
    return true
  }
  try {
    await fn()
    return true
  } catch (err) {
    console.error(`ERROR syncing ${name}:`, err instanceof Error ? err.message : String(err))
    return false
  }
}

async function main(): Promise<void> {
  const [cmd, sub, ...rest] = process.argv.slice(2)
  const allArgs = [sub, ...rest].filter((x): x is string => x !== undefined)

  switch (cmd) {
    case 'build': {
      const { catalog, unmatchedVideos } = await buildCatalog(DATA_DIR)
      await mkdir(join(ROOT, 'public/data'), { recursive: true })
      await Bun.write(OUT_CATALOG, `${JSON.stringify(catalog)}\n`)
      await exportCsv(
        DATA_DIR,
        'backloggd',
        join(ROOT, 'public/data/playlog-backloggd.csv'),
        'core',
      )
      await exportCsv(
        DATA_DIR,
        'infinite-backlog',
        join(ROOT, 'public/data/playlog-infinite-backlog.csv'),
        'core',
      )
      await exportCsv(
        DATA_DIR,
        'infinite-backlog',
        join(ROOT, 'public/data/playlog-switch-retro.csv'),
        'switch-retro',
      )
      console.log(
        `built catalog: ${catalog.summary.uniqueGames} games (${catalog.summary.totalCopies} copies), ` +
          `${catalog.summary.matchedRecordings}/${catalog.summary.totalRecordings} videos linked ` +
          `(${unmatchedVideos.length} unmatched)`,
      )
      return
    }
    case 'validate': {
      const result = await validateDataDir(DATA_DIR)
      if (result.errors.length > 0) {
        for (const err of result.errors) console.error(`ERROR: ${err}`)
        process.exit(1)
      }
      console.log(`validated ${result.filesChecked} data files (0 errors, 0 PII violations)`)
      return
    }
    case 'report-unknown-games':
      if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET) {
        console.log('skipping unknown game report (TWITCH_CLIENT_ID or TWITCH_CLIENT_SECRET unset)')
        return
      }
      await reportUnknownGames(DATA_DIR, allArgs.includes('--dry-run'))
      return
    case 'unmatched': {
      const { unmatchedVideos } = await buildCatalog(DATA_DIR)
      const grouped = new Map<string, { count: number; playlists: Set<string>; sample: string }>()
      for (const v of unmatchedVideos) {
        const key = v.candidate || v.title
        const cur = grouped.get(key) ?? { count: 0, playlists: new Set<string>(), sample: v.title }
        cur.count += 1
        for (const p of v.playlists) cur.playlists.add(p)
        grouped.set(key, cur)
      }
      const rows = [...grouped.entries()].sort((a, b) => b[1].count - a[1].count)
      if (allArgs.includes('--json')) {
        console.log(
          JSON.stringify(
            rows.map(([candidate, info]) => ({
              candidate,
              count: info.count,
              playlists: [...info.playlists],
              sample: info.sample,
            })),
            null,
            2,
          ),
        )
        return
      }
      for (const [candidate, info] of rows) {
        const pls = info.playlists.size > 0 ? ` [${[...info.playlists].join(', ')}]` : ''
        console.log(`${String(info.count).padStart(3)}  ${candidate}${pls}  (${info.sample})`)
      }
      return
    }
    case 'auth': {
      if (sub === 'steam-family') {
        await authSteamFamily(getFlag(rest, '--bw-item'))
      } else if (sub === 'gog') {
        await authGog(rest[0])
      } else {
        throw new Error(`Unknown auth target '${sub ?? ''}'. Expected: steam-family | gog`)
      }
      return
    }
    case 'sync': {
      const targets: Record<string, () => Promise<void>> = {
        steam: () => syncSteam(DATA_DIR),
        'steam-family': () => syncSteamFamily(DATA_DIR),
        xbox: () => syncXbox(DATA_DIR),
        gamepass: () => syncGamePass(DATA_DIR),
        psn: () => syncPsn(DATA_DIR),
        epic: () => syncEpic(DATA_DIR),
        gog: () => syncGog(DATA_DIR),
        amazon: () => syncAmazon(DATA_DIR),
        luna: () => syncLuna(DATA_DIR),
        ea: () => syncEa(DATA_DIR),
        ubisoft: () => syncUbisoft(DATA_DIR),
        meta: () => syncMeta(DATA_DIR),
        switch: () => syncSwitch(DATA_DIR),
        exophase: () => syncExophase(DATA_DIR),
        retroachievements: () => syncRetroAchievements(DATA_DIR),
        youtube: () => syncYouTube(DATA_DIR, getFlag(rest, '--from-raw')),
        metadata: () => syncMetadata(DATA_DIR, Number(getFlag(rest, '--limit') ?? 60)),
        links: () => syncLinks(DATA_DIR),
        linux: () => syncLinux(DATA_DIR),
        igdb: () => syncIgdb(DATA_DIR),
      }

      if (sub && targets[sub]) {
        await targets[sub]()
        return
      }

      if (sub === 'all') {
        const results = [
          await runOptionalSync(
            'steam',
            Boolean(process.env.STEAM_ACCOUNT_MAP_JSON || process.env.STEAM_PUBLIC_PROFILES_JSON),
            'STEAM_ACCOUNT_MAP_JSON unset',
            () => syncSteam(DATA_DIR),
          ),
          await runOptionalSync(
            'steam-family',
            Boolean(process.env.STEAM_FAMILY_REFRESH_TOKEN),
            'STEAM_FAMILY_REFRESH_TOKEN unset',
            () => syncSteamFamily(DATA_DIR),
          ),
          await runOptionalSync(
            'xbox',
            Boolean(process.env.OPENXBL_API_KEY),
            'OPENXBL_API_KEY unset',
            () => syncXbox(DATA_DIR),
          ),
          await runOptionalSync('gamepass', true, '', () => syncGamePass(DATA_DIR)),
          await runOptionalSync(
            'psn',
            Boolean(process.env.PSN_AUTH_JSON),
            'PSN_AUTH_JSON unset',
            () => syncPsn(DATA_DIR),
          ),
          await runOptionalSync(
            'epic',
            Boolean(process.env.EPIC_LEGENDARY_ACCOUNTS_JSON),
            'EPIC_LEGENDARY_ACCOUNTS_JSON unset',
            () => syncEpic(DATA_DIR),
          ),
          await runOptionalSync(
            'gog',
            Boolean(process.env.GOG_REFRESH_TOKEN),
            'GOG_REFRESH_TOKEN unset',
            () => syncGog(DATA_DIR),
          ),
          await runOptionalSync(
            'amazon',
            Boolean(process.env.AMAZON_NILE_USER_JSON),
            'AMAZON_NILE_USER_JSON unset',
            () => syncAmazon(DATA_DIR),
          ),
          await runOptionalSync('luna', true, '', () => syncLuna(DATA_DIR)),
          await runOptionalSync(
            'ea',
            Boolean(process.env.EA_AUTH_COOKIES_JSON),
            'EA_AUTH_COOKIES_JSON unset',
            () => syncEa(DATA_DIR),
          ),
          await runOptionalSync(
            'ubisoft',
            Boolean(process.env.UBISOFT_AUTH_JSON),
            'UBISOFT_AUTH_JSON unset',
            () => syncUbisoft(DATA_DIR),
          ),
          await runOptionalSync(
            'meta',
            Boolean(process.env.META_OCULUS_TOKEN),
            'META_OCULUS_TOKEN unset',
            () => syncMeta(DATA_DIR),
          ),
          await runOptionalSync(
            'switch',
            Boolean(process.env.NINTENDO_ACCOUNTS_JSON),
            'NINTENDO_ACCOUNTS_JSON unset',
            () => syncSwitch(DATA_DIR),
          ),
          await runOptionalSync(
            'exophase',
            Boolean(process.env.EXOPHASE_PLAYER_ID),
            'EXOPHASE_PLAYER_ID unset',
            () => syncExophase(DATA_DIR),
          ),
          await runOptionalSync(
            'retroachievements',
            Boolean(
              process.env.RETROACHIEVEMENTS_API_KEY && process.env.RETROACHIEVEMENTS_USERNAME,
            ),
            'RETROACHIEVEMENTS_API_KEY or RETROACHIEVEMENTS_USERNAME unset',
            () => syncRetroAchievements(DATA_DIR),
          ),
          await runOptionalSync(
            'youtube',
            Boolean(
              process.env.YOUTUBE_OAUTH_JSON ||
              process.env.YOUTUBE_API_KEY ||
              (process.env.YUTU_CREDENTIAL && process.env.YUTU_CACHE_TOKEN),
            ),
            'YOUTUBE_OAUTH_JSON and YOUTUBE_API_KEY unset',
            () => syncYouTube(DATA_DIR),
          ),
          await runOptionalSync('metadata', true, '', () =>
            syncMetadata(DATA_DIR, Number(getFlag(rest, '--limit') ?? 30)),
          ),
          await runOptionalSync('links', true, '', () => syncLinks(DATA_DIR)),
          await runOptionalSync('linux', true, '', () => syncLinux(DATA_DIR)),
          await runOptionalSync(
            'igdb',
            Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET),
            'TWITCH_CLIENT_ID or TWITCH_CLIENT_SECRET unset',
            () => syncIgdb(DATA_DIR),
          ),
        ]
        if (results.some((ok) => !ok)) {
          process.exitCode = 1
        }
        return
      }

      throw new Error(
        `Unknown sync target '${sub ?? ''}'. Expected: all | ${Object.keys(targets).join(' | ')}`,
      )
    }
    case 'import': {
      if (!sub || !rest[0]) {
        throw new Error(
          'Usage: playlog import <platform|steam-family> <input.json> [--account X] [--ownership Y] [--mode local-cli|local-browser]',
        )
      }
      await importSource(
        sub,
        rest[0],
        DATA_DIR,
        (getFlag(rest, '--mode') as SyncMode | undefined) ?? 'local-browser',
        getFlag(rest, '--account'),
        (getFlag(rest, '--ownership') as Ownership | undefined) ?? 'owned',
      )
      return
    }
    case 'export-csv': {
      const format = ((getFlag(allArgs, '--format') ?? sub) || 'backloggd') as CsvFormat
      if (!['backloggd', 'infinite-backlog', 'howlongtobeat'].includes(format)) {
        throw new Error(
          'Usage: playlog export-csv [--format backloggd|infinite-backlog|howlongtobeat] [--scope core|switch-retro|all] [--out path.csv]',
        )
      }
      const scope = (getFlag(allArgs, '--scope') ?? 'core') as CsvScope
      const outPath = getFlag(allArgs, '--out') ?? join(ROOT, `public/data/playlog-${format}.csv`)
      await exportCsv(DATA_DIR, format, outPath, scope)
      return
    }
    case 'audit-claims': {
      await auditClaims(DATA_DIR, allArgs.includes('--json'))
      return
    }
    case 'migrate-notion': {
      if (!sub) throw new Error('Usage: playlog migrate-notion <notion-export.json>')
      await migrateNotionExport(sub, DATA_DIR)
      return
    }
    default: {
      console.error(
        'Commands: build | validate | unmatched [--json] | report-unknown-games [--dry-run] | auth <steam-family|gog> | sync <all|steam|steam-family|xbox|psn|epic|gog|amazon|switch|youtube|metadata|links|linux|igdb> | import <source> <file> | migrate-notion <file>',
      )
      process.exit(1)
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
