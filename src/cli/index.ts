import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { writeDownloads } from '../extras/csv'
import { reportUnknownGames } from '../extras/unknown-games'
import { buildCatalog, readMetadata } from '../lib/catalog'
import {
  available,
  loadConfig,
  loadModule,
  type MetadataStep,
  runAll,
  type Section,
  type Source,
} from '../lib/config'
import { startOwnLibrary } from '../lib/own-library'
import { writeJson } from '../lib/snapshot'
import { validateDataDir } from '../lib/validate'
import type { Ownership, SyncMode } from '../types'
import { importSource } from './import-source'

const DATA_DIR = join(process.cwd(), 'data')
const OUT_DIR = join(process.cwd(), 'public/data')

const USAGE = `Usage: bun run cli <command>
  start                              in a copy of this repository: delete the library it came with
  sync all | <name>...               names are in playlog.yaml
  auth <name> [args]                 get a login for a source (steam-family, gog)
  build                              write the site data to public/data
  validate                           check data/ for mistakes and private details
  unmatched                          list videos not linked to a game
  unknown-games [--dry-run]          open issues for video-only games IGDB does not know
  import <source> <file.json> [--account X] [--ownership Y] [--mode local-cli|local-browser]`

async function loadModules<T extends Source | MetadataStep>(
  section: Section,
  names: string[],
): Promise<Map<string, T>> {
  return new Map(
    await Promise.all(
      names.map(async (name) => [name, await loadModule<T>(section, name)] as const),
    ),
  )
}

async function sync(names: string[]): Promise<void> {
  const config = await loadConfig()
  let sources = config.sources
  let metadata = config.metadata
  if (names[0] !== 'all') {
    const known = { sources: await available('sources'), metadata: await available('metadata') }
    const unknown = names.filter((n) => ![...known.sources, ...known.metadata].includes(n))
    if (names.length === 0 || unknown.length > 0) {
      throw new Error(
        `Choose what to sync: all, ${[...known.sources, ...known.metadata].join(', ')}`,
      )
    }
    sources = names.filter((n) => known.sources.includes(n))
    metadata = names.filter((n) => known.metadata.includes(n))
  }

  const failed = await runAll(await loadModules<Source>('sources', sources), (source) =>
    source.sync(DATA_DIR),
  )
  if (metadata.length > 0) {
    const cache = await readMetadata(DATA_DIR)
    failed.push(
      ...(await runAll(await loadModules<MetadataStep>('metadata', metadata), async (step) => {
        const { catalog } = await buildCatalog(DATA_DIR, config, cache)
        await step.update(cache, catalog.games)
      })),
    )
    await writeJson(join(DATA_DIR, 'metadata/games-meta.json'), {
      updatedAt: new Date().toISOString(),
      games: Object.fromEntries(Object.entries(cache.games).sort(([a], [b]) => a.localeCompare(b))),
    })
  }
  if (failed.length > 0) throw new Error(`Failed: ${failed.join(', ')}`)
}

async function build(): Promise<void> {
  const config = await loadConfig()
  const { catalog, unmatchedVideos } = await buildCatalog(DATA_DIR, config)
  await rm(OUT_DIR, { recursive: true, force: true })
  await Bun.write(join(OUT_DIR, 'catalog.json'), JSON.stringify(catalog))
  if (catalog.hasCsv) await writeDownloads(catalog, OUT_DIR)
  const { uniqueGames, totalCopies, matchedRecordings, totalRecordings } = catalog.summary
  console.log(
    `built ${uniqueGames} games (${totalCopies} copies), ${matchedRecordings}/${totalRecordings} videos linked, ${unmatchedVideos.length} unmatched`,
  )
}

async function validate(): Promise<void> {
  await loadConfig()
  const { errors, filesChecked } = await validateDataDir(DATA_DIR)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  console.log(`validated playlog.yaml and ${filesChecked} data files`)
}

async function listUnmatched(): Promise<void> {
  const { unmatchedVideos } = await buildCatalog(DATA_DIR, await loadConfig())
  const groups = Map.groupBy(unmatchedVideos, (v) => v.candidate || v.title)
  for (const [name, videos] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`${String(videos.length).padStart(3)}  ${name}  (${videos[0]?.title})`)
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2)
  const flag = (name: string) => {
    const i = args.indexOf(name)
    return i === -1 ? undefined : args[i + 1]
  }
  switch (command) {
    case 'start':
      return startOwnLibrary(DATA_DIR)
    case 'sync':
      await startOwnLibrary(DATA_DIR)
      return sync(args)
    case 'build':
      return build()
    case 'validate':
      return validate()
    case 'unmatched':
      return listUnmatched()
    case 'unknown-games':
      return reportUnknownGames(DATA_DIR, await loadConfig(), args.includes('--dry-run'))
    case 'auth': {
      const [name = '', ...rest] = args
      const source = await loadModule<Source>('sources', name)
      if (!source.auth) throw new Error(`${name} has no login command`)
      return source.auth(rest)
    }
    case 'import': {
      const [source, file] = args
      if (!source || !file) throw new Error(USAGE)
      await startOwnLibrary(DATA_DIR)
      return importSource(
        source,
        file,
        DATA_DIR,
        (flag('--mode') as SyncMode | undefined) ?? 'local-browser',
        flag('--account'),
        (flag('--ownership') as Ownership | undefined) ?? 'owned',
      )
    }
    default:
      throw new Error(USAGE)
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
