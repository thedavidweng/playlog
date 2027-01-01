import type {
  Catalog,
  CatalogActivityItem,
  CatalogGame,
  LinuxSupport,
  Ownership,
  Platform,
  SourceCopy,
} from '../types'
import { DECK_MARKS, LINUX, PROTONDB } from './brands'
import {
  escapeHtml as esc,
  formatDay,
  formatDurationSec,
  formatHours,
  formatMonth,
  ytThumbUrl,
} from './format'
import {
  type Copy,
  DECK_LABELS,
  displayActivityGameTitle,
  displayGameTitle,
  type Lang,
  OWNERSHIP_LABELS,
  PLATFORM_LABELS,
  PROTON_LABELS,
  PROTON_TIERS,
  secondaryGameTitle,
  STAGE_LABELS,
  SYNC_MODE_LABELS,
  UI_COPY,
} from './i18n'
import { coverThumbUrl, databaseLinks } from './links'
import {
  type Holding,
  isOwningCopy,
  isStarted,
  knownTime,
  lastRecordedDay,
  matchesFilter,
  type Progress,
  progressOf,
  RECENT_DAYS,
  searchRank,
  type Stage,
  stageOf,
  STAGES,
} from './stage'

export type Tab = 'playing' | 'library' | 'recordings' | 'sources'
export const SORT_KEYS = ['recent', 'playtime', 'shortest', 'recordings', 'title'] as const
export type SortKey = (typeof SORT_KEYS)[number]

export interface LibraryState {
  query: string
  stage: Stage | 'all'
  platform: Platform | 'all'
  holding: Holding
  account: string
  linux: 'all' | 'runs'
  sort: SortKey
}

export const DEFAULT_LIBRARY: LibraryState = {
  query: '',
  stage: 'all',
  platform: 'all',
  holding: 'mine',
  account: 'all',
  linux: 'all',
  sort: 'recent',
}

export interface ViewContext {
  catalog: Catalog
  lang: Lang
  now: Date
  library: LibraryState
  layout: 'grid' | 'list'
  limit: number
  recordingQuery: string
}

const SOURCE_LABELS: Record<string, string> = {
  exophase: 'Exophase',
  'local-archive': 'Console archive',
  retroachievements: 'RetroAchievements',
  'xbox-gamepass': 'Xbox Game Pass',
  youtube: 'YouTube',
}

const MAIN_STAGES: Stage[] = ['playing', 'unfinished', 'unplayed', 'completed']

const svg = (body: string) =>
  `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

export const ICONS = {
  playing: svg(
    '<path d="M6 5.5h8a4 4 0 0 1 4 4v2.8a2.2 2.2 0 0 1-4 1.2l-.9-1.2H6.900L6 13.500a2.200 2.200 0 0 1-4-1.200V9.500a4 4 0 0 1 4-4Z"/><path d="M6.800 7.700v2.600M5.500 9h2.600M13.200 9h.01"/>',
  ),
  library: svg('<path d="M3 3.500v13M7 3.500v13M10.800 4.200l1.900-.5 3.800 12.300-1.900.5z"/>'),
  recordings: svg(
    '<rect x="2" y="4.500" width="16" height="11" rx="2.500"/><path d="m8.500 7.800 3.700 2.200-3.700 2.200z"/>',
  ),
  search: svg('<circle cx="9" cy="9" r="5.500"/><path d="m13.200 13.200 3.800 3.800"/>'),
  theme: svg(
    '<circle cx="10" cy="10" r="6.800"/><path d="M10 3.200a6.800 6.800 0 0 1 0 13.600z" fill="currentColor"/>',
  ),
  close: svg('<path d="m5 5 10 10M15 5 5 15"/>'),
  grid: svg(
    '<rect x="3" y="3" width="5.500" height="6"/><rect x="11.500" y="3" width="5.500" height="6"/><rect x="3" y="12" width="5.500" height="5"/><rect x="11.500" y="12" width="5.500" height="5"/>',
  ),
  list: svg('<path d="M3 5h14M3 10h14M3 15h14"/>'),
}

const joinList = (items: Iterable<string>, lang: Lang) =>
  [...items].filter(Boolean).join(lang === 'zh' ? '，' : ', ')

const external = (href: string, body: string, cls = '') =>
  `<a${cls ? ` class="${cls}"` : ''} href="${esc(href)}" target="_blank" rel="noopener">${body}</a>`

export function gameHref(slug: string): string {
  return `#library?game=${encodeURIComponent(slug)}`
}

