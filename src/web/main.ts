import type { Catalog, CatalogGame, Ownership, Platform, PlayStatus } from '../types'
import {
  escapeHtml,
  formatDurationSec,
  formatHours,
  formatShortDate,
  formatTotalRecordingHours,
  ytThumbUrl,
} from './format'
import {
  displayActivityGameTitle,
  displayGameTitle,
  type Lang,
  loadInitialLang,
  OWNERSHIP_LABELS,
  PLATFORM_LABELS,
  saveLang,
  secondaryGameTitle,
  STATUS_LABELS,
  SYNC_MODE_LABELS,
  UI_COPY,
} from './i18n'

type Tab = 'overview' | 'library' | 'recordings' | 'sources'
type LibraryScope = 'core' | 'recorded' | 'all'
type LibraryView = 'grid' | 'table'
type SortKey = 'featured' | 'playtime' | 'recordings' | 'recent' | 'title'

const CORE_OWNERSHIPS = new Set<Ownership>(['owned', 'physical', 'game_key_card', 'dumped'])

interface AppState {
  lang: Lang
  tab: Tab
  scope: LibraryScope
  view: LibraryView
  query: string
  platform: Platform | 'all'
  ownership: Ownership | 'all'
  account: string
  status: PlayStatus | 'all'
  sort: SortKey
  limit: number
  recordingQuery: string
}

const state: AppState = {
  lang: loadInitialLang(),
  tab: 'overview',
  scope: 'core',
  view: 'grid',
  query: '',
  platform: 'all',
  ownership: 'all',
  account: 'all',
  status: 'all',
  sort: 'featured',
  limit: 60,
  recordingQuery: '',
}

let catalog: Catalog | null = null
let gameBySlug = new Map<string, CatalogGame>()
let isComposing = false
let activeDialogSlug: string | null = null

const appEl = document.getElementById('app') as HTMLElement
const dialogEl = document.getElementById('game-dialog') as HTMLDialogElement
const dialogContentEl = document.getElementById('dialog-content') as HTMLElement
const footerMetaEl = document.getElementById('footer-meta') as HTMLElement

function isCoreGame(g: CatalogGame): boolean {
  return (
    CORE_OWNERSHIPS.has(g.primaryOwnership) ||
    g.status === 'playing' ||
    g.status === 'completed' ||
    g.playtimeMinutes > 0 ||
    g.recordings.length > 0
  )
}

function applyChromeLanguage(): void {
  const copy = UI_COPY[state.lang]
  document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en'
  document.title = copy.pageTitle

  const nav = document.getElementById('primary-nav')
  if (nav) nav.setAttribute('aria-label', copy.navAria)

  const tabLabels: Record<Tab, string> = {
    overview: copy.navOverview,
    library: copy.navLibrary,
    recordings: copy.navRecordings,
    sources: copy.navSources,
  }
  document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
    const tab = btn.dataset.tab as Tab | undefined
    if (tab && tabLabels[tab]) {
      btn.textContent = tabLabels[tab]
    }
  })

  const langToggle = document.getElementById('lang-toggle')
  if (langToggle) {
    langToggle.textContent = copy.langButton
    langToggle.title = copy.langButtonTitle
    langToggle.setAttribute('aria-label', copy.langButtonTitle)
  }

  const themeToggle = document.getElementById('theme-toggle')
  if (themeToggle) {
    themeToggle.textContent = copy.themeButton
    themeToggle.title = copy.themeButtonTitle
    themeToggle.setAttribute('aria-label', copy.themeButtonTitle)
  }

  const repoLink = document.getElementById('footer-repo-link')
  if (repoLink) {
    repoLink.textContent = copy.footerRepo
  }

  if (catalog) {
    footerMetaEl.textContent = copy.footerMeta(
      formatShortDate(catalog.generatedAt),
      catalog.summary.uniqueGames,
      catalog.summary.totalRecordings,
    )
  } else {
    footerMetaEl.textContent = copy.footerDefault
  }
}

function getCopyStoreUrl(
  copy: CatalogGame['copies'][number],
  game: Pick<CatalogGame, 'title' | 'titleEn'>,
): string | undefined {
  if (copy.storeUrl) return copy.storeUrl
  if (copy.ownership === 'subscription' && copy.platform === 'amazon-luna') {
    return `https://luna.amazon.com/search?q=${encodeURIComponent(game.titleEn ?? game.title)}`
  }
  return undefined
}

function getSubscriptionVerifyLink(game: CatalogGame): { label: string; url: string } | undefined {
  const xgp = game.copies.find(
    (c) => c.ownership === 'subscription' && c.platform === 'xbox' && c.storeUrl,
  )
  if (xgp?.storeUrl) return { label: 'XGP ↗', url: xgp.storeUrl }
  const luna = game.copies.find(
    (c) => c.ownership === 'subscription' && c.platform === 'amazon-luna',
  )
  if (luna) {
    const url = getCopyStoreUrl(luna, game)
    if (url) return { label: 'Luna ↗', url }
  }
  const otherSub = game.copies.find((c) => c.ownership === 'subscription' && c.storeUrl)
  if (otherSub?.storeUrl) return { label: 'Sub ↗', url: otherSub.storeUrl }
  return undefined
}
function posterMarkup(game: CatalogGame): string {
  const copy = UI_COPY[state.lang]
  const platforms = PLATFORM_LABELS[state.lang]
  const ownerships = OWNERSHIP_LABELS[state.lang]
  const title = displayGameTitle(game, state.lang)

  const firstVideo = game.recordings[0]
  const fallbackSrc = game.headerUrl ?? (firstVideo ? ytThumbUrl(firstVideo.id) : '')
  const primarySrc = game.coverUrl ?? fallbackSrc
  const platformTag =
    game.platforms.length > 0
      ? game.platforms.map((p) => platforms[p]).join(', ')
      : ownerships[game.primaryOwnership]

  if (primarySrc) {
    const isLandscape = !game.coverUrl
    return `<img src="${escapeHtml(primarySrc)}" data-fallback="${escapeHtml(fallbackSrc)}" data-title="${escapeHtml(title)}" data-platform="${escapeHtml(platformTag)}" alt="${escapeHtml(copy.coverAlt(title))}" loading="lazy" class="${isLandscape ? 'is-landscape' : ''}" />`
  }

  return `<div class="poster-fallback">
    <span class="poster-fallback-platform">${escapeHtml(platformTag)}</span>
    <span class="poster-fallback-title">${escapeHtml(title)}</span>
  </div>`
}

