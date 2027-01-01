import { join } from 'node:path'

import { buildCatalog } from '../lib/catalog'
import type { CatalogGame, GameLinks, MetadataCacheFile, Platform } from '../types'

export interface SparqlBinding {
  [name: string]: { value: string } | undefined
}

const ENDPOINT = 'https://query.wikidata.org/sparql'
const WIKIPEDIA_PREFIX = 'https://en.wikipedia.org/wiki/'
const CHUNK_SIZE = 200

const ID_CLAUSES = `
  OPTIONAL { ?item wdt:P2816 ?hltb }
  OPTIONAL { ?item wdt:P6337 ?pcgw }
  OPTIONAL { ?item wdt:P5794 ?igdb }
  OPTIONAL { ?page schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> }`

const WINDOWS = ['Microsoft Windows']
const WIKIDATA_PLATFORMS: Record<Platform, string[]> = {
  steam: WINDOWS,
  epic: WINDOWS,
  gog: WINDOWS,
  ea: WINDOWS,
  ubisoft: WINDOWS,
  'amazon-games': WINDOWS,
  'amazon-luna': [...WINDOWS, 'Amazon Luna'],
  xbox: [...WINDOWS, 'Xbox', 'Xbox 360', 'Xbox One', 'Xbox Series X and Series S'],
  playstation: ['PlayStation 3', 'PlayStation 4', 'PlayStation 5'],
  'nintendo-switch': ['Nintendo Switch', 'Nintendo Switch 2'],
  psp: ['PlayStation Portable'],
  ps1: ['PlayStation'],
  ps2: ['PlayStation 2'],
  ps3: ['PlayStation 3'],
  ps4: ['PlayStation 4'],
  ps5: ['PlayStation 5'],
  n64: ['Nintendo 64'],
  wii: ['Wii'],
  'wii-u': ['Wii U'],
  'meta-quest': ['Meta Horizon OS', 'Oculus Quest', 'Meta Quest 2', 'Meta Quest 3', 'Oculus Rift'],
  ios: ['iOS', 'iPadOS'],
  other: [...WINDOWS, 'macOS'],
}

export function onOwnedPlatform(rows: SparqlBinding[], games: CatalogGame[]): SparqlBinding[] {
  const expected = new Map<string, Set<string>>()
  for (const g of games) {
    const key = g.titleEn ?? g.title
    const names = expected.get(key) ?? new Set()
    for (const p of g.platforms) for (const name of WIKIDATA_PLATFORMS[p]) names.add(name)
    expected.set(key, names)
  }
  return rows.filter((r) => expected.get(r.key?.value ?? '')?.has(r.platform?.value ?? ''))
}

async function runSparql(query: string): Promise<SparqlBinding[]> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      Accept: 'application/sparql-results+json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'playlog-metadata-sync/1.0',
    },
    body: new URLSearchParams({ query }),
  })
  if (!res.ok) throw new Error(`Wikidata query failed: HTTP ${res.status}`)
  const data = (await res.json()) as { results: { bindings: SparqlBinding[] } }
  return data.results.bindings
}

// A key shared by several Wikidata items (two games with one title) is dropped rather than guessed.
export function collectLinks(bindings: SparqlBinding[]): Map<string, GameLinks> {
  const itemByKey = new Map<string, string>()
  const ambiguous = new Set<string>()
  const out = new Map<string, GameLinks>()
  for (const b of bindings) {
    const key = b.key?.value
    const item = b.item?.value
    if (!key || !item) continue
    const seen = itemByKey.get(key)
    if (seen && seen !== item) ambiguous.add(key)
    if (seen) continue
    itemByKey.set(key, item)
    const links: GameLinks = {}
    if (b.hltb) links.hltb = b.hltb.value
    if (b.pcgw) links.pcgamingwiki = b.pcgw.value
    if (b.igdb) links.igdb = b.igdb.value
    if (b.page?.value.startsWith(WIKIPEDIA_PREFIX)) {
      links.wikipedia = decodeURIComponent(b.page.value.slice(WIKIPEDIA_PREFIX.length))
    }
    if (Object.keys(links).length > 0) out.set(key, links)
  }
  for (const key of ambiguous) out.delete(key)
  return out
}

async function lookup(
  keys: string[],
  toQuery: (values: string[]) => string,
  keep: (rows: SparqlBinding[]) => SparqlBinding[] = (rows) => rows,
): Promise<Map<string, GameLinks>> {
  const out = new Map<string, GameLinks>()
  for (let i = 0; i < keys.length; i += CHUNK_SIZE) {
    const bindings = await runSparql(toQuery(keys.slice(i, i + CHUNK_SIZE)))
    for (const [key, links] of collectLinks(keep(bindings))) out.set(key, links)
  }
  return out
}

export async function syncLinks(dataDir: string): Promise<void> {
  const cachePath = join(dataDir, 'metadata/games-meta.json')
  const cache = (await Bun.file(cachePath).json()) as MetadataCacheFile
  const { catalog } = await buildCatalog(dataDir)
  const pending = catalog.games.filter((g) => !g.links && !g.tags.includes('utility'))

  const bySteamId = await lookup(
    [...new Set(pending.flatMap((g) => (g.steamAppId ? [String(g.steamAppId)] : [])))],
    (ids) => `SELECT ?key ?item ?hltb ?pcgw ?igdb ?page WHERE {
      VALUES ?key { ${ids.map((id) => JSON.stringify(id)).join(' ')} }
      ?item wdt:P1733 ?key . ${ID_CLAUSES} }`,
  )
  const withoutAppId = pending.filter((g) => !g.steamAppId)
  const byTitle = await lookup(
    [...new Set(withoutAppId.map((g) => g.titleEn ?? g.title))],
    (titles) => `SELECT ?key ?item ?platform ?hltb ?pcgw ?igdb ?page WHERE {
      VALUES ?label { ${titles.map((t) => `${JSON.stringify(t)}@en ${JSON.stringify(t)}@mul`).join(' ')} }
      ?item rdfs:label ?label; wdt:P31 wd:Q7889; wdt:P400/rdfs:label ?on .
      FILTER(LANG(?on) IN ("en", "mul")) BIND(STR(?on) AS ?platform) BIND(STR(?label) AS ?key) ${ID_CLAUSES} }`,
    (rows) => onOwnedPlatform(rows, withoutAppId),
  )

  let added = 0
  for (const g of pending) {
    const links = g.steamAppId
      ? bySteamId.get(String(g.steamAppId))
      : byTitle.get(g.titleEn ?? g.title)
    if (!links) continue
    cache.games[g.slug] = { ...cache.games[g.slug], links }
    added += 1
  }
  if (added > 0) {
    cache.games = Object.fromEntries(
      Object.entries(cache.games).sort((a, b) => a[0].localeCompare(b[0])),
    )
    await Bun.write(cachePath, `${JSON.stringify(cache, null, 2)}\n`)
  }
  console.log(`linked ${added} of ${pending.length} unlinked games via Wikidata`)
}