function gameLink(slug: string, body: string, cls: string): string {
  return `<a class="${cls}" href="${esc(gameHref(slug))}" data-game="${esc(slug)}">${body}</a>`
}

function cover(game: CatalogGame, lang: Lang, eager = false): string {
  const title = displayGameTitle(game, lang)
  const video = game.recordings[0]
  const sources = [
    game.coverUrl && coverThumbUrl(game.coverUrl),
    game.coverUrl,
    game.headerUrl,
    video && ytThumbUrl(video.id),
  ].filter((u): u is string => Boolean(u))
  const [first, ...rest] = [...new Set(sources)]
  const img = first
    ? `<img src="${esc(first)}" data-next="${esc(rest.join(' '))}" alt="" ${eager ? '' : 'loading="lazy"'} decoding="async" />`
    : ''
  return `<span class="cover"><span class="cover-title" aria-hidden="true">${esc(title)}</span>${img}</span>`
}

function platformSummary(game: CatalogGame, lang: Lang): string {
  const names = PLATFORM_LABELS[lang]
  const copy = UI_COPY[lang]
  const owned = new Set(game.copies.filter(isOwningCopy).map((c) => names[c.platform]))
  if (owned.size > 0) return joinList(owned, lang)
  const other = new Set(
    game.copies.map((c) =>
      c.ownership === 'family_shared'
        ? copy.familyOn(names[c.platform])
        : copy.subscriptionOn(names[c.platform]),
    ),
  )
  return other.size > 0
    ? joinList(other, lang)
    : joinList(
        game.platforms.map((p) => names[p]),
        lang,
      ) || OWNERSHIP_LABELS[lang].recorded_only
}

function timeLabel(game: CatalogGame, lang: Lang): string {
  const { minutes, isRecorded } = knownTime(game)
  if (minutes === 0) return ''
  const hours = formatHours(minutes, lang)
  return isRecorded ? UI_COPY[lang].hoursRecorded(hours) : hours
}

function remainingLabel(game: CatalogGame, progress: Progress, lang: Lang): string {
  const copy = UI_COPY[lang]
  const main = formatHours(progress.mainMinutes, lang)
  if (progress.remainingMinutes === 0) return copy.mainPassed(main)
  const left = knownTime(game).isRecorded ? copy.mainAtMost : copy.mainLeft
  return left(main, formatHours(progress.remainingMinutes, lang))
}

function progressMarkup(game: CatalogGame, lang: Lang): string {
  const progress = progressOf(game)
  if (!progress) return ''
  const copy = UI_COPY[lang]
  const main = formatHours(progress.mainMinutes, lang)
  if (knownTime(game).minutes === 0) return `<p class="muted num">${esc(copy.mainOnly(main))}</p>`
  const text =
    progress.remainingMinutes > 0 ? remainingLabel(game, progress, lang) : copy.mainPassed(main)
  const percent = Math.round(progress.ratio * 100)
  return `<div class="progress">
    <div class="bar" role="progressbar" aria-label="${esc(copy.progressAria)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="transform: scaleX(${progress.ratio.toFixed(3)})"></span></div>
    <p class="muted num">${esc(text)}</p>
  </div>`
}

function byRecent(a: CatalogGame, b: CatalogGame): number {
  return (b.lastPlayedAt ?? '').localeCompare(a.lastPlayedAt ?? '')
}

function lastSeenDay(game: CatalogGame): string {
  const [played, recorded] = [game.lastPlayedAt?.slice(0, 10) ?? '', lastRecordedDay(game) ?? '']
  return played > recorded ? played : recorded
}

function nowCard(game: CatalogGame, ctx: ViewContext): string {
  const { lang, now } = ctx
  const copy = UI_COPY[lang]
  const links = databaseLinks(game)
    .filter((l) => !l.isSearch || l.short === 'HLTB')
    .slice(0, 3)
  const played = game.lastPlayedAt?.slice(0, 10)
  const seen = lastSeenDay(game)
  const label = seen === played ? copy.lastPlayedOn : copy.lastRecordedOn
  return `<li class="now">
    ${cover(game, lang, true)}
    <div class="now-body">
      <h3>${gameLink(game.slug, esc(displayGameTitle(game, lang)), 'now-title')}</h3>
      <p class="muted clip">${esc(platformSummary(game, lang))}</p>
      <p class="now-time num">${esc(timeLabel(game, lang))}</p>
      ${seen ? `<p class="muted num">${esc(label(formatDay(seen, lang, now)))}</p>` : ''}
      ${progressMarkup(game, lang)}
      <p class="now-links">${links.map((l) => external(l.url, esc(l.short), 'text-link')).join('')}</p>
    </div>
  </li>`
}