function posterCardMarkup(game: CatalogGame): string {
  const copy = UI_COPY[state.lang]
  const platforms = PLATFORM_LABELS[state.lang]
  const ownerships = OWNERSHIP_LABELS[state.lang]
  const statuses = STATUS_LABELS[state.lang]
  const title = displayGameTitle(game, state.lang)

  const videoBadge =
    game.recordings.length > 0
      ? `<span class="poster-badge tabular">${escapeHtml(copy.vidBadge(game.recordings.length))}</span>`
      : ''
  const statusBadge =
    game.status === 'playing' || game.status === 'completed'
      ? `<span class="poster-status">${escapeHtml(statuses[game.status])}</span>`
      : ''
  const matchedCopy =
    state.platform !== 'all'
      ? game.copies.find(
          (c) =>
            c.platform === state.platform &&
            (state.ownership === 'all' || c.ownership === state.ownership),
        )
      : game.copies[0]
  const formatTag = matchedCopy
    ? `${platforms[matchedCopy.platform]} · ${ownerships[matchedCopy.ownership]}`
    : game.platforms.length > 0
      ? `${platforms[game.platforms[0]]} · ${ownerships[game.primaryOwnership]}`
      : ownerships[game.primaryOwnership]
  const leftMeta =
    game.playtimeMinutes > 0 ? formatHours(game.playtimeMinutes, state.lang) : formatTag
  const rightMeta =
    game.rating !== undefined
      ? `${game.rating.toFixed(1)} / 5`
      : game.playtimeMinutes > 0
        ? formatTag
        : game.lastRecordedAt
          ? game.lastRecordedAt
          : game.copies.length > 1
            ? copy.copiesCount(game.copies.length)
            : ownerships[game.primaryOwnership]

  const subLink = getSubscriptionVerifyLink(game)
  const verifyBadge = subLink
    ? `<a class="poster-verify" href="${escapeHtml(subLink.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(copy.verifySubscription)}">${escapeHtml(subLink.label)}</a>`
    : ''

  return `<div class="poster-card" role="button" tabindex="0" data-open-game="${escapeHtml(game.slug)}">
    <div class="poster-media">
      ${posterMarkup(game)}
      ${videoBadge}
      ${statusBadge}
      ${verifyBadge}
    </div>
    <div class="poster-body">
      <div class="poster-title" title="${escapeHtml(title)}">${escapeHtml(title)}</div>
      <div class="poster-meta tabular">
        <span>${escapeHtml(leftMeta)}</span>
        <span>${escapeHtml(rightMeta)}</span>
      </div>
    </div>
  </div>`
}

function attachImageFallbacks(root: HTMLElement): void {
  const imgs = root.querySelectorAll<HTMLImageElement>('img[data-title]')
  for (const img of imgs) {
    img.addEventListener('error', () => {
      const fb = img.dataset.fallback ?? ''
      if (fb && img.src !== fb && !img.dataset.triedFallback) {
        img.dataset.triedFallback = '1'
        img.classList.add('is-landscape')
        img.src = fb
        return
      }
      const box = document.createElement('div')
      box.className = 'poster-fallback'
      box.innerHTML = `<span class="poster-fallback-platform">${escapeHtml(img.dataset.platform ?? '')}</span>
        <span class="poster-fallback-title">${escapeHtml(img.dataset.title ?? '')}</span>`
      img.replaceWith(box)
    })
  }
}

