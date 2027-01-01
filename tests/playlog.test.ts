import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { renderGamesCsv } from '../src/extras/csv'
import { isKnownName } from '../src/extras/unknown-games'
import { buildCatalog, withoutUbisoftOverlap } from '../src/lib/catalog'
import {
  available,
  loadModule,
  type MetadataStep,
  parseConfig,
  runAll,
  type Source,
} from '../src/lib/config'
import { startOwnLibrary } from '../src/lib/own-library'
import { scanTextForPii, scrubNote } from '../src/lib/pii'
import {
  extractDateFromTitle,
  extractGameCandidateFromVideoTitle,
  stripEdition,
  toSlug,
} from '../src/lib/slug'
import { readItems, writeItems } from '../src/lib/snapshot'
import { parseIsoDurationSeconds } from '../src/lib/time'
import { validateDataDir } from '../src/lib/validate'
import { toTimeToBeat } from '../src/metadata/completion-times'
import { collectLinks, onOwnedPlatform } from '../src/metadata/links'
import { toLinuxSupport } from '../src/metadata/linux'
import { datePlays } from '../src/sources/amazon-luna'
import { mapRaAwardToStatus } from '../src/sources/retroachievements'
import { parseSteamPublicRecentHtml } from '../src/sources/steam'
import { borrowedApps } from '../src/sources/steam-family'
import { playtimeFromStats } from '../src/sources/ubisoft'
import { keepPlayed } from '../src/sources/xbox-gamepass'
import type { CatalogGame, Platform } from '../src/types'
import { displayActivityGameTitle, displayGameTitle, secondaryGameTitle } from '../src/web/i18n'
import { databaseLinks } from '../src/web/links'
import { knownTime, matchesFilter, progressOf, searchRank, stageOf } from '../src/web/stage'

describe('slug and title parsing', () => {
  test('strips edition suffixes and normalizes slugs', () => {
    expect(stripEdition('Banishers: Ghosts of New Eden - Complete Edition')).toBe(
      'Banishers: Ghosts of New Eden',
    )
    expect(toSlug("Marvel's Guardians of the Galaxy")).toBe('marvels-guardians-of-the-galaxy')
  })

  test('extracts game candidate and date from video titles', () => {
    expect(extractDateFromTitle('Donkey Kong Bananza Pt. 7 2026-11-19')).toBe('2026-11-19')
    expect(extractGameCandidateFromVideoTitle('Donkey Kong Bananza Pt. 7 2026-11-19')).toBe(
      'Donkey Kong Bananza',
    )
    expect(extractGameCandidateFromVideoTitle('Call of Duty: Warzone 2024-05-16')).toBe(
      'Call of Duty: Warzone',
    )
  })

  test('parses Steam public profile recent_game HTML', () => {
    const html = `
      <div class="recent_game">
        <div class="game_name"><a href="https://steamcommunity.com/app/553850">HELLDIVERS™ 2</a></div>
        <div class="game_info_details">3 hrs on record<br>last played on 15 Dec</div>
      </div>
    `
    const parsed = parseSteamPublicRecentHtml(html, new Date('2026-12-31T00:00:00Z'))
    expect(parsed).toEqual([
      { appId: '553850', title: 'HELLDIVERS™ 2', playtimeMinutes: 180, lastPlayedAt: '2026-12-15' },
    ])
  })

  test('parses ISO 8601 durations for PSN and YouTube playtime', () => {
    expect(parseIsoDurationSeconds('PT228H56M33S')).toBe(228 * 3600 + 56 * 60 + 33)
    expect(parseIsoDurationSeconds('PT45M')).toBe(2700)
    expect(parseIsoDurationSeconds('invalid')).toBeUndefined()
  })

  test('maps RetroAchievements awards to completed status', () => {
    expect(mapRaAwardToStatus('beaten-hardcore')).toBe('completed')
    expect(mapRaAwardToStatus('mastered')).toBe('completed')
    expect(mapRaAwardToStatus(null)).toBeUndefined()
  })
})