function metric(game: CatalogGame, ctx: ViewContext): string {
  const { lang, now, library } = ctx
  const copy = UI_COPY[lang]
  if (library.sort === 'recordings' && game.recordings.length > 0) {
    return copy.recordingsCount(game.recordings.length)
  }
  const progress = progressOf(game)
  if (library.sort === 'shortest' && progress) {
    if (progress.remainingMinutes === 0) return copy.pastMain
    const left = formatHours(progress.remainingMinutes, lang)
    return knownTime(game).isRecorded ? copy.timeLeftAtMost(left) : copy.timeLeft(left)
  }
  const time = timeLabel(game, lang)
  return time || (game.lastPlayedAt ? formatDay(game.lastPlayedAt, lang, now) : '')
}

function poster(game: CatalogGame, ctx: ViewContext): string {
  const value = metric(game, ctx)
  const platforms = esc(platformSummary(game, ctx.lang))
  return `<li>${gameLink(
    game.slug,
    `${cover(game, ctx.lang)}
    <span class="poster-title">${esc(displayGameTitle(game, ctx.lang))}</span>
    ${value ? `<span class="muted num clip">${esc(value)}</span>` : ''}
    <span class="muted clip">${platforms}</span>`,
    'poster',
  )}</li>`
}

function listRow(game: CatalogGame, ctx: ViewContext): string {
  const { lang, now } = ctx
  const alt = secondaryGameTitle(game, lang)
  const stage = stageOf(game, now)
  return `<li>${gameLink(
    game.slug,
    `${cover(game, lang)}
    <span class="row-main">
      <span class="row-title clip">${esc(displayGameTitle(game, lang))}</span>
      ${alt ? `<span class="muted clip row-alt">${esc(alt)}</span>` : ''}
      <span class="muted clip row-sub">${esc(platformSummary(game, lang))}</span>
    </span>
    <span class="muted clip row-wide">${esc(platformSummary(game, lang))}</span>
    <span class="muted row-wide">${esc(STAGE_LABELS[lang][stage])}</span>
    <span class="muted num row-wide">${game.lastPlayedAt ? esc(formatDay(game.lastPlayedAt, lang, now)) : ''}</span>
    <span class="row-value num">${esc(metric(game, ctx))}</span>`,
    'row',
  )}</li>`
}

function sectionHead(title: string, side = ''): string {
  return `<div class="section-head"><h2>${esc(title)}</h2>${side}</div>`
}

const moreLink = (href: string, label: string) =>
  `<a class="text-link" href="${esc(href)}">${esc(label)}</a>`

function videoCard(item: CatalogActivityItem, ctx: ViewContext): string {
  const id = item.url ? (new URL(item.url).searchParams.get('v') ?? '') : ''
  return `<li class="video">
    ${external(
      item.url ?? '',
      `<span class="thumb"><img src="${esc(ytThumbUrl(id))}" alt="" loading="lazy" decoding="async" /><span class="duration num">${formatDurationSec(item.durationSec)}</span></span>
      <span class="video-title">${esc(item.title)}</span>`,
    )}
    <span class="muted num">${esc(recordingDay(item, ctx))}</span>
  </li>`
}

function ranking(
  games: CatalogGame[],
  ctx: ViewContext,
  value: (game: CatalogGame) => string,
): string {
  return `<ol class="ranking">${games
    .map(
      (g) =>
        `<li>${gameLink(
          g.slug,
          `<span class="clip">${esc(displayGameTitle(g, ctx.lang))}</span><span class="muted num">${esc(value(g))}</span>`,
          'ranking-row',
        )}</li>`,
    )
    .join('')}</ol>`
}