function renderOverview(cat: Catalog): string {
  const copy = UI_COPY[state.lang]
  const playingGames = cat.games.filter(
    (g) => g.status === 'playing' && !g.tags.includes('utility'),
  )
  const recentGames = [...cat.games]
    .filter(
      (g) =>
        g.status !== 'playing' &&
        !g.tags.includes('utility') &&
        Boolean(g.lastPlayedAt || g.lastRecordedAt),
    )
    .sort((a, b) =>
      (b.lastPlayedAt ?? b.lastRecordedAt ?? '').localeCompare(
        a.lastPlayedAt ?? a.lastRecordedAt ?? '',
      ),
    )
  const nowPlaying = [...playingGames, ...recentGames].slice(0, 12)

  const recentVideos = cat.activity.filter((a) => a.kind === 'recording' && a.url).slice(0, 8)
  const mostPlayed = [...cat.games]
    .filter((g) => g.playtimeMinutes > 0)
    .sort((a, b) => b.playtimeMinutes - a.playtimeMinutes)
    .slice(0, 10)
  const mostRecorded = [...cat.games]
    .filter((g) => g.recordings.length > 0)
    .sort((a, b) => b.recordings.length - a.recordings.length)
    .slice(0, 10)

  return `
    <section class="kpi-grid" aria-label="${escapeHtml(copy.kpiAria)}">
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(copy.kpiUniqueGames)}</div>
        <div class="kpi-value tabular">${cat.summary.uniqueGames.toLocaleString()}</div>
        <div class="kpi-sub tabular">${escapeHtml(copy.kpiUniqueGamesSub(cat.summary.coreGames, cat.summary.totalCopies))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(copy.kpiPlaytime)}</div>
        <div class="kpi-value tabular">${escapeHtml(formatHours(cat.summary.totalPlaytimeMinutes, state.lang))}</div>
        <div class="kpi-sub tabular">${escapeHtml(copy.kpiPlaytimeSub(cat.summary.playingCount, cat.summary.completedCount))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(copy.kpiVideos)}</div>
        <div class="kpi-value tabular">${cat.summary.totalRecordings.toLocaleString()}</div>
        <div class="kpi-sub tabular">${escapeHtml(copy.kpiVideosSub(formatTotalRecordingHours(cat.summary.totalRecordingDurationSec, state.lang)))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(copy.kpiCoverage)}</div>
        <div class="kpi-value tabular">${cat.summary.matchedRecordings.toLocaleString()} / ${cat.summary.totalRecordings.toLocaleString()}</div>
        <div class="kpi-sub tabular">${escapeHtml(copy.kpiCoverageSub(cat.sources.length))}</div>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <h2 class="section-title">${escapeHtml(copy.sectionActive)}</h2>
        <button type="button" class="section-link" data-jump-tab="library">${escapeHtml(copy.openFullLibrary)}</button>
      </div>
      <div class="poster-grid">
        ${nowPlaying.map(posterCardMarkup).join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <h2 class="section-title">${escapeHtml(copy.sectionLatestOn(cat.channel.handle))}</h2>
        <button type="button" class="section-link" data-jump-tab="recordings">${escapeHtml(copy.allRecordings)}</button>
      </div>
      <div class="video-grid">
        ${recentVideos
          .map((item) => {
            const vidId = item.url ? (new URL(item.url).searchParams.get('v') ?? '') : ''
            const gameLabel = displayActivityGameTitle(item, state.lang)
            const unlistedBadge =
              item.privacyStatus === 'unlisted'
                ? `<span class="pill pill-muted">${escapeHtml(copy.unlisted)}</span>`
                : ''
            return `<article class="video-card">
              <a class="video-thumb" href="${escapeHtml(item.url ?? '#')}" target="_blank" rel="noopener noreferrer">
                ${vidId ? `<img src="${escapeHtml(ytThumbUrl(vidId))}" alt="${escapeHtml(item.title)}" loading="lazy" />` : ''}
                ${item.durationSec ? `<span class="video-duration tabular">${escapeHtml(formatDurationSec(item.durationSec))}</span>` : ''}
              </a>
              <div class="video-body">
                <a class="video-title" href="${escapeHtml(item.url ?? '#')}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>
                <div class="video-meta tabular">
                  <span>${escapeHtml(item.date)}</span>
                  ${unlistedBadge}
                  ${item.slug ? `<button type="button" class="section-link" data-open-game="${escapeHtml(item.slug)}" title="${escapeHtml(gameLabel)}">${escapeHtml(copy.gameDetails)}</button>` : ''}
                </div>
              </div>
            </article>`
          })
          .join('')}
      </div>
    </section>

    <section class="section two-col">
      <div class="panel">
        <div class="section-header">
          <h2 class="section-title">${escapeHtml(copy.sectionMostPlayed)}</h2>
        </div>
        <ol class="rank-list">
          ${mostPlayed
            .map(
              (g) => `<li class="rank-item">
                <button type="button" class="rank-btn" data-open-game="${escapeHtml(g.slug)}">${escapeHtml(displayGameTitle(g, state.lang))}</button>
                <span class="rank-val tabular">${escapeHtml(formatHours(g.playtimeMinutes, state.lang))}</span>
              </li>`,
            )
            .join('')}
        </ol>
      </div>
      <div class="panel">
        <div class="section-header">
          <h2 class="section-title">${escapeHtml(copy.sectionMostRecorded)}</h2>
        </div>
        <ol class="rank-list">
          ${mostRecorded
            .map(
              (g) => `<li class="rank-item">
                <button type="button" class="rank-btn" data-open-game="${escapeHtml(g.slug)}">${escapeHtml(displayGameTitle(g, state.lang))}</button>
                <span class="rank-val tabular">${escapeHtml(copy.rankVideos(g.recordings.length, formatTotalRecordingHours(g.recordingDurationSec, state.lang)))}</span>
              </li>`,
            )
            .join('')}
        </ol>
      </div>
    </section>
  `
}

