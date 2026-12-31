import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { renderGamesCsv } from '../src/cli/export-csv'
import { mapRaAwardToStatus } from '../src/cli/sync-retroachievements'
import { parseSteamPublicRecentHtml } from '../src/cli/sync-steam'
import { generateSteamGuardCode } from '../src/cli/sync-steam-family'
import { parseIsoDurationSeconds } from '../src/lib/bws'
import { buildCatalog } from '../src/lib/catalog'
import { scanTextForPii, scrubNote } from '../src/lib/pii'
import {
  extractDateFromTitle,
  extractGameCandidateFromVideoTitle,
  stripEdition,
  toSlug,
} from '../src/lib/slug'
import { validateDataDir } from '../src/lib/validate'
import { displayActivityGameTitle, displayGameTitle, secondaryGameTitle } from '../src/web/i18n'

describe('slug and title parsing', () => {
  test('strips edition suffixes and normalizes slugs', () => {
    expect(stripEdition('Banishers: Ghosts of New Eden - Complete Edition')).toBe(
      'Banishers: Ghosts of New Eden',
    )
    expect(toSlug("Marvel's Guardians of the Galaxy")).toBe('marvels-guardians-of-the-galaxy')
  })

  test('extracts game candidate and date from ChannelGWD video titles', () => {
    expect(extractDateFromTitle('Donkey Kong Bananza Pt. 7 2026-11-19')).toBe('2026-11-19')
    expect(extractGameCandidateFromVideoTitle('Donkey Kong Bananza Pt. 7 2026-11-19')).toBe(
      'Donkey Kong Bananza',
    )
    expect(
      extractGameCandidateFromVideoTitle('Call of Duty: Modern Warfare 4 DMZ 2026-12-21'),
    ).toBe('Call of Duty: Modern Warfare 4')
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

  test('generates deterministic 5-character Steam Guard codes from Base32 / steam:// URI', () => {
    const code = generateSteamGuardCode('steam://JBSWY3DPEHPK3PXP', 1_700_000_000_000)
    expect(code).toMatch(/^[23456789BCDFGHJKMNPQRTVWXY]{5}$/)
    expect(
      generateSteamGuardCode('otpauth://totp/Steam?secret=JBSWY3DPEHPK3PXP', 1_700_000_000_000),
    ).toBe(code)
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
              account: 'David-Main',
              ownership: 'free_claim',
            },
          ],
        }),
      )
      await Bun.write(
        join(dir, 'sources/youtube-gwd.json'),
        JSON.stringify({
          channelHandle: '@ChannelGWD',
          channelId: 'UCWbqCQfRhgs9BGisiivpLsw',
          channelTitle: 'Gaming with David',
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
      expect(catalog.games[0].steamAppId).toBe(1145360)
    } finally {
      await rm(dir, { recursive: true, force: true })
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
          syncMode: 'notion-migration',
          items: [
            {
              title: "Assassin's Creed The Rebel Collection",
              platform: 'nintendo-switch',
              account: 'Switch-BR',
              ownership: 'owned',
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
              account: 'David-Main',
              ownership: 'subscription',
            },
          ],
        }),
      )
      await Bun.write(
        join(dir, 'sources/youtube-gwd.json'),
        JSON.stringify({
          channelHandle: '@ChannelGWD',
          channelId: 'UCWbqCQfRhgs9BGisiivpLsw',
          channelTitle: 'Gaming with David',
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
