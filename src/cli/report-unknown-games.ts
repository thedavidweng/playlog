import { join } from 'node:path'

import { buildCatalog, readOptionalYaml } from '../lib/catalog'
import { connectIgdb } from '../lib/igdb'
import { normalizeKey } from '../lib/slug'
import type { CatalogGame, CuratedGamesFile } from '../types'

export interface IgdbName {
  name: string
  alternative_names?: Array<{ name: string }>
}

export function isKnownName(title: string, results: IgdbName[]): boolean {
  const key = normalizeKey(title)
  return results
    .flatMap((r) => [r.name, ...(r.alternative_names ?? []).map((a) => a.name)])
    .some((name) => normalizeKey(name) === key)
}

function issueBody(game: CatalogGame): string {
  const videos = game.recordings.map((r) => `- [${r.title}](${r.url})`).join('\n')
  return `The library has a game called "${game.title}" only because of these videos, and IGDB has no game with that name.

${videos}

- Wrong game: map each video ID to the right game under \`videoIdToGame\` in \`data/curated/aliases.yaml\`.
- Not a game: map the video ID to \`null\` there.
- The name is right: close this issue. It will not be opened again.
`
}

async function gh(args: string[]): Promise<string> {
  const proc = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'inherit' })
  const out = await new Response(proc.stdout).text()
  if ((await proc.exited) !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed`)
  return out
}

/** Opens one issue per game that exists only through videos and that IGDB does not know. */
export async function reportUnknownGames(dataDir: string, dryRun: boolean): Promise<void> {
  const { catalog } = await buildCatalog(dataDir)
  const curated = await readOptionalYaml<CuratedGamesFile>(join(dataDir, 'curated/games.yaml'), {
    games: {},
  })
  const fromVideos = catalog.games.filter(
    (g) => g.primaryOwnership === 'recorded_only' && !curated.games?.[g.slug],
  )

  const query = await connectIgdb()
  const unknown: CatalogGame[] = []
  for (const game of fromVideos) {
    const results = await query<IgdbName>(
      'games',
      `search "${game.title.replace(/["\\]/g, ' ')}"; fields name,alternative_names.name; limit 10;`,
    )
    if (!isKnownName(game.title, results)) unknown.push(game)
  }
  console.log(`checked ${fromVideos.length} video-only games on IGDB: ${unknown.length} unknown`)
  if (unknown.length === 0) return
  if (dryRun) {
    for (const game of unknown) console.log(`\nUnknown game: ${game.title}\n\n${issueBody(game)}`)
    return
  }

  const reported = JSON.parse(
    await gh(['issue', 'list', '--state=all', '--limit=1000', '--json=title']),
  ) as Array<{ title: string }>
  for (const game of unknown) {
    const title = `Unknown game: ${game.title}`
    if (reported.some((issue) => issue.title === title)) continue
    const owner = process.env.GITHUB_REPOSITORY_OWNER
    const url = await gh([
      'issue',
      'create',
      `--title=${title}`,
      `--body=${issueBody(game)}`,
      '--label=ready-for-human',
      ...(owner ? [`--assignee=${owner}`] : []),
    ])
    console.log(`opened ${url.trim()}`)
  }
}