function getFilteredGames(cat: Catalog): CatalogGame[] {
  const q = state.query.trim().toLowerCase()
  const locale = state.lang === 'zh' ? 'zh-Hans-CN' : 'en'
  const filtered = cat.games.filter((g) => {
    if (state.scope === 'core' && !isCoreGame(g)) return false
    if (state.scope === 'recorded' && g.recordings.length === 0) return false
    if (state.platform !== 'all' || state.ownership !== 'all' || state.account !== 'all') {
      const copyMatched = g.copies.some(
        (c) =>
          (state.platform === 'all' || c.platform === state.platform) &&
          (state.ownership === 'all' || c.ownership === state.ownership) &&
          (state.account === 'all' || c.account === state.account),
      )
      const recordedOnlyMatched =
        state.account === 'all' &&
        (state.ownership === 'all' || state.ownership === 'recorded_only') &&
        g.primaryOwnership === 'recorded_only' &&
        (state.platform === 'all' || g.platforms.includes(state.platform))
      const recordedPlatformMatched =
        state.account === 'all' &&
        state.ownership === 'all' &&
        state.platform !== 'all' &&
        g.platforms.includes(state.platform)
      if (!copyMatched && !recordedOnlyMatched && !recordedPlatformMatched) {
        return false
      }
    }
    if (state.status !== 'all' && g.status !== state.status) return false
    if (q) {
      const hay = [
        g.title,
        g.titleEn ?? '',
        g.titleZh ?? '',
        ...g.copies.map((c) => `${c.account} ${c.title}`),
        ...g.playlists.map((p) => p.title),
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  filtered.sort((a, b) => {
    const titleA = displayGameTitle(a, state.lang)
    const titleB = displayGameTitle(b, state.lang)
    switch (state.sort) {
      case 'playtime':
        return b.playtimeMinutes - a.playtimeMinutes || titleA.localeCompare(titleB, locale)
      case 'recordings':
        return (
          b.recordings.length - a.recordings.length ||
          b.recordingDurationSec - a.recordingDurationSec ||
          titleA.localeCompare(titleB, locale)
        )
      case 'recent':
        return (
          (b.lastPlayedAt ?? b.acquiredAt ?? '').localeCompare(
            a.lastPlayedAt ?? a.acquiredAt ?? '',
          ) || titleA.localeCompare(titleB, locale)
        )
      case 'title':
        return titleA.localeCompare(titleB, locale)
      default:
        return 0
    }
  })

  return filtered
}

function renderLibraryResults(cat: Catalog): string {
  const copy = UI_COPY[state.lang]
  const platforms = PLATFORM_LABELS[state.lang]
  const ownerships = OWNERSHIP_LABELS[state.lang]
  const statuses = STATUS_LABELS[state.lang]
  const filtered = getFilteredGames(cat)
  const visible = filtered.slice(0, state.limit)
  const body =
    visible.length === 0
      ? `<div class="empty-state">${escapeHtml(copy.emptyLibrary)}</div>`
      : state.view === 'grid'
        ? `<div class="poster-grid">${visible.map(posterCardMarkup).join('')}</div>`
        : `<div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${escapeHtml(copy.colGame)}</th>
                  <th>${escapeHtml(copy.colPlatforms)}</th>
                  <th>${escapeHtml(copy.colAccounts)}</th>
                  <th>${escapeHtml(copy.colOwnership)}</th>
                  <th>${escapeHtml(copy.colPlaytime)}</th>
                  <th>${escapeHtml(copy.colVideos)}</th>
                  <th>${escapeHtml(copy.colStatus)}</th>
                </tr>
              </thead>
              <tbody>
                ${visible
                  .map((g) => {
                    const accounts = Array.from(new Set(g.copies.map((c) => c.account)))
                    const title = displayGameTitle(g, state.lang)
                    const altTitle = secondaryGameTitle(g, state.lang)
                    return `<tr data-open-game="${escapeHtml(g.slug)}">
                      <td>
                        <strong>${escapeHtml(title)}</strong>
                        ${altTitle ? `<div class="table-subtitle">${escapeHtml(altTitle)}</div>` : ''}
                      </td>
                      <td><div class="pill-list">${
                        g.copies.length > 0
                          ? Array.from(
                              new Set(
                                g.copies.map(
                                  (c) => `${platforms[c.platform]} · ${ownerships[c.ownership]}`,
                                ),
                              ),
                            )
                              .map((label) => `<span class="pill">${escapeHtml(label)}</span>`)
                              .join('')
                          : g.platforms
                              .map(
                                (p) =>
                                  `<span class="pill">${escapeHtml(`${platforms[p]} · ${ownerships.recorded_only}`)}</span>`,
                              )
                              .join('') ||
                            `<span class="pill">${escapeHtml(copy.videoPlatformFallback)}</span>`
                      }</div></td>
                      <td>${escapeHtml(accounts.join(', ') || copy.recordedAccountFallback)}</td>
                      <td>${escapeHtml(ownerships[g.primaryOwnership])}</td>
                      <td class="tabular">${g.playtimeMinutes > 0 ? escapeHtml(formatHours(g.playtimeMinutes, state.lang)) : '—'}</td>
                      <td class="tabular">${g.recordings.length > 0 ? String(g.recordings.length) : '—'}</td>
                      <td>${escapeHtml(statuses[g.status])}</td>
                    </tr>`
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`

  const loadMore =
    visible.length < filtered.length
      ? `<div class="load-more-wrap"><button type="button" class="btn" id="load-more-btn">${escapeHtml(copy.showMore(filtered.length - visible.length))}</button></div>`
      : ''

  return `
    <div class="results-bar tabular">
      <span>${escapeHtml(copy.showingGames(visible.length, filtered.length))}</span>
    </div>
    ${body}
    ${loadMore}
  `
}

function renderLibrary(cat: Catalog): string {
  const copy = UI_COPY[state.lang]
  const platforms = PLATFORM_LABELS[state.lang]
  const ownerships = OWNERSHIP_LABELS[state.lang]
  const statuses = STATUS_LABELS[state.lang]

  const platformOptions = (Object.keys(platforms) as Platform[])
    .filter((p) => cat.summary.platformCounts[p] > 0)
    .map(
      (p) =>
        `<option value="${p}" ${state.platform === p ? 'selected' : ''}>${escapeHtml(platforms[p])} (${cat.summary.platformCounts[p]})</option>`,
    )
    .join('')

  const ownershipOptions = (Object.keys(ownerships) as Ownership[])
    .filter((o) => cat.summary.ownershipCounts[o] > 0)
    .map(
      (o) =>
        `<option value="${o}" ${state.ownership === o ? 'selected' : ''}>${escapeHtml(ownerships[o])} (${cat.summary.ownershipCounts[o]})</option>`,
    )
    .join('')

  const accountCounts = new Map<string, number>()
  for (const g of cat.games) {
    const seen = new Set<string>()
    for (const c of g.copies) {
      if (state.platform !== 'all' && c.platform !== state.platform) continue
      if (seen.has(c.account)) continue
      seen.add(c.account)
      accountCounts.set(c.account, (accountCounts.get(c.account) ?? 0) + 1)
    }
  }
  const accountOptions = [...accountCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(
      ([acc, count]) =>
        `<option value="${escapeHtml(acc)}" ${state.account === acc ? 'selected' : ''}>${escapeHtml(acc)} (${count})</option>`,
    )
    .join('')

  const statusOptions = (Object.keys(statuses) as PlayStatus[])
    .map(
      (s) =>
        `<option value="${s}" ${state.status === s ? 'selected' : ''}>${escapeHtml(statuses[s])}</option>`,
    )
    .join('')

  return `
    <div class="toolbar">
      <div class="segmented" role="group" aria-label="${escapeHtml(copy.scopeAria)}">
        <button type="button" class="seg-btn" data-scope="core" aria-pressed="${state.scope === 'core'}">${escapeHtml(copy.scopeCore)}</button>
        <button type="button" class="seg-btn" data-scope="recorded" aria-pressed="${state.scope === 'recorded'}">${escapeHtml(copy.scopeRecorded)}</button>
        <button type="button" class="seg-btn" data-scope="all" aria-pressed="${state.scope === 'all'}">${escapeHtml(copy.scopeAll)}</button>
      </div>
      <input id="library-search" class="search-input" type="search" placeholder="${escapeHtml(copy.searchPlaceholder)}" value="${escapeHtml(state.query)}" aria-label="${escapeHtml(copy.searchAria)}" />
      <select id="filter-platform" class="filter-select" aria-label="${escapeHtml(copy.filterPlatformAria)}">
        <option value="all">${escapeHtml(copy.allPlatforms)}</option>
        ${platformOptions}
      </select>
      <select id="filter-ownership" class="filter-select" aria-label="${escapeHtml(copy.filterOwnershipAria)}">
        <option value="all">${escapeHtml(copy.allOwnership)}</option>
        ${ownershipOptions}
      </select>
      <select id="filter-account" class="filter-select" aria-label="${escapeHtml(copy.filterAccountAria)}">
        <option value="all">${escapeHtml(copy.allAccounts)}</option>
        ${accountOptions}
      </select>
      <select id="filter-status" class="filter-select" aria-label="${escapeHtml(copy.filterStatusAria)}">
        <option value="all">${escapeHtml(copy.allStatuses)}</option>
        ${statusOptions}
      </select>
      <select id="filter-sort" class="filter-select" aria-label="${escapeHtml(copy.sortAria)}">
        <option value="featured" ${state.sort === 'featured' ? 'selected' : ''}>${escapeHtml(copy.sortFeatured)}</option>
        <option value="playtime" ${state.sort === 'playtime' ? 'selected' : ''}>${escapeHtml(copy.sortPlaytime)}</option>
        <option value="recordings" ${state.sort === 'recordings' ? 'selected' : ''}>${escapeHtml(copy.sortRecordings)}</option>
        <option value="recent" ${state.sort === 'recent' ? 'selected' : ''}>${escapeHtml(copy.sortRecent)}</option>
        <option value="title" ${state.sort === 'title' ? 'selected' : ''}>${escapeHtml(copy.sortTitle)}</option>
      </select>
      <div class="segmented" role="group" aria-label="${escapeHtml(copy.viewAria)}">
        <button type="button" class="seg-btn" data-view="grid" aria-pressed="${state.view === 'grid'}">${escapeHtml(copy.viewGrid)}</button>
        <button type="button" class="seg-btn" data-view="table" aria-pressed="${state.view === 'table'}">${escapeHtml(copy.viewTable)}</button>
      </div>
    </div>
    <div id="library-results">${renderLibraryResults(cat)}</div>
  `
}

function renderRecordingsResults(cat: Catalog): string {
  const copy = UI_COPY[state.lang]
  const q = state.recordingQuery.trim().toLowerCase()
  const items = cat.activity.filter((item) => {
    if (!q) return true
    return `${item.gameTitle} ${item.gameTitleEn ?? ''} ${item.gameTitleZh ?? ''} ${item.title} ${item.date}`
      .toLowerCase()
      .includes(q)
  })

  const byMonth = new Map<string, typeof items>()
  for (const item of items) {
    const month = item.date.slice(0, 7) || copy.undated
    const list = byMonth.get(month) ?? []
    list.push(item)
    byMonth.set(month, list)
  }

  const sections = [...byMonth.entries()]
    .map(
      ([month, rows]) => `<section class="diary-month">
        <h2 class="diary-month-title tabular">${escapeHtml(month)} (${rows.length})</h2>
        <div class="diary-list">
          ${rows
            .map((r) => {
              const gameTitle = displayActivityGameTitle(r, state.lang)
              const platBadge = r.recordedPlatform
                ? ` <span class="pill">${escapeHtml(PLATFORM_LABELS[state.lang][r.recordedPlatform])}</span>`
                : ''
              const unlistedBadge =
                r.privacyStatus === 'unlisted'
                  ? ` <span class="pill pill-muted">${escapeHtml(copy.unlisted)}</span>`
                  : ''
              return `<div class="diary-row">
                <span class="diary-date tabular">${escapeHtml(r.date)}</span>
                <div class="diary-main">
                  ${r.slug ? `<button type="button" class="rank-btn diary-game" data-open-game="${escapeHtml(r.slug)}">${escapeHtml(gameTitle)}</button>` : `<span class="diary-game">${escapeHtml(gameTitle)}</span>`}
                  <span class="diary-sub">${escapeHtml(r.title)}${r.durationSec ? ` (${formatDurationSec(r.durationSec)})` : ''}${platBadge}${unlistedBadge}</span>
                </div>
                ${r.url ? `<a class="diary-action" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.watch)}</a>` : ''}
              </div>`
            })
            .join('')}
        </div>
      </section>`,
    )
    .join('')

  return `
    <div class="results-bar tabular">
      <span>${escapeHtml(copy.showingRecordings(items.length, cat.activity.length))}</span>
    </div>
    ${sections || `<div class="empty-state">${escapeHtml(copy.emptyRecordings)}</div>`}
  `
}

function renderRecordings(cat: Catalog): string {
  const copy = UI_COPY[state.lang]
  return `
    <div class="toolbar">
      <input id="recording-search" class="search-input" type="search" placeholder="${escapeHtml(copy.recordingSearchPlaceholder)}" value="${escapeHtml(state.recordingQuery)}" aria-label="${escapeHtml(copy.recordingSearchAria)}" />
      <a class="btn" href="${escapeHtml(cat.channel.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.openChannel(cat.channel.handle))}</a>
    </div>
    <div id="recordings-results">${renderRecordingsResults(cat)}</div>
  `
}

function renderSources(cat: Catalog): string {
  const copy = UI_COPY[state.lang]
  const modeLabel = SYNC_MODE_LABELS[state.lang]
  const platforms = PLATFORM_LABELS[state.lang]

  return `
    <section class="section">
      <div class="section-header">
        <h2 class="section-title">${escapeHtml(copy.sourcesHeading)}</h2>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>${escapeHtml(copy.colSource)}</th>
              <th>${escapeHtml(copy.colSyncMode)}</th>
              <th>${escapeHtml(copy.colItems)}</th>
              <th>${escapeHtml(copy.colLastSynced)}</th>
            </tr>
          </thead>
          <tbody>
            ${cat.sources
              .map(
                (s) => `<tr>
                  <td><strong>${escapeHtml(s.source)}</strong></td>
                  <td><span class="pill">${escapeHtml(modeLabel[s.syncMode] ?? s.syncMode)}</span></td>
                  <td class="tabular">${s.itemCount.toLocaleString()}</td>
                  <td class="tabular">${escapeHtml(formatShortDate(s.syncedAt))}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <h2 class="section-title">${escapeHtml(copy.backupExportsHeading)}</h2>
      </div>
      <div class="pill-list">
        <a class="btn" href="./data/playlog-backloggd.csv" download="playlog-backloggd.csv">Backloggd CSV</a>
        <a class="btn" href="./data/playlog-infinite-backlog.csv" download="playlog-infinite-backlog.csv">Infinite Backlog / Universal CSV</a>
        <a class="btn" href="./data/playlog-switch-retro.csv" download="playlog-switch-retro.csv">Switch &amp; Retro CSV</a>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <h2 class="section-title">${escapeHtml(copy.platformBreakdown)}</h2>
      </div>
      <div class="kpi-grid">
        ${(Object.keys(platforms) as Platform[])
          .filter((p) => cat.summary.platformCounts[p] > 0)
          .map(
            (p) => `<div class="kpi-card">
              <div class="kpi-label">${escapeHtml(platforms[p])}</div>
              <div class="kpi-value tabular">${cat.summary.platformCounts[p].toLocaleString()}</div>
              <div class="kpi-sub">${escapeHtml(copy.uniqueTitles)}</div>
            </div>`,
          )
          .join('')}
      </div>
    </section>
  `
}

function renderGameDialogContent(game: CatalogGame): void {
  const copy = UI_COPY[state.lang]
  const platforms = PLATFORM_LABELS[state.lang]
  const ownerships = OWNERSHIP_LABELS[state.lang]
  const statuses = STATUS_LABELS[state.lang]
  const title = displayGameTitle(game, state.lang)
  const altTitle = secondaryGameTitle(game, state.lang)

  const copiesMarkup =
    game.copies.length > 0
      ? `<div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(copy.colPlatform)}</th>
                <th>${escapeHtml(copy.colAccount)}</th>
                <th>${escapeHtml(copy.colOwnership)}</th>
                <th>${escapeHtml(copy.colPlaytime)}</th>
                <th>${escapeHtml(copy.colPrice)}</th>
                <th>${escapeHtml(copy.colAcquired)}</th>
                <th>${escapeHtml(copy.colLink)}</th>
              </tr>
            </thead>
            <tbody>
              ${game.copies
                .map((c) => {
                  const link = getCopyStoreUrl(c, game)
                  return `<tr>
                    <td>${escapeHtml(platforms[c.platform])}</td>
                    <td>${escapeHtml(c.account)}</td>
                    <td>${escapeHtml(ownerships[c.ownership])}</td>
                    <td class="tabular">${c.playtimeMinutes ? escapeHtml(formatHours(c.playtimeMinutes, state.lang)) : '—'}</td>
                    <td class="tabular">${escapeHtml(c.price ?? '—')}</td>
                    <td class="tabular">${escapeHtml(c.acquiredAt ?? '—')}</td>
                    <td>${link ? `<a class="section-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.openStore)}</a>` : '—'}</td>
                  </tr>`
                })
                .join('')}
            </tbody>
          </table>
        </div>`
      : `<p class="diary-sub">${escapeHtml(copy.noCopies)}</p>`

  const playlistsMarkup =
    game.playlists.length > 0
      ? `<div class="pill-list" style="margin-bottom: 12px;">
          ${game.playlists
            .map(
              (pl) =>
                `<a class="pill" href="${escapeHtml(pl.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.playlistLabel(pl.title, pl.videoCount))}</a>`,
            )
            .join('')}
        </div>`
      : ''

  const recordingsMarkup =
    game.recordings.length > 0
      ? `<div class="diary-list">
          ${game.recordings
            .map((r) => {
              const platBadge = r.recordedPlatform
                ? ` <span class="pill">${escapeHtml(platforms[r.recordedPlatform])}</span>`
                : ''
              const unlistedBadge =
                r.privacyStatus === 'unlisted'
                  ? ` <span class="pill pill-muted">${escapeHtml(copy.unlisted)}</span>`
                  : ''
              return `<div class="diary-row">
                <span class="diary-date tabular">${escapeHtml(r.date ?? '—')}</span>
                <div class="diary-main">
                  <span class="diary-game">${escapeHtml(r.title)}</span>
                  <span class="diary-sub tabular">${escapeHtml(formatDurationSec(r.durationSec) || r.kind)}${platBadge}${unlistedBadge}</span>
                </div>
                <a class="diary-action" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.watch)}</a>
              </div>`
            })
            .join('')}
        </div>`
      : `<p class="diary-sub">${escapeHtml(copy.noRecordings)}</p>`

  dialogContentEl.innerHTML = `
    <div class="dialog-top">
      <div class="dialog-poster">${posterMarkup(game)}</div>
      <div>
        <h2 id="dialog-title" class="dialog-title">${escapeHtml(title)}</h2>
        ${altTitle ? `<div class="dialog-subtitle">${escapeHtml(altTitle)}</div>` : ''}
        <div class="pill-list">
          <span class="pill">${escapeHtml(statuses[game.status])}</span>
          <span class="pill">${escapeHtml(ownerships[game.primaryOwnership])}</span>
          ${game.rating !== undefined ? `<span class="pill tabular">${game.rating.toFixed(1)} / 5</span>` : ''}
          ${game.steamAppId ? `<a class="pill" href="https://store.steampowered.com/app/${game.steamAppId}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.dialogSteamStore)}</a>` : ''}
        </div>
        <div class="dialog-stats tabular">
          <span>${escapeHtml(copy.dialogPlaytime)}: <strong>${escapeHtml(formatHours(game.playtimeMinutes, state.lang))}</strong></span>
          <span>${escapeHtml(copy.dialogRecordings)}: <strong>${game.recordings.length}</strong>${game.recordingDurationSec > 0 ? ` (${escapeHtml(formatTotalRecordingHours(game.recordingDurationSec, state.lang))})` : ''}</span>
          ${game.lastPlayedAt ? `<span>${escapeHtml(copy.dialogLastActive)}: <strong>${escapeHtml(game.lastPlayedAt)}</strong></span>` : ''}
        </div>
        ${game.review ? `<p style="margin-top: 12px; font-size: 0.875rem;">${escapeHtml(game.review)}</p>` : ''}
      </div>
      <button type="button" class="icon-btn" id="dialog-close">${escapeHtml(copy.dialogClose)}</button>
    </div>

    <div class="dialog-section">
      <h3>${escapeHtml(copy.dialogCopiesHeading(game.copies.length))}</h3>
      ${copiesMarkup}
    </div>

    <div class="dialog-section">
      <h3>${escapeHtml(copy.dialogRecordingsHeading(game.recordings.length))}</h3>
      ${playlistsMarkup}
      ${recordingsMarkup}
    </div>
  `

  attachImageFallbacks(dialogContentEl)
  dialogContentEl.querySelector('#dialog-close')?.addEventListener('click', () => dialogEl.close())
}

function openGameDialog(slug: string): void {
  const game = gameBySlug.get(slug)
  if (!game) return
  activeDialogSlug = slug
  renderGameDialogContent(game)
  if (!dialogEl.open) {
    dialogEl.showModal()
  }
}

function render(): void {
  if (!catalog) return

  document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
    const active = btn.dataset.tab === state.tab
    if (active) btn.setAttribute('aria-current', 'page')
    else btn.removeAttribute('aria-current')
  })

  if (state.tab === 'overview') {
    appEl.innerHTML = renderOverview(catalog)
  } else if (state.tab === 'library') {
    appEl.innerHTML = renderLibrary(catalog)
  } else if (state.tab === 'recordings') {
    appEl.innerHTML = renderRecordings(catalog)
  } else {
    appEl.innerHTML = renderSources(catalog)
  }

  attachImageFallbacks(appEl)
  wireViewHandlers()

  if (dialogEl.open && activeDialogSlug) {
    const game = gameBySlug.get(activeDialogSlug)
    if (game) renderGameDialogContent(game)
  }
}

function wireOpenGameHandlers(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-open-game]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement | null)?.closest('a')) return
      const slug = el.dataset.openGame
      if (slug) openGameDialog(slug)
    })
    if (el.getAttribute('role') === 'button') {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          const slug = el.dataset.openGame
          if (slug) openGameDialog(slug)
        }
      })
    }
  })
}

function updateLibraryResults(): void {
  if (!catalog) return
  const target = document.getElementById('library-results')
  if (!target) return
  target.innerHTML = renderLibraryResults(catalog)
  attachImageFallbacks(target)
  wireOpenGameHandlers(target)
  target.querySelector<HTMLButtonElement>('#load-more-btn')?.addEventListener('click', () => {
    state.limit += 60
    updateLibraryResults()
  })
}

function updateRecordingsResults(): void {
  if (!catalog) return
  const target = document.getElementById('recordings-results')
  if (!target) return
  target.innerHTML = renderRecordingsResults(catalog)
  wireOpenGameHandlers(target)
}

function wireViewHandlers(): void {
  wireOpenGameHandlers(appEl)

  appEl.querySelectorAll<HTMLButtonElement>('[data-jump-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.jumpTab as Tab | undefined
      if (tab) {
        state.tab = tab
        window.location.hash = tab
        render()
      }
    })
  })

  appEl.querySelectorAll<HTMLButtonElement>('[data-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scope = (btn.dataset.scope as LibraryScope) ?? 'core'
      state.limit = 60
      render()
    })
  })

  appEl.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = (btn.dataset.view as LibraryView) ?? 'grid'
      render()
    })
  })

  const search = appEl.querySelector<HTMLInputElement>('#library-search')
  if (search) {
    search.addEventListener('compositionstart', () => {
      isComposing = true
    })
    search.addEventListener('compositionend', () => {
      isComposing = false
      state.query = search.value
      state.limit = 60
      updateLibraryResults()
    })
    search.addEventListener('input', () => {
      if (isComposing) return
      state.query = search.value
      state.limit = 60
      updateLibraryResults()
    })
  }

  const recSearch = appEl.querySelector<HTMLInputElement>('#recording-search')
  if (recSearch) {
    recSearch.addEventListener('compositionstart', () => {
      isComposing = true
    })
    recSearch.addEventListener('compositionend', () => {
      isComposing = false
      state.recordingQuery = recSearch.value
      updateRecordingsResults()
    })
    recSearch.addEventListener('input', () => {
      if (isComposing) return
      state.recordingQuery = recSearch.value
      updateRecordingsResults()
    })
  }

  appEl.querySelector<HTMLSelectElement>('#filter-platform')?.addEventListener('change', (e) => {
    state.platform = (e.target as HTMLSelectElement).value as Platform | 'all'
    state.account = 'all'
    state.limit = 60
    render()
  })
  appEl.querySelector<HTMLSelectElement>('#filter-ownership')?.addEventListener('change', (e) => {
    state.ownership = (e.target as HTMLSelectElement).value as Ownership | 'all'
    state.limit = 60
    updateLibraryResults()
  })
  appEl.querySelector<HTMLSelectElement>('#filter-account')?.addEventListener('change', (e) => {
    state.account = (e.target as HTMLSelectElement).value
    state.limit = 60
    updateLibraryResults()
  })
  appEl.querySelector<HTMLSelectElement>('#filter-status')?.addEventListener('change', (e) => {
    state.status = (e.target as HTMLSelectElement).value as PlayStatus | 'all'
    state.limit = 60
    updateLibraryResults()
  })
  appEl.querySelector<HTMLSelectElement>('#filter-sort')?.addEventListener('change', (e) => {
    state.sort = (e.target as HTMLSelectElement).value as SortKey
    updateLibraryResults()
  })
  appEl.querySelector<HTMLButtonElement>('#load-more-btn')?.addEventListener('click', () => {
    state.limit += 60
    updateLibraryResults()
  })
}

function initChrome(): void {
  applyChromeLanguage()

  document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab as Tab | undefined
      if (!tab) return
      state.tab = tab
      window.location.hash = tab
      render()
    })
  })

  document
    .querySelector<HTMLAnchorElement>('[data-nav="overview"]')
    ?.addEventListener('click', (e) => {
      e.preventDefault()
      state.tab = 'overview'
      window.location.hash = 'overview'
      render()
    })

  dialogEl.addEventListener('click', (e) => {
    if (e.target === dialogEl) dialogEl.close()
  })
  dialogEl.addEventListener('close', () => {
    activeDialogSlug = null
  })

  const langToggle = document.getElementById('lang-toggle') as HTMLButtonElement | null
  langToggle?.addEventListener('click', () => {
    state.lang = state.lang === 'en' ? 'zh' : 'en'
    saveLang(state.lang)
    applyChromeLanguage()
    render()
  })

  const themeToggle = document.getElementById('theme-toggle') as HTMLButtonElement
  const savedTheme = localStorage.getItem('playlog-theme')
  if (savedTheme === 'light' || savedTheme === 'dark') {
    document.documentElement.dataset.theme = savedTheme
  }
  themeToggle.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme
    const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches
    const isLight = current ? current === 'light' : prefersLight
    const next = isLight ? 'dark' : 'light'
    document.documentElement.dataset.theme = next
    localStorage.setItem('playlog-theme', next)
  })

  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
      if (state.tab !== 'library') {
        state.tab = 'library'
        window.location.hash = 'library'
        render()
      }
      e.preventDefault()
      document.getElementById('library-search')?.focus()
    }
  })

  const hash = window.location.hash.replace('#', '') as Tab
  if (['overview', 'library', 'recordings', 'sources'].includes(hash)) {
    state.tab = hash
  }
}

async function boot(): Promise<void> {
  initChrome()
  appEl.innerHTML = `<div class="loading-state">${escapeHtml(UI_COPY[state.lang].loading)}</div>`
  try {
    const res = await fetch('./data/catalog.json')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    catalog = (await res.json()) as Catalog
    gameBySlug = new Map(catalog.games.map((g) => [g.slug, g]))
    applyChromeLanguage()
    render()
  } catch (err) {
    appEl.innerHTML = `<div class="error-state">${escapeHtml(UI_COPY[state.lang].loadError(String(err)))}</div>`
  }
}

void boot()