export function renderPlaying(ctx: ViewContext): string {
  const { catalog, lang, now } = ctx
  const copy = UI_COPY[lang]
  const games = catalog.games.filter((g) => !g.tags.includes('utility'))
  const playing = games
    .filter((g) => stageOf(g, now) === 'playing')
    .sort((a, b) => lastSeenDay(b).localeCompare(lastSeenDay(a)))
  const unfinished = games.filter((g) => stageOf(g, now) === 'unfinished').sort(byRecent)
  const videos = catalog.activity
    .filter((a) => a.kind === 'recording' && a.url && !a.isUploadDate)
    .slice(0, 4)
  const hasOwnPlaytime = (g: CatalogGame) =>
    g.copies.some((c) => c.playtimeMinutes && !c.bundleTitle)
  const mostPlayed = games
    .filter(hasOwnPlaytime)
    .sort((a, b) => b.playtimeMinutes - a.playtimeMinutes)
    .slice(0, 5)
  const mostRecorded = [...games]
    .sort((a, b) => b.recordings.length - a.recordings.length)
    .slice(0, 5)
  const platforms = (Object.keys(PLATFORM_LABELS[lang]) as Platform[])
    .map((p) => ({
      id: p,
      count: games.filter((g) => matchesFilter(g, { ...DEFAULT_LIBRARY, platform: p })).length,
    }))
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count)

  return `
    <section>
      <div class="page-head">
        <h1>${esc(copy.navPlaying)}</h1>
        <p class="muted">${esc(copy.playingHint(RECENT_DAYS))}</p>
      </div>
      ${playing.length > 0 ? `<ul class="now-grid">${playing.map((g) => nowCard(g, ctx)).join('')}</ul>` : `<p class="empty">${esc(copy.playingEmpty(RECENT_DAYS))}</p>`}
    </section>
    <section>
      ${sectionHead(copy.unfinished, moreLink('#library?stage=unfinished', copy.seeAllCount(unfinished.length)))}
      <ul class="shelf">${unfinished
        .slice(0, 12)
        .map((g) => poster(g, { ...ctx, library: DEFAULT_LIBRARY }))
        .join('')}</ul>
    </section>
    ${
      catalog.channel
        ? `<section>
      ${sectionHead(copy.latestRecordings, moreLink('#recordings', copy.seeAll))}
      <ul class="shelf shelf-video">${videos.map((v) => videoCard(v, ctx)).join('')}</ul>
    </section>`
        : ''
    }
    <div class="columns">
      <section>
        ${sectionHead(copy.mostPlayed, moreLink('#library?sort=playtime', copy.seeAll))}
        ${ranking(mostPlayed, ctx, (g) => formatHours(g.playtimeMinutes, lang))}
        <p class="muted num">${esc(copy.totalPlaytime(formatHours(catalog.summary.totalPlaytimeMinutes, lang)))}</p>
      </section>
      ${
        catalog.channel
          ? `<section>
        ${sectionHead(copy.mostRecorded, moreLink('#library?sort=recordings', copy.seeAll))}
        ${ranking(mostRecorded, ctx, (g) => copy.recordingsCount(g.recordings.length))}
        <p class="muted num">${esc(copy.totalPlaytime(formatHours(catalog.summary.totalRecordingDurationSec / 60, lang)))}</p>
      </section>`
          : ''
      }
    </div>
    <section>
      ${sectionHead(copy.platforms)}
      <ul class="platforms">${platforms
        .map(
          (p) =>
            `<li><a href="#library?platform=${p.id}"><span>${esc(PLATFORM_LABELS[lang][p.id])}</span><span class="muted num">${p.count.toLocaleString('en-US')}</span></a></li>`,
        )
        .join('')}</ul>
    </section>`
}

function sortGames(games: CatalogGame[], ctx: ViewContext): CatalogGame[] {
  const { lang, library } = ctx
  const collator = new Intl.Collator(lang === 'zh' ? 'zh-Hans-CN' : 'en', { numeric: true })
  // Games already past their story length sort after those with time left, before unknown ones.
  const timeLeft = (g: CatalogGame) => {
    const left = progressOf(g)?.remainingMinutes ?? Number.POSITIVE_INFINITY
    return left === 0 ? Number.MAX_VALUE : left
  }
  const compare: Record<SortKey, (a: CatalogGame, b: CatalogGame) => number> = {
    recent: byRecent,
    playtime: (a, b) => knownTime(b).minutes - knownTime(a).minutes,
    shortest: (a, b) => {
      const left = timeLeft(a)
      const right = timeLeft(b)
      return left === right ? 0 : left - right
    },
    recordings: (a, b) => b.recordings.length - a.recordings.length,
    title: (a, b) => collator.compare(displayGameTitle(a, lang), displayGameTitle(b, lang)),
  }
  const ranks = new Map(games.map((g) => [g, searchRank(g, library.query)]))
  return games.sort(
    (a, b) => (ranks.get(b) ?? 0) - (ranks.get(a) ?? 0) || compare[library.sort](a, b),
  )
}

