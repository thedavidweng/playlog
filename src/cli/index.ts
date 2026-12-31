import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { buildCatalog } from '../lib/catalog'
import { validateDataDir } from '../lib/validate'
import type { Ownership, SyncMode } from '../types'
import { importSource } from './import-source'
import { migrateNotionExport } from './migrate-notion'
import { syncMetadata } from './sync-metadata'
import { syncSteam } from './sync-steam'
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

async function main(): Promise<void> {
  const [cmd, sub, ...rest] = process.argv.slice(2)
  const allArgs = [sub, ...rest].filter((x): x is string => x !== undefined)

  switch (cmd) {
    case 'build': {
      const { catalog, unmatchedVideos } = await buildCatalog(DATA_DIR)
      await mkdir(join(ROOT, 'public/data'), { recursive: true })
      await Bun.write(OUT_CATALOG, `${JSON.stringify(catalog)}\n`)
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
    case 'sync': {
      if (sub === 'youtube') {
        await syncYouTube(DATA_DIR, getFlag(rest, '--from-raw'))
      } else if (sub === 'steam') {
        await syncSteam(DATA_DIR)
      } else if (sub === 'xbox') {
        await syncXbox(DATA_DIR)
      } else if (sub === 'metadata') {
        const limit = Number(getFlag(rest, '--limit') ?? 60)
        await syncMetadata(DATA_DIR, limit)
      } else if (sub === 'all') {
        if (process.env.STEAM_ACCOUNT_MAP_JSON || process.env.STEAM_PUBLIC_PROFILES_JSON) {
          await syncSteam(DATA_DIR)
        } else {
          console.log('skipping steam sync (STEAM_ACCOUNT_MAP_JSON unset)')
        }
        if (process.env.OPENXBL_API_KEY) {
          await syncXbox(DATA_DIR)
        } else {
          console.log('skipping xbox sync (OPENXBL_API_KEY unset)')
        }
        if (process.env.YOUTUBE_API_KEY) {
          await syncYouTube(DATA_DIR)
        } else {
          console.log('skipping youtube sync (YOUTUBE_API_KEY unset)')
        }
        const limit = Number(getFlag(rest, '--limit') ?? 30)
        await syncMetadata(DATA_DIR, limit)
      } else {
        throw new Error(
          `Unknown sync target '${sub ?? ''}'. Expected: all | steam | xbox | youtube | metadata`,
        )
      }
      return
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
    case 'migrate-notion': {
      if (!sub) throw new Error('Usage: playlog migrate-notion <notion-export.json>')
      await migrateNotionExport(sub, DATA_DIR)
      return
    }
    default: {
      console.error(
        'Commands: build | validate | unmatched [--json] | sync <steam|youtube|metadata> | import <source> <file> | migrate-notion <file>',
      )
      process.exit(1)
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
