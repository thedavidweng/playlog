import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import {
  type AliasesFile,
  type Catalog,
  type CatalogActivityItem,
  type CatalogGame,
  type CatalogPlaylist,
  type CatalogRecording,
  type CuratedGamesFile,
  type DiaryFile,
  type MetadataCacheFile,
  type Ownership,
  OWNERSHIPS,
  type Platform,
  PLATFORMS,
  type PlayStatus,
  type SourceCopy,
  type SourceSnapshot,
  type SourceStatusSummary,
  type YouTubeSnapshot,
} from '../types'
import type { Config } from './config'
import {
  cleanTitle,
  extractGameCandidateFromVideoTitle,
  normalizeKey,
  stripEdition,
  stripPlaylistSuffix,
  toSlug,
} from './slug'
import { laterDay } from './time'

const OWNERSHIP_PRIORITY: Record<Ownership, number> = {
  physical: 1,
  owned: 2,
  game_key_card: 3,
  dumped: 4,
  free_claim: 5,
  family_shared: 6,
  subscription: 7,
  recorded_only: 8,
}

const CORE_OWNERSHIPS = new Set<Ownership>(['owned', 'physical', 'game_key_card', 'dumped'])

export function steamLibraryCoverUrl(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`
}

export function steamHeaderUrl(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`
}

export async function readOptionalYaml<T>(path: string, fallback: T): Promise<T> {
  const file = Bun.file(path)
  if (!(await file.exists())) return fallback
  const text = await file.text()
  const parsed = Bun.YAML.parse(text) as T | null
  return parsed ?? fallback
}

async function readOptionalJson<T>(path: string, fallback: T): Promise<T> {
  const file = Bun.file(path)
  if (!(await file.exists())) return fallback
  return (await file.json()) as T
}

export function readMetadata(dataDir: string): Promise<MetadataCacheFile> {
  return readOptionalJson(join(dataDir, 'metadata/games-meta.json'), { updatedAt: '', games: {} })
}

function choosePrimaryOwnership(copies: SourceCopy[]): Ownership {
  let best: Ownership = 'subscription'
  for (const copy of copies) {
    if (OWNERSHIP_PRIORITY[copy.ownership] < OWNERSHIP_PRIORITY[best]) {
      best = copy.ownership
    }
  }
  return best
}

function minDate(a?: string, b?: string): string | undefined {
  if (!a) return b
  if (!b) return a
  return a <= b ? a : b
}

interface GameAccumulator {
  slug: string
  title: string
  copies: SourceCopy[]
  recordings: CatalogRecording[]
  playlists: Map<string, CatalogPlaylist>
  steamAppId?: number
}

export interface BuildCatalogResult {
  catalog: Catalog
  unmatchedVideos: Array<{ id: string; title: string; candidate: string; playlists: string[] }>
}

function sumPlaytime(copies: SourceCopy[]): number {
  return copies.reduce((sum, c) => sum + (c.playtimeMinutes ?? 0), 0)
}

// Ubisoft times each account's sessions on every store and console, so Steam, Epic and Xbox time is
// already part of its total. Only the larger side counts. EA App times PC only.
export function withoutUbisoftOverlap(copies: SourceCopy[]): SourceCopy[] {
  const ubisoft = copies.filter((c) => c.platform === 'ubisoft')
  const others = copies.filter((c) => ['steam', 'epic', 'xbox'].includes(c.platform))
  if (sumPlaytime(ubisoft) === 0 || sumPlaytime(others) === 0) return copies
  const smaller = sumPlaytime(ubisoft) > sumPlaytime(others) ? others : ubisoft
  return copies.filter((c) => !smaller.includes(c))
}