function select(
  id: string,
  label: string,
  value: string,
  fallback: string,
  options: Array<[string, string]>,
): string {
  return `<select id="filter-${id}" data-filter="${id}" aria-label="${esc(label)}" ${value === fallback ? '' : 'data-active'}>${options
    .map(
      ([v, text]) =>
        `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(text)}</option>`,
    )
    .join('')}</select>`
}

export function renderLibraryShell(ctx: ViewContext): string {
  const copy = UI_COPY[ctx.lang]
  return `
    <h1 class="visually-hidden">${esc(copy.navLibrary)}</h1>
    <label class="search">${ICONS.search}<input id="library-search" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="${esc(copy.searchPlaceholder)}" aria-label="${esc(copy.search)}" value="${esc(ctx.library.query)}" /></label>
    <div id="library-body"></div>`
}

export function renderLibraryBody(ctx: ViewContext): string {
  const { catalog, lang, library, now, layout, limit } = ctx
  const copy = UI_COPY[lang]
  const names = PLATFORM_LABELS[lang]
  const pool = catalog.games.filter((g) => matchesFilter(g, library))
  const counts = new Map<Stage, number>()
  for (const g of pool) counts.set(stageOf(g, now), (counts.get(stageOf(g, now)) ?? 0) + 1)
  const stages = STAGES.filter(
    (s) => MAIN_STAGES.includes(s) || counts.has(s) || s === library.stage,
  )
  const matched = sortGames(
    pool.filter((g) => {
      const stage = stageOf(g, now)
      return library.stage === 'all' ? stage !== 'utility' : stage === library.stage
    }),
    ctx,
  )

  const chip = (id: Stage | 'all', label: string, count: number) =>
    `<button type="button" class="chip" id="stage-${id}" data-stage="${id}" aria-pressed="${library.stage === id}">${esc(label)}<span class="num">${count.toLocaleString('en-US')}</span></button>`

  const platformIds = (Object.keys(names) as Platform[]).filter(
    (p) => catalog.summary.platformCounts[p] > 0,
  )
  const accounts = new Set(
    catalog.games.flatMap((g) =>
      g.copies
        .filter((c) => library.platform === 'all' || c.platform === library.platform)
        .map((c) => c.account),
    ),
  )
  const holdings: Array<[string, string]> = [
    ['mine', copy.holdingMine],
    ['all', copy.holdingAll],
    ['recorded', copy.holdingRecorded],
    ...(Object.entries(OWNERSHIP_LABELS[lang]) as Array<[Ownership, string]>).filter(
      ([o]) => catalog.summary.ownershipCounts[o] > 0,
    ),
  ]
  const sorts: Array<[string, string]> = [
    ['recent', copy.sortRecent],
    ['playtime', copy.sortPlaytime],
    ['recordings', copy.sortRecordings],
    ['title', copy.sortTitle],
  ]
  if (catalog.games.some((g) => progressOf(g))) sorts.splice(2, 0, ['shortest', copy.sortShortest])
  const isFiltered =
    library.platform !== 'all' ||
    library.holding !== 'mine' ||
    library.account !== 'all' ||
    library.linux !== 'all'

  const layoutButton = (id: 'grid' | 'list', label: string) =>
    `<button type="button" class="icon-btn" id="layout-${id}" data-layout="${id}" aria-pressed="${layout === id}" aria-label="${esc(label)}" title="${esc(label)}">${ICONS[id]}</button>`

  const visible = matched.slice(0, limit)
  const results =
    visible.length === 0
      ? `<p class="empty">${esc(copy.emptyLibrary)}</p>`
      : layout === 'grid'
        ? `<ul class="poster-grid">${visible.map((g) => poster(g, ctx)).join('')}</ul>`
        : `<ul class="rows">${visible.map((g) => listRow(g, ctx)).join('')}</ul>`

  return `
    <div class="chips" role="group" aria-label="${esc(copy.stageAria)}">
      ${chip('all', copy.allStages, pool.length - (counts.get('utility') ?? 0))}
      ${stages.map((s) => chip(s, STAGE_LABELS[lang][s], counts.get(s) ?? 0)).join('')}
    </div>
    <div class="toolbar">
      <div class="filters">
        ${select('platform', copy.filterPlatform, library.platform, 'all', [['all', copy.anyPlatform], ...platformIds.map((p): [string, string] => [p, names[p]])])}
        ${select('sort', copy.sortAria, library.sort, 'recent', sorts)}
        ${select('holding', copy.filterHolding, library.holding, 'mine', holdings)}
        ${select('account', copy.filterAccount, library.account, 'all', [['all', copy.anyAccount], ...[...accounts].sort().map((a): [string, string] => [a, a])])}
        ${
          catalog.games.some((g) => g.linux)
            ? select('linux', copy.filterLinux, library.linux, 'all', [
                ['all', copy.anySystem],
                ['runs', copy.runsOnLinux],
              ])
            : ''
        }
        ${isFiltered ? `<button type="button" class="text-link" data-clear>${esc(copy.clearFilters)}</button>` : ''}
      </div>
      <div class="layout" role="group" aria-label="${esc(copy.viewAria)}">
        ${layoutButton('grid', copy.viewGrid)}${layoutButton('list', copy.viewList)}
      </div>
    </div>
    <p class="visually-hidden" role="status">${esc(copy.gamesCount(matched.length))}</p>
    ${results}
    ${matched.length > visible.length ? `<button type="button" class="btn more" id="show-more" data-more>${esc(copy.showMore(matched.length - visible.length))}</button>` : ''}`
}