describe('PII scanner', () => {
  test('flags emails, order IDs, and family-share handles while allowing prices and titles', () => {
    expect(scanTextForPii('test.json', 'user@example.com').map((v) => v.rule)).toContain('email')
    expect(scanTextForPii('test.json', '訂單 1033566857').map((v) => v.rule)).toContain('order-id')
    expect(
      scanTextForPii('test.json', '家庭共享「山洞」，共享者 FooBar').map((v) => v.rule),
    ).toContain('family-share-private')
    expect(scanTextForPii('test.json', 'Borderlands 3 CN¥54.50 Steam-CN')).toEqual([])
  })

  test('scrubs sensitive fragments from notes', () => {
    const cleaned = scrubNote('訂單 1033566857, user@example.com, 家庭共享「山洞」')
    expect(cleaned).not.toContain('1033566857')
    expect(cleaned).not.toContain('user@example.com')
    expect(cleaned).not.toContain('山洞')
  })
})

describe('catalog assembly and validation', () => {
  test('deduplicates cross-platform copies and links YouTube recordings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playlog-test-'))
    try {
      await Bun.write(
        join(dir, 'sources/steam.json'),
        JSON.stringify({
          source: 'steam',
          syncedAt: '2026-12-31T00:00:00Z',
          syncMode: 'ci',
          items: [
            {
              title: 'Hades',
              platform: 'steam',
              account: 'Steam-CN',
              ownership: 'owned',
              externalId: '1145360',
              playtimeMinutes: 120,
            },
          ],
        }),
      )
      await Bun.write(
        join(dir, 'sources/epic.json'),
        JSON.stringify({
          source: 'epic',
          syncedAt: '2026-12-31T00:00:00Z',
          syncMode: 'local-cli',
          items: [
            {
              title: 'Hades - Complete Edition',
              platform: 'epic',
              account: 'Account-A',
              ownership: 'free_claim',
            },
          ],
        }),
      )
      await Bun.write(
        join(dir, 'sources/youtube.json'),
        JSON.stringify({
          channelHandle: '@example',
          channelId: 'UC0000000000000000000000',
          channelTitle: 'Example Channel',
          syncedAt: '2026-12-31T00:00:00Z',
          playlists: [
            {
              id: 'PL1',
              title: 'Hades',
              url: 'https://youtube.com/playlist?list=PL1',
              videoIds: ['vid1'],
            },
          ],
          videos: [
            {
              id: 'vid1',
              title: 'Hades Pt. 1 2026-12-20',
              url: 'https://www.youtube.com/watch?v=vid1',
              kind: 'video',
              durationSec: 3600,
              recordedDate: '2026-12-20',
              playlistIds: ['PL1'],
            },
          ],
        }),
      )

      const validation = await validateDataDir(dir)
      expect(validation.errors).toEqual([])

      const { catalog } = await buildCatalog(dir)
      expect(catalog.games).toHaveLength(1)
      expect(catalog.games[0].copies).toHaveLength(2)
      expect(catalog.games[0].primaryOwnership).toBe('owned')
      expect(catalog.games[0].recordings).toHaveLength(1)
      expect(catalog.games[0].lastPlayedAt).toBeUndefined()
      expect(catalog.games[0].steamAppId).toBe(1145360)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('builds an empty catalog when a fork has no data yet', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'playlog-empty-'))
    try {
      const dir = join(parent, 'data')
      expect((await validateDataDir(dir)).errors).toEqual([])
      const { catalog } = await buildCatalog(dir)
      expect(catalog.games).toEqual([])
      expect(catalog.channel).toBeUndefined()
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  })

  test('expands bundles across platforms and attributes Switch 30s clips', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playlog-bundle-'))
    try {
      await Bun.write(
        join(dir, 'curated/aliases.yaml'),
        `titleMerges: {}\nbundleExpansions:\n  "Assassin's Creed The Rebel Collection":\n    - "Assassin's Creed IV: Black Flag"\n    - "Assassin's Creed Rogue"\nplaylistToGame: {}\nvideoPrefixToGame: {}\nvideoIdToGame: {}\n`,
      )
      await Bun.write(
        join(dir, 'sources/nintendo-switch.json'),
        JSON.stringify({
          source: 'nintendo-switch',
          syncedAt: '2026-12-31T00:00:00Z',
          syncMode: 'ci',
          items: [
            {
              title: "Assassin's Creed The Rebel Collection",
              platform: 'nintendo-switch',
              account: 'Switch-BR',
              ownership: 'owned',
              playtimeMinutes: 120,
            },
          ],
        }),
      )
      await Bun.write(
        join(dir, 'sources/xbox.json'),
        JSON.stringify({
          source: 'xbox',
          syncedAt: '2026-12-31T00:00:00Z',
          syncMode: 'ci',
          items: [
            {
              title: "Assassin's Creed Rogue",
              platform: 'xbox',
              account: 'Account-A',
              ownership: 'subscription',
            },
          ],
        }),
      )
      await Bun.write(
        join(dir, 'sources/youtube.json'),
        JSON.stringify({
          channelHandle: '@example',
          channelId: 'UC0000000000000000000000',
          channelTitle: 'Example Channel',
          syncedAt: '2026-12-31T00:00:00Z',
          playlists: [],
          videos: [
            {
              id: 'clip1',
              title: "Assassin's Creed: Rogue Clip 2022-07-02",
              url: 'https://www.youtube.com/watch?v=clip1',
              kind: 'video',
              privacyStatus: 'unlisted',
              durationSec: 30,
              recordedDate: '2022-07-02',
              playlistIds: [],
            },
          ],
        }),
      )

      const { catalog } = await buildCatalog(dir)
      const rogue = catalog.games.find((g) => g.slug === 'assassins-creed-rogue')
      expect(rogue).toBeDefined()
      expect(rogue?.platforms).toEqual(['nintendo-switch', 'xbox'])
      expect(rogue?.copies).toHaveLength(2)
      expect(catalog.summary.totalPlaytimeMinutes).toBe(120)
      expect(rogue?.recordings[0]?.recordedPlatform).toBe('nintendo-switch')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('bilingual title display', () => {
  test('switches primary and secondary titles cleanly between EN and ZH', () => {
    const game = { title: 'Hades', titleEn: 'Hades', titleZh: '哈迪斯' }
    expect(displayGameTitle(game, 'en')).toBe('Hades')
    expect(displayGameTitle(game, 'zh')).toBe('哈迪斯')
    expect(secondaryGameTitle(game, 'en')).toBe('哈迪斯')
    expect(secondaryGameTitle(game, 'zh')).toBe('Hades')

    const noZh = { title: '3DMark', titleEn: '3DMark' }
    expect(displayGameTitle(noZh, 'zh')).toBe('3DMark')
    expect(secondaryGameTitle(noZh, 'zh')).toBeUndefined()

    expect(
      displayActivityGameTitle(
        {
          date: '2026-12-20',
          kind: 'recording',
          gameTitle: 'Hades',
          gameTitleEn: 'Hades',
          gameTitleZh: '哈迪斯',
          title: 'Hades Pt. 1',
        },
        'zh',
      ),
    ).toBe('哈迪斯')
  })
})

describe('CSV backup exports', () => {
  test('renders Backloggd and Infinite Backlog CSV formats with scope filtering', () => {
    const games = [
      {
        slug: 'hades',
        title: 'Hades',
        titleEn: 'Hades',
        titleZh: '哈迪斯',
        platforms: ['nintendo-switch', 'steam'] as const,
        copies: [
          {
            title: 'Hades',
            platform: 'nintendo-switch' as const,
            account: 'Switch-JP',
            ownership: 'physical' as const,
          },
          {
            title: 'Hades',
            platform: 'steam' as const,
            account: 'Steam-CN',
            ownership: 'owned' as const,
            playtimeMinutes: 120,
          },
        ],
        primaryOwnership: 'physical' as const,
        status: 'completed' as const,
        tags: [],
        playtimeMinutes: 120,
        genres: [],
        recordings: [],
        playlists: [],
        recordingDurationSec: 0,
      },
    ]

    const backloggd = renderGamesCsv(
      games as unknown as Parameters<typeof renderGamesCsv>[0],
      'backloggd',
      'core',
    )
    expect(backloggd).toContain('Name,Platform,Status,Rating,Review,Hours,LastPlayed')
    expect(backloggd).toContain('Hades,Nintendo Switch; PC (Steam),Played,,,2.0,')

    const switchOnly = renderGamesCsv(
      games as unknown as Parameters<typeof renderGamesCsv>[0],
      'infinite-backlog',
      'switch-retro',
    )
    expect(switchOnly).toContain('Hades,哈迪斯,Nintendo Switch,Switch-JP,physical,Completed')
    expect(switchOnly).not.toContain('Steam-CN')
  })

  test('curated copyOverrides replace source ownership without duplicating copies', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playlog-override-'))
    try {
      await mkdir(join(dir, 'sources'), { recursive: true })
      await mkdir(join(dir, 'curated'), { recursive: true })
      await Bun.write(
        join(dir, 'sources/nintendo-switch.json'),
        JSON.stringify({
          source: 'nintendo-switch',
          syncedAt: '2026-01-01T00:00:00Z',
          syncMode: 'ci',
          items: [
            {
              title: 'Donkey Kong Bananza',
              platform: 'nintendo-switch',
              account: 'Switch-JP',
              ownership: 'owned',
            },
          ],
        }),
      )
      await Bun.write(
        join(dir, 'curated/games.yaml'),
        'games:\n  donkey-kong-bananza:\n    copyOverrides:\n      - platform: nintendo-switch\n        ownership: physical\n',
      )
      const { catalog } = await buildCatalog(dir)
      const dk = catalog.games.find((g) => g.slug === 'donkey-kong-bananza')
      expect(dk).toBeDefined()
      expect(dk?.copies.length).toBe(1)
      expect(dk?.primaryOwnership).toBe('physical')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

function makeGame(over: Partial<CatalogGame>): CatalogGame {
  return {
    slug: 'game',
    title: 'Game',
    platforms: [],
    copies: [],
    primaryOwnership: 'owned',
    status: 'backlog',
    tags: [],
    playtimeMinutes: 0,
    genres: [],
    recordings: [],
    playlists: [],
    recordingDurationSec: 0,
    ...over,
  }
}

describe('library browsing', () => {
  const now = new Date(2027, 0, 1)

  test('infers progress from activity unless a status was set by hand', () => {
    expect(stageOf(makeGame({ lastPlayedAt: '2026-12-02' }), now)).toBe('playing')
    expect(stageOf(makeGame({ lastPlayedAt: '2026-12-01' }), now)).toBe('unfinished')
    expect(stageOf(makeGame({ lastPlayedAt: '2026-12-31T12:00:00Z' }), now)).toBe('playing')
    expect(stageOf(makeGame({}), now)).toBe('unplayed')
    expect(stageOf(makeGame({ lastPlayedAt: '2026-12-31', status: 'completed' }), now)).toBe(
      'completed',
    )
    expect(stageOf(makeGame({ playtimeMinutes: 90, tags: ['endless'] }), now)).toBe('endless')
  })

  test('counts a recently filmed game as playing, but not a recent upload', () => {
    const filmed = (isUploadDate: boolean) =>
      makeGame({
        recordings: [
          {
            id: 'v',
            title: 'Game',
            url: '',
            kind: 'video',
            date: '2026-12-17',
            isUploadDate,
            playlistTitles: [],
          },
        ],
      })
    expect(stageOf(filmed(false), now)).toBe('playing')
    expect(stageOf(filmed(true), now)).toBe('unfinished')
  })

  test('reports time left only for games with an ending', () => {
    const game = makeGame({ playtimeMinutes: 300, timeToBeat: { main: 600 } })
    expect(progressOf(game)).toEqual({ mainMinutes: 600, remainingMinutes: 300, ratio: 0.5 })
    expect(progressOf({ ...game, tags: ['endless'] })).toBeUndefined()
  })

  test('falls back to recorded footage when platform playtime is missing or too short', () => {
    const footage = { recordingDurationSec: 36_000 }
    expect(knownTime(makeGame(footage))).toEqual({ minutes: 600, isRecorded: true })
    expect(knownTime(makeGame({ ...footage, playtimeMinutes: 60 })).isRecorded).toBe(true)
    expect(knownTime(makeGame({ ...footage, playtimeMinutes: 590 }))).toEqual({
      minutes: 590,
      isRecorded: false,
    })
  })

  test('searches by Chinese title, initials and across subscriptions', () => {
    const game = makeGame({
      title: 'Grand Theft Auto V',
      titleZh: '侠盗猎车手5',
      platforms: ['xbox'],
      copies: [
        {
          title: 'Grand Theft Auto V',
          platform: 'xbox',
          account: 'Xbox Game Pass',
          ownership: 'subscription',
        },
      ],
    })
    expect(searchRank(game, 'gta')).toBeGreaterThan(0)
    expect(searchRank(game, '猎车手')).toBeGreaterThan(0)
    expect(searchRank(game, 'halo')).toBe(0)
    const filter = {
      holding: 'mine',
      platform: 'all',
      account: 'all',
      linux: 'all',
      query: '',
    } as const
    expect(matchesFilter(game, filter)).toBe(false)
    expect(matchesFilter(game, { ...filter, query: 'gta' })).toBe(true)
  })

  test('links to exact database entries and falls back to search', () => {
    const exact = databaseLinks(makeGame({ steamAppId: 115320, links: { hltb: '7366' } }))
    expect(exact.map((l) => l.url)).toContain('https://howlongtobeat.com/game/7366')
    expect(exact.map((l) => l.url)).toContain('https://steamdb.info/app/115320/')
    expect(databaseLinks(makeGame({}))[0]?.isSearch).toBe(true)
  })
})

describe('database connectors', () => {
  test('drops titles that match more than one Wikidata item', () => {
    const row = (key: string, item: string, hltb: string) => ({
      key: { value: key },
      item: { value: item },
      hltb: { value: hltb },
    })
    const links = collectLinks([
      row('Hades', 'Q1', '1'),
      row('God of War', 'Q2', '2'),
      row('God of War', 'Q3', '3'),
    ])
    expect([...links]).toEqual([['Hades', { hltb: '1' }]])
  })

  test('ignores a same-title game from a platform that is not owned', () => {
    const game = makeGame({ title: 'Amnesia', platforms: ['psp'] })
    const row = (platform: string) => ({
      key: { value: 'Amnesia' },
      item: { value: platform },
      platform: { value: platform },
    })
    const rows = [row('Commodore 64'), row('PlayStation Portable')]
    expect(onOwnedPlatform(rows, [game])).toEqual([row('PlayStation Portable')])
  })

  test('counts Ubisoft sessions once, and EA PC and Xbox console sessions separately', () => {
    const copy = (platform: Platform, playtimeMinutes: number) => ({
      title: 'Titanfall 2',
      platform,
      account: 'A',
      ownership: 'owned' as const,
      playtimeMinutes,
    })
    const [steam, ubisoft] = [copy('steam', 1142), copy('ubisoft', 494)]
    const [ea, xbox, ps] = [copy('ea', 1581), copy('xbox', 499), copy('playstation', 5)]
    expect(withoutUbisoftOverlap([steam, ubisoft, ps])).toEqual([steam, ps])
    expect(withoutUbisoftOverlap([xbox, ubisoft])).toEqual([xbox])
    expect(withoutUbisoftOverlap([ea, xbox])).toEqual([ea, xbox])
  })

  test('keeps Game Pass playtime across syncs and after a title leaves', () => {
    const copy = (title: string, playtimeMinutes?: number) => ({
      title,
      platform: 'xbox' as const,
      account: 'Xbox Game Pass',
      ownership: 'subscription' as const,
      ...(playtimeMinutes ? { playtimeMinutes } : {}),
    })
    const before = [copy('Hi-Fi RUSH', 300), copy('Mixtape', 90), copy('Never Launched')]
    expect(keepPlayed([copy('Hi-Fi RUSH')], before)).toEqual([
      copy('Hi-Fi RUSH', 300),
      { ...copy('Mixtape', 90), note: 'No longer on Game Pass' },
    ])
  })

  test('knows a game by its exact name or an alternative name, not by a near match', () => {
    const results = [{ name: 'Yakuza 0', alternative_names: [{ name: '如龙0' }] }]
    expect(isKnownName('YAKUZA 0', results)).toBe(true)
    expect(isKnownName('如龙0', results)).toBe(true)
    expect(isKnownName('Yakuza', results)).toBe(false)
  })

  test('works out the year of Luna plays from their newest-first order', () => {
    const plays = ['Dec 03', 'Jan 18', 'Jan 18', 'Nov 03'].map((day, i) => ({
      title: `G${i}`,
      day,
    }))
    expect([...datePlays(plays, new Date('2027-01-01T12:00:00Z')).values()]).toEqual([
      '2026-12-03',
      '2026-01-18',
      '2026-01-18',
      '2025-11-03',
    ])
    expect(() => datePlays([{ title: 'G', day: 'Soon' }], new Date())).toThrow('Soon')
  })

  test('reads Ubisoft totals without counting activity timers', () => {
    const stat = (statName: string, value: string) => ({ statName, value, unit: 'Seconds' })
    expect(playtimeFromStats([stat('TotalTimePlayed', '4573.1'), stat('TTPSki', '167')])).toBe(76)
    expect(playtimeFromStats([stat('TimePlayedTotal', '600'), stat('TimePlayedPVP', '300')])).toBe(
      10,
    )
    expect(playtimeFromStats([stat('CoopPlaytime', '600'), stat('SoloPlaytime', '300')])).toBe(15)
    expect(
      playtimeFromStats([stat('PTotalTimePlayed', '600'), stat('PPvETimePlayed', '540')]),
    ).toBe(10)
    expect(playtimeFromStats([stat('Playtime', '')])).toBe(0)
  })

  test('combines Steam and ProtonDB data', () => {
    expect(
      toLinuxSupport(
        { steamos_linux: true, steam_deck_compat_category: 3 },
        { proton: 'gold', reports: 7 },
      ),
    ).toEqual({ native: true, proton: 'gold', reports: 7, deck: 'verified' })
    expect(toLinuxSupport({}, {})).toEqual({})
  })

  test('converts IGDB seconds to minutes', () => {
    expect(toTimeToBeat({ game_id: 1, count: 3, hastily: 36_000 })?.main).toBe(600)
    expect(toTimeToBeat({ game_id: 1, count: 3 })).toBeUndefined()
  })

  test('ignores IGDB times from too few players or in an impossible order', () => {
    expect(toTimeToBeat({ game_id: 1, count: 2, hastily: 36_000 })).toBeUndefined()
    expect(
      toTimeToBeat({ game_id: 1, count: 9, hastily: 36_000, completely: 18_000 }),
    ).toBeUndefined()
  })
})

describe('playlog.yaml', () => {
  test('every module loads and waits only for modules that exist', async () => {
    for (const section of ['sources', 'metadata'] as const) {
      const names = await available(section)
      for (const name of names) {
        const { after } = await loadModule<Source | MetadataStep>(section, name)
        if (after) expect(names).toContain(after)
      }
    }
  })

  test('accepts sections whose lines are all commented out, and rejects unknown names', async () => {
    const config = await parseConfig('sources:\n  # - steam\nmetadata:\nextras:\n  - csv\n')
    expect(config.sources).toEqual([])
    expect(config.disabled.has('steam')).toBe(true)
    expect(config.disabled.has('csv')).toBe(false)
    await expect(parseConfig('sources:\n  - steem\n')).rejects.toThrow('steem')
  })

  test('turning a line off removes only its own data', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playlog-config-'))
    const snapshot = (source: string, items: object[]) =>
      Bun.write(
        join(dir, `sources/${source}.json`),
        JSON.stringify({ source, syncedAt: '2027-01-01T00:00:00Z', syncMode: 'ci', items }),
      )
    const steam = { platform: 'steam', account: 'A', ownership: 'owned' }
    try {
      await snapshot('steam', [
        { ...steam, title: 'Hades' },
        { ...steam, title: 'Borrowed', ownership: 'family_shared' },
      ])
      await snapshot('gog', [{ ...steam, title: 'Witcher', platform: 'gog' }])
      await snapshot('local-archive', [{ ...steam, title: 'Old Disc', platform: 'ps1' }])
      const titles = async (sources: string) => {
        const { catalog } = await buildCatalog(dir, await parseConfig(`sources: [${sources}]`))
        return catalog.games.map((g) => g.title).sort()
      }
      expect(await titles('steam, steam-family, gog')).toEqual([
        'Borrowed',
        'Hades',
        'Old Disc',
        'Witcher',
      ])
      expect(await titles('steam, gog')).toEqual(['Hades', 'Old Disc', 'Witcher'])
      expect(await titles('gog')).toEqual(['Old Disc', 'Witcher'])
      expect(await titles('')).toEqual(['Old Disc'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('runs in order, continues after a failure, and ignores a dependency that is off', async () => {
    const order: string[] = []
    const module = (name: string, after?: string, needs: string[] = []): [string, Source] => [
      name,
      {
        needs,
        after,
        sync: async () => {
          await Bun.sleep(name === 'first' ? 10 : 0)
          order.push(name)
          if (name === 'first') throw new Error('expected by the test')
        },
      },
    ]
    const failed = await runAll(
      new Map([
        module('second', 'first'),
        module('first'),
        module('alone', 'turned-off'),
        module('no-secrets', undefined, ['PLAYLOG_TEST_UNSET or PLAYLOG_TEST_UNSET_2']),
      ]),
      (m) => m.sync(''),
    )
    expect(order).toEqual(['alone', 'first', 'second'])
    expect(failed).toEqual(['first'])
  })
})

test('a snapshot lists a game before its sequels and editions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'playlog-order-'))
  const copy = { platform: 'steam', account: 'A', ownership: 'owned' } as const
  try {
    await writeItems(dir, 'steam', [
      { ...copy, title: 'Hades II', externalId: '2' },
      { ...copy, title: 'Hades', externalId: '1' },
    ])
    expect((await readItems(dir, 'steam')).map((i) => i.title)).toEqual(['Hades', 'Hades II'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a game this account also owns is not borrowed', () => {
  const apps = [
    { appid: 1, owner_steamids: ['me', 'sibling'] },
    { appid: 2, owner_steamids: ['sibling'] },
    { appid: 3, owner_steamids: ['me'] },
  ]
  expect(borrowedApps(apps, 'me').map((a) => a.appid)).toEqual([2])
})

test('a copied library is deleted once, only in a copy, and only when allowed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'playlog-own-'))
  const file = join(dir, 'sources/steam.json')
  const copied = () => Promise.resolve(true)
  try {
    await Bun.write(file, '{}')
    await startOwnLibrary(
      dir,
      () => Promise.resolve(false),
      () => true,
    )
    expect(existsSync(file)).toBe(true)
    await expect(startOwnLibrary(dir, copied, () => false)).rejects.toThrow('Nothing was deleted')
    expect(existsSync(file)).toBe(true)
    await startOwnLibrary(dir, copied, () => true)
    expect(existsSync(file)).toBe(false)
    await Bun.write(file, '{}')
    await startOwnLibrary(dir, copied, () => true)
    expect(existsSync(file)).toBe(true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