export async function buildCatalog(
  dataDir: string,
  config?: Config,
  cache?: MetadataCacheFile,
): Promise<BuildCatalogResult> {
  const isOn = (name: string) => !config?.disabled.has(name)
  const sourcesDir = join(dataDir, 'sources')
  const curated = await readOptionalYaml<CuratedGamesFile>(join(dataDir, 'curated/games.yaml'), {
    games: {},
  })
  const aliases = await readOptionalYaml<AliasesFile>(join(dataDir, 'curated/aliases.yaml'), {
    titleMerges: {},
    playlistToGame: {},
    videoPrefixToGame: {},
    videoIdToGame: {},
  })
  const diary = await readOptionalYaml<DiaryFile>(join(dataDir, 'curated/diary.yaml'), {
    entries: [],
  })
  const metaCache = cache ?? (await readMetadata(dataDir))

  const titleMergeIndex = new Map<string, string>()
  for (const [variant, canonical] of Object.entries(aliases.titleMerges ?? {})) {
    titleMergeIndex.set(normalizeKey(variant), canonical)
  }

  const sourceSummaries: SourceStatusSummary[] = []
  const allCopies: SourceCopy[] = []
  let youtube: YouTubeSnapshot | null = null

  let sourceFiles: string[]
  try {
    sourceFiles = (await readdir(sourcesDir)).filter((f) => f.endsWith('.json')).sort()
  } catch {
    sourceFiles = []
  }

  for (const filename of sourceFiles) {
    if (!isOn(filename.replace('.json', ''))) continue
    const full = join(sourcesDir, filename)
    const raw = (await Bun.file(full).json()) as SourceSnapshot | YouTubeSnapshot
    if ('channelId' in raw) {
      youtube = raw
      sourceSummaries.push({
        source: 'youtube',
        syncedAt: raw.syncedAt,
        syncMode: 'ci',
        itemCount: raw.videos.length,
      })
      continue
    }
    const items = raw.items.filter((i) => i.ownership !== 'family_shared' || isOn('steam-family'))
    sourceSummaries.push({
      source: raw.source,
      syncedAt: raw.syncedAt,
      syncMode: raw.syncMode,
      itemCount: items.length,
    })
    allCopies.push(...items)
  }

  for (const entry of Object.values(curated.games ?? {})) {
    if (entry.manualCopies) {
      allCopies.push(...entry.manualCopies)
    }
  }

  const byNormKey = new Map<string, GameAccumulator>()
  const bySlug = new Map<string, GameAccumulator>()

  function resolveCanonical(rawTitle: string): { key: string; displayTitle: string; slug: string } {
    const cleaned = cleanTitle(rawTitle)
    const directMerge = titleMergeIndex.get(normalizeKey(cleaned))
    const baseTitle = directMerge ?? stripEdition(cleaned)
    const mergeAfterStrip = titleMergeIndex.get(normalizeKey(baseTitle))
    const finalTitle = mergeAfterStrip ?? baseTitle
    const key = normalizeKey(finalTitle)
    return { key, displayTitle: finalTitle, slug: toSlug(finalTitle) }
  }

  function ensureGame(rawTitle: string, forcedSlug?: string): GameAccumulator {
    if (forcedSlug) {
      const existing = bySlug.get(forcedSlug)
      if (existing) return existing
      const title = cleanTitle(rawTitle)
      const acc: GameAccumulator = {
        slug: forcedSlug,
        title,
        copies: [],
        recordings: [],
        playlists: new Map(),
      }
      bySlug.set(forcedSlug, acc)
      byNormKey.set(normalizeKey(title), acc)
      return acc
    }
    const { key, displayTitle, slug } = resolveCanonical(rawTitle)
    const existing = byNormKey.get(key) ?? bySlug.get(slug)
    if (existing) {
      if (displayTitle.length < existing.title.length && displayTitle.length >= 3) {
        existing.title = displayTitle
      }
      return existing
    }
    let uniqueSlug = slug
    if (bySlug.has(uniqueSlug)) {
      let suffix = 2
      while (bySlug.has(`${uniqueSlug}-${suffix}`)) suffix += 1
      uniqueSlug = `${uniqueSlug}-${suffix}`
    }
    const acc: GameAccumulator = {
      slug: uniqueSlug,
      title: displayTitle,
      copies: [],
      recordings: [],
      playlists: new Map(),
    }
    byNormKey.set(key, acc)
    bySlug.set(uniqueSlug, acc)
    return acc
  }

  for (const [slug, entry] of Object.entries(curated.games ?? {})) {
    if (entry.title) {
      ensureGame(entry.title, slug)
    }
  }

  const bundleExpansionIndex = new Map<string, string[]>()
  for (const [bundleTitle, targets] of Object.entries(aliases.bundleExpansions ?? {})) {
    bundleExpansionIndex.set(normalizeKey(bundleTitle), targets)
  }

  for (const copy of allCopies) {
    const cleanNorm = normalizeKey(cleanTitle(copy.title))
    const expandedTargets = bundleExpansionIndex.get(cleanNorm)
    if (expandedTargets && expandedTargets.length > 0) {
      for (const targetTitle of expandedTargets) {
        const acc = ensureGame(targetTitle)
        const isSelf = normalizeKey(targetTitle) === cleanNorm
        acc.copies.push(
          isSelf
            ? copy
            : {
                ...copy,
                bundleTitle: copy.title,
                note: copy.note ? `${copy.note} (via ${copy.title})` : `Via ${copy.title}`,
              },
        )
        if (
          isSelf &&
          copy.platform === 'steam' &&
          copy.externalId &&
          /^\d+$/.test(copy.externalId)
        ) {
          acc.steamAppId ??= Number(copy.externalId)
        }
      }
      continue
    }
    const acc = ensureGame(copy.title)
    acc.copies.push(copy)
    if (copy.platform === 'steam' && copy.externalId && /^\d+$/.test(copy.externalId)) {
      acc.steamAppId ??= Number(copy.externalId)
    }
  }

  const unmatchedVideos: Array<{
    id: string
    title: string
    candidate: string
    playlists: string[]
  }> = []
  let matchedRecordings = 0
  let totalRecordingDurationSec = 0
  const activity: CatalogActivityItem[] = []

  if (youtube) {
    const playlistById = new Map(youtube.playlists.map((p) => [p.id, p]))
    const playlistOverride = new Map<string, string | null>()
    for (const [k, v] of Object.entries(aliases.playlistToGame ?? {})) {
      playlistOverride.set(normalizeKey(k), v)
    }
    const prefixRules = Object.entries(aliases.videoPrefixToGame ?? {}).sort(
      (a, b) => b[0].length - a[0].length,
    )

    function matchByKey(candidate: string): GameAccumulator | undefined {
      const k = normalizeKey(candidate)
      if (!k) return undefined
      const merged = titleMergeIndex.get(k)
      if (merged) {
        return byNormKey.get(normalizeKey(merged)) ?? bySlug.get(toSlug(merged))
      }
      return byNormKey.get(k) ?? bySlug.get(toSlug(candidate))
    }

    for (const video of youtube.videos) {
      totalRecordingDurationSec += video.durationSec ?? 0
      const plTitles = video.playlistIds
        .map((id) => playlistById.get(id)?.title)
        .filter((t): t is string => Boolean(t))

      let targetSlug: string | null | undefined = aliases.videoIdToGame?.[video.id]

      if (targetSlug === undefined) {
        for (const plTitle of plTitles) {
          const override = playlistOverride.get(normalizeKey(plTitle))
          if (override !== undefined) {
            targetSlug = override
            break
          }
          const stripped = stripPlaylistSuffix(plTitle)
          const matched = matchByKey(stripped)
          if (matched) {
            targetSlug = matched.slug
            break
          }
        }
      }

      const candidate = extractGameCandidateFromVideoTitle(video.title)

      if (targetSlug === undefined) {
        const lowerTitle = cleanTitle(video.title).toLowerCase()
        for (const [prefix, mapped] of prefixRules) {
          if (lowerTitle.startsWith(prefix.toLowerCase())) {
            targetSlug = mapped
            break
          }
        }
      }

      if (targetSlug === undefined) {
        const direct = matchByKey(candidate)
        if (direct) {
          targetSlug = direct.slug
        }
      }

      const date = video.recordedDate ?? video.publishedAt?.slice(0, 10)
      const isUploadDate = !video.recordedDate
      if (targetSlug === null) {
        continue
      }

      let targetAcc = targetSlug ? bySlug.get(targetSlug) : undefined
      if (!targetAcc && targetSlug) {
        const displayName =
          curated.games?.[targetSlug]?.title ??
          (plTitles[0] ? stripPlaylistSuffix(plTitles[0]) : candidate || video.title)
        targetAcc = ensureGame(displayName, targetSlug)
      }

      if (!targetAcc) {
        const inferredTitle = plTitles[0] ? stripPlaylistSuffix(plTitles[0]) : candidate
        if (inferredTitle && inferredTitle.length >= 2) {
          targetAcc = ensureGame(inferredTitle)
        }
      }

      if (targetAcc) {
        matchedRecordings += 1
        const isSwitchClip =
          video.durationSec !== undefined &&
          video.durationSec > 0 &&
          video.durationSec <= 35 &&
          !/#twitch|#shorts/i.test(video.title) &&
          (/\bclip\b/i.test(video.title) || /\b20\d{2}-\d{2}-\d{2}(?:\s+#\d+)?$/.test(video.title))
        const recordedPlatform: Platform | undefined = isSwitchClip ? 'nintendo-switch' : undefined
        targetAcc.recordings.push({
          id: video.id,
          title: video.title,
          url: video.url,
          kind: video.kind,
          privacyStatus: video.privacyStatus,
          recordedPlatform,
          durationSec: video.durationSec,
          date,
          isUploadDate,
          playlistTitles: plTitles,
        })
        for (const pid of video.playlistIds) {
          const pl = playlistById.get(pid)
          if (!pl) continue
          const existingPl = targetAcc.playlists.get(pl.id)
          if (existingPl) {
            existingPl.videoCount += 1
          } else {
            targetAcc.playlists.set(pl.id, {
              id: pl.id,
              title: pl.title,
              url: pl.url,
              videoCount: 1,
            })
          }
        }
        if (date) {
          activity.push({
            date,
            isUploadDate,
            kind: 'recording',
            slug: targetAcc.slug,
            gameTitle: targetAcc.title,
            title: video.title,
            url: video.url,
            privacyStatus: video.privacyStatus,
            recordedPlatform,
            durationSec: video.durationSec,
          })
        }
      } else {
        unmatchedVideos.push({
          id: video.id,
          title: video.title,
          candidate,
          playlists: plTitles,
        })
        if (date) {
          activity.push({
            date,
            isUploadDate,
            kind: 'recording',
            gameTitle: candidate || video.title,
            title: video.title,
            url: video.url,
            durationSec: video.durationSec,
          })
        }
      }
    }
  }

  for (const entry of diary.entries ?? []) {
    const acc = bySlug.get(entry.slug)
    activity.push({
      date: entry.date,
      kind: entry.event,
      slug: entry.slug,
      gameTitle: acc?.title ?? entry.slug,
      title: entry.note ?? `${entry.event} ${acc?.title ?? entry.slug}`,
      note: entry.note,
      rating: entry.rating,
      url: entry.videoId ? `https://www.youtube.com/watch?v=${entry.videoId}` : undefined,
    })
  }

  const platformCounts = Object.fromEntries(PLATFORMS.map((p) => [p, 0])) as Record<
    Platform,
    number
  >
  const ownershipCounts = Object.fromEntries(OWNERSHIPS.map((o) => [o, 0])) as Record<
    Ownership,
    number
  >

  const games: CatalogGame[] = []
  let totalPlaytimeMinutes = 0
  const countedCopies = new Set<string>()
  let playingCount = 0
  let completedCount = 0
  let coreGames = 0

  for (const acc of bySlug.values()) {
    const curatedEntry = curated.games?.[acc.slug]
    if (curatedEntry?.copyOverrides?.length) {
      for (const override of curatedEntry.copyOverrides) {
        for (const copy of acc.copies) {
          if (copy.platform !== override.platform) continue
          if (override.account && copy.account !== override.account) continue
          if (override.ownership) copy.ownership = override.ownership
          if (override.note !== undefined) copy.note = override.note
        }
      }
    }
    const meta = metaCache.games?.[acc.slug]
    const steamAppId = acc.steamAppId ?? meta?.steamAppId
    const platforms = Array.from(
      new Set([
        ...acc.copies.map((c) => c.platform),
        ...acc.recordings.map((r) => r.recordedPlatform).filter((p): p is Platform => Boolean(p)),
      ]),
    ).sort()
    for (const p of platforms) platformCounts[p] += 1

    const primaryOwnership =
      acc.copies.length > 0 ? choosePrimaryOwnership(acc.copies) : 'recorded_only'
    ownershipCounts[primaryOwnership] += 1

    const timedCopies = withoutUbisoftOverlap(acc.copies)
    const playtimeMinutes = sumPlaytime(timedCopies)
    if (!curatedEntry?.tags?.includes('utility')) {
      for (const c of timedCopies) {
        const copyKey = `${c.platform}:${c.account}:${c.externalId ?? c.title}`
        if (countedCopies.has(copyKey)) continue
        countedCopies.add(copyKey)
        totalPlaytimeMinutes += c.playtimeMinutes ?? 0
      }
    }

    let lastPlayedAt: string | undefined
    let acquiredAt: string | undefined
    let statusHint: PlayStatus | undefined
    for (const c of acc.copies) {
      lastPlayedAt = laterDay(lastPlayedAt, c.lastPlayedAt)
      acquiredAt = minDate(acquiredAt, c.acquiredAt)
      if (c.statusHint === 'playing') statusHint = 'playing'
      else if (c.statusHint === 'completed' && statusHint !== 'playing') statusHint = 'completed'
    }

    const recordings = [...acc.recordings].sort((a, b) =>
      (b.date ?? '').localeCompare(a.date ?? ''),
    )
    const recordingDurationSec = recordings.reduce((s, r) => s + (r.durationSec ?? 0), 0)

    const status: PlayStatus = curatedEntry?.status ?? statusHint ?? 'backlog'
    if (status === 'playing') playingCount += 1
    if (status === 'completed') completedCount += 1

    const isCore =
      CORE_OWNERSHIPS.has(primaryOwnership) ||
      status === 'playing' ||
      status === 'completed' ||
      playtimeMinutes > 0 ||
      recordings.length > 0
    if (isCore) coreGames += 1

    const copyCoverUrl = acc.copies.find((c) => c.coverUrl)?.coverUrl
    const coverUrl =
      meta?.coverUrl ?? copyCoverUrl ?? (steamAppId ? steamLibraryCoverUrl(steamAppId) : undefined)
    const headerUrl = meta?.headerUrl ?? (steamAppId ? steamHeaderUrl(steamAppId) : undefined)

    games.push({
      slug: acc.slug,
      title: curatedEntry?.title ?? acc.title,
      titleEn: curatedEntry?.titleEn ?? meta?.titleEn,
      titleZh: curatedEntry?.titleZh ?? meta?.titleZh,
      platforms,
      copies: acc.copies.sort((a, b) =>
        `${a.platform}:${a.account}`.localeCompare(`${b.platform}:${b.account}`),
      ),
      primaryOwnership,
      status,
      rating: curatedEntry?.rating,
      review: curatedEntry?.review,
      tags: curatedEntry?.tags ?? [],
      completedAt: curatedEntry?.completedAt,
      playtimeMinutes,
      // Platform data only: a video date says when something was filmed or uploaded, not last played.
      lastPlayedAt,
      acquiredAt,
      steamAppId,
      coverUrl,
      headerUrl,
      releaseYear: meta?.releaseYear,
      links: isOn('links') ? meta?.links : undefined,
      timeToBeat: isOn('completion-times') ? meta?.timeToBeat : undefined,
      linux: isOn('linux') ? meta?.linux : undefined,
      genres: meta?.genres ?? [],
      recordings,
      playlists: Array.from(acc.playlists.values()).sort((a, b) => b.videoCount - a.videoCount),
      recordingDurationSec,
    })
  }

  games.sort((a, b) => {
    const score = (g: CatalogGame): number => {
      if (g.status === 'playing') return 4
      if (g.recordings.length > 0) return 3
      if (g.playtimeMinutes > 0) return 2
      if (CORE_OWNERSHIPS.has(g.primaryOwnership)) return 1
      return 0
    }
    const diff = score(b) - score(a)
    if (diff !== 0) return diff
    if (b.playtimeMinutes !== a.playtimeMinutes) return b.playtimeMinutes - a.playtimeMinutes
    if (b.recordings.length !== a.recordings.length)
      return b.recordings.length - a.recordings.length
    return a.title.localeCompare(b.title)
  })

  const gameLookup = new Map(games.map((g) => [g.slug, g]))
  for (const item of activity) {
    if (!item.slug) continue
    const g = gameLookup.get(item.slug)
    if (!g) continue
    item.gameTitle = g.title
    item.gameTitleEn = g.titleEn
    item.gameTitleZh = g.titleZh
  }

  activity.sort((a, b) => b.date.localeCompare(a.date))

  const catalog: Catalog = {
    generatedAt: new Date().toISOString(),
    hasCsv: isOn('csv'),
    channel: youtube
      ? {
          handle: youtube.channelHandle,
          id: youtube.channelId,
          title: youtube.channelTitle,
          url: `https://www.youtube.com/channel/${youtube.channelId}`,
        }
      : undefined,
    summary: {
      uniqueGames: games.length,
      totalCopies: allCopies.length,
      coreGames,
      playingCount,
      completedCount,
      totalPlaytimeMinutes,
      totalRecordings: youtube?.videos.length ?? 0,
      matchedRecordings,
      totalRecordingDurationSec,
      platformCounts,
      ownershipCounts,
    },
    sources: sourceSummaries,
    games,
    activity,
    unmatchedVideoCount: unmatchedVideos.length,
  }

  return { catalog, unmatchedVideos }
}