export function renderRecordingsShell(ctx: ViewContext): string {
  const copy = UI_COPY[ctx.lang]
  return `
    <div class="page-head">
      <h1>${esc(copy.navRecordings)}</h1>
      ${ctx.catalog.channel ? external(ctx.catalog.channel.url, esc(copy.channel), 'text-link') : ''}
    </div>
    <label class="search">${ICONS.search}<input id="recording-search" type="search" enterkeyhint="search" autocomplete="off" placeholder="${esc(copy.recordingSearchPlaceholder)}" aria-label="${esc(copy.recordingSearchAria)}" value="${esc(ctx.recordingQuery)}" /></label>
    <div id="recordings-body"></div>`
}

interface VideoRow {
  id: string
  url: string
  title: string
  date: string
  durationSec?: number
  privacyStatus?: string
  platform?: Platform
  game?: { slug?: string; title: string }
}

function recordingDay(item: { date?: string; isUploadDate?: boolean }, ctx: ViewContext): string {
  if (!item.date) return ''
  const day = formatDay(item.date, ctx.lang, ctx.now)
  return item.isUploadDate ? UI_COPY[ctx.lang].uploadedOn(day) : day
}

function videoRow(row: VideoRow, lang: Lang, date: string): string {
  const details = [
    date,
    row.platform ? PLATFORM_LABELS[lang][row.platform] : '',
    row.privacyStatus === 'unlisted' ? UI_COPY[lang].unlisted : '',
  ]
  const gameTitle = row.game
    ? row.game.slug
      ? gameLink(row.game.slug, esc(row.game.title), 'video-game')
      : `<span class="video-game">${esc(row.game.title)}</span>`
    : ''
  return `<li class="video-row">
    ${external(row.url, `<span class="thumb"><img src="${esc(ytThumbUrl(row.id))}" alt="" loading="lazy" decoding="async" /><span class="duration num">${formatDurationSec(row.durationSec)}</span></span>`)}
    <div>
      ${gameTitle}
      ${external(row.url, esc(row.title), row.game ? 'video-name muted' : 'video-name')}
      <span class="muted num">${esc(joinList(details, lang))}</span>
    </div>
  </li>`
}

export function renderRecordingsBody(ctx: ViewContext): string {
  const { catalog, lang } = ctx
  const query = ctx.recordingQuery.trim().toLowerCase()
  const byMonth = new Map<string, CatalogActivityItem[]>()
  for (const item of catalog.activity) {
    const text = `${item.gameTitle} ${item.gameTitleEn ?? ''} ${item.gameTitleZh ?? ''} ${item.title} ${item.date}`
    if (!item.url || !text.toLowerCase().includes(query)) continue
    const month = item.date.slice(0, 7)
    byMonth.set(month, [...(byMonth.get(month) ?? []), item])
  }
  if (byMonth.size === 0) return `<p class="empty">${esc(UI_COPY[lang].emptyRecordings)}</p>`
  return [...byMonth]
    .map(
      ([month, items]) => `<section class="month">
        ${sectionHead(formatMonth(month, lang), `<span class="muted num">${items.length}</span>`)}
        <ul class="video-rows">${items
          .map((item) =>
            videoRow(
              {
                id: new URL(item.url ?? '').searchParams.get('v') ?? '',
                url: item.url ?? '',
                title: item.title,
                date: item.date,
                durationSec: item.durationSec,
                privacyStatus: item.privacyStatus,
                platform: item.recordedPlatform,
                game: { slug: item.slug, title: displayActivityGameTitle(item, lang) },
              },
              lang,
              recordingDay(item, ctx),
            ),
          )
          .join('')}</ul>
      </section>`,
    )
    .join('')
}

export function renderSources(ctx: ViewContext): string {
  const { catalog, lang } = ctx
  const copy = UI_COPY[lang]
  const csv = (file: string, label: string) =>
    `<a class="btn" href="./data/${file}" download>${label}</a>`
  return `
    <div class="page-head"><h1>${esc(copy.dataTitle)}</h1></div>
    <table class="table">
      <thead><tr><th>${esc(copy.colSource)}</th><th>${esc(copy.colSyncMode)}</th><th class="end">${esc(copy.colItems)}</th><th class="end">${esc(copy.colLastSynced)}</th></tr></thead>
      <tbody>${catalog.sources
        .map(
          (s) =>
            `<tr><td>${esc(SOURCE_LABELS[s.source] ?? PLATFORM_LABELS[lang][s.source as Platform] ?? s.source)}</td><td class="muted">${esc(SYNC_MODE_LABELS[lang][s.syncMode] ?? s.syncMode)}</td><td class="num end">${s.itemCount.toLocaleString('en-US')}</td><td class="num end muted">${s.syncedAt.slice(0, 10)}</td></tr>`,
        )
        .join('')}</tbody>
    </table>
    ${
      catalog.hasCsv
        ? `<section>
      ${sectionHead(copy.exports)}
      <div class="buttons">
        ${csv('playlog-backloggd.csv', 'Backloggd')}
        ${csv('playlog-infinite-backlog.csv', 'Infinite Backlog')}
        ${csv('playlog-switch-retro.csv', 'Switch &amp; Retro')}
      </div>
    </section>`
        : ''
    }`
}

function storeUrl(copy: SourceCopy, game: CatalogGame): string | undefined {
  if (copy.storeUrl) return copy.storeUrl
  if (copy.platform === 'steam' && copy.externalId) {
    return `https://store.steampowered.com/app/${copy.externalId}/`
  }
  if (copy.platform === 'amazon-luna') {
    return `https://luna.amazon.com/search?q=${encodeURIComponent(game.titleEn ?? game.title)}`
  }
  return undefined
}

function copyRow(c: SourceCopy, game: CatalogGame, ctx: ViewContext, copy: Copy): string {
  const { lang, now } = ctx
  const url = storeUrl(c, game)
  const facts = [
    c.account,
    OWNERSHIP_LABELS[lang][c.ownership],
    c.price ?? '',
    c.acquiredAt ? copy.acquired(formatDay(c.acquiredAt, lang, now)) : '',
  ]
  return `<li class="copy">
    <div>
      <strong>${esc(PLATFORM_LABELS[lang][c.platform])}</strong>
      <span class="muted num">${esc(joinList(facts, lang))}</span>
      ${c.bundleTitle ? `<span class="muted">${esc((c.playtimeMinutes ? copy.bundleTime : copy.bundle)(c.bundleTitle))}</span>` : ''}
    </div>
    <span class="num">${c.playtimeMinutes ? esc(formatHours(c.playtimeMinutes, lang)) : ''}</span>
    ${url ? external(url, esc(copy.store), 'text-link') : '<span></span>'}
  </li>`
}

function badge(tone: string, icon: string, name: string, status: string): string {
  return `<span class="badge ${tone}">${icon}<span>${esc(name)}</span><strong>${esc(status)}</strong></span>`
}

function linuxSection({ native, proton, reports, deck }: LinuxSupport, lang: Lang): string {
  const copy = UI_COPY[lang]
  const rows = [
    native ? badge('native', LINUX, 'Linux', copy.linuxNative) : '',
    proton && proton !== 'native'
      ? `${badge(proton, PROTONDB, 'ProtonDB', PROTON_TIERS[lang][proton])}<span class="muted num">${esc(copy.linuxProton(PROTON_LABELS[lang][proton], reports ?? 0))}</span>`
      : '',
    deck ? badge(`deck ${deck}`, DECK_MARKS[deck], 'Steam Deck', DECK_LABELS[lang][deck]) : '',
  ].filter(Boolean)
  return `<section><h3>Linux</h3>${
    rows.length > 0
      ? `<ul class="badges">${rows.map((r) => `<li>${r}</li>`).join('')}</ul>`
      : `<p>${esc(copy.linuxUnknown)}</p>`
  }</section>`
}

export function renderGame(game: CatalogGame, ctx: ViewContext): string {
  const { lang, now } = ctx
  const copy = UI_COPY[lang]
  const alt = secondaryGameTitle(game, lang)
  const time = game.timeToBeat
  const stats: Array<[string, string]> = []
  const addHours = (label: string, minutes?: number) => {
    if (minutes) stats.push([label, formatHours(minutes, lang)])
  }
  addHours(copy.statPlayed, game.playtimeMinutes)
  if (isStarted(game) && !game.playtimeMinutes) stats.push([copy.statPlayed, copy.noData])
  if (!game.tags.includes('endless')) {
    addHours(copy.statMain, time?.main)
    addHours(copy.statExtra, time?.extra)
    addHours(copy.statComplete, time?.complete)
  }
  addHours(copy.statRecorded, game.recordingDurationSec / 60)
  stats.push([
    copy.lastPlayed,
    game.lastPlayedAt
      ? formatDay(game.lastPlayedAt, lang, now)
      : isStarted(game)
        ? copy.noDate
        : copy.neverPlayed,
  ])

  const owned = game.copies.filter(isOwningCopy)
  const available = game.copies.filter((c) => !isOwningCopy(c))
  const copyList = (title: string, copies: SourceCopy[]) =>
    copies.length > 0
      ? `<section><h3>${esc(title)}</h3><ul class="copies">${copies.map((c) => copyRow(c, game, ctx, copy)).join('')}</ul></section>`
      : ''
  const facts = [
    STAGE_LABELS[lang][stageOf(game, now)],
    game.releaseYear ? String(game.releaseYear) : '',
    game.rating === undefined ? '' : `${game.rating} / 5`,
  ]

  return `
    <header class="sheet-head" id="sheet-head">
      <span class="grabber" aria-hidden="true"></span>
      ${cover(game, lang, true)}
      <div class="sheet-heading">
        <h2 id="sheet-title">${esc(displayGameTitle(game, lang))}</h2>
        ${alt ? `<p class="muted">${esc(alt)}</p>` : ''}
        <p class="num">${esc(joinList(facts, lang))}</p>
      </div>
      <button type="button" class="icon-btn" data-close aria-label="${esc(copy.close)}" title="${esc(copy.close)}">${ICONS.close}</button>
    </header>
    <div class="sheet-body">
      <dl class="stats">${stats.map(([k, v]) => `<div><dt class="muted">${esc(k)}</dt><dd class="num">${esc(v)}</dd></div>`).join('')}</dl>
      ${progressMarkup(game, lang)}
      ${time ? `<p class="muted">${esc(copy.timesFromIgdb)}</p>` : ''}
      ${game.review ? `<p>${esc(game.review)}</p>` : ''}
      <section>
        <h3>${esc(copy.lookUp)}</h3>
        <div class="lookup">${databaseLinks(game)
          .map((l) => external(l.url, esc(l.isSearch ? copy.searchOn(l.name) : l.name), 'btn'))
          .join('')}</div>
      </section>
      ${game.linux ? linuxSection(game.linux, lang) : ''}
      ${copyList(copy.owned, owned)}
      ${copyList(copy.available, available)}
      ${game.copies.length === 0 ? `<p class="muted">${esc(copy.notOwned)}</p>` : ''}
      ${
        game.recordings.length > 0
          ? `<section>
        <h3>${esc(copy.recordings)}</h3>
        ${game.playlists.map((p) => external(p.url, esc(copy.playlist(p.title)), 'text-link')).join('')}
        <ul class="video-rows">${game.recordings
          .map((r) =>
            videoRow(
              { ...r, date: r.date ?? '', platform: r.recordedPlatform },
              lang,
              recordingDay(r, ctx),
            ),
          )
          .join('')}</ul>
      </section>`
          : ''
      }
    </div>`
}
