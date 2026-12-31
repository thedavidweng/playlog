import type { Catalog, CatalogGame, Ownership, Platform, PlayStatus } from '../types'
import {
  escapeHtml,
  formatDurationSec,
  formatHours,
  formatShortDate,
  formatTotalRecordingHours,
  OWNERSHIP_LABELS,
  PLATFORM_LABELS,
  STATUS_LABELS,
  ytThumbUrl,
} from './format'

type Tab = 'overview' | 'library' | 'recordings' | 'sources'
type LibraryScope = 'core' | 'recorded' | 'all'
type LibraryView = 'grid' | 'table'
type SortKey = 'featured' | 'playtime' | 'recordings' | 'recent' | 'title'

const CORE_OWNERSHIPS = new Set<Ownership>(['owned', 'physical', 'game_key_card'])

interface AppState {
  tab: Tab
  scope: LibraryScope
  view: LibraryView
  query: string
  platform: Platform | 'all'
  ownership: Ownership | 'all'
  status: PlayStatus | 'all'
  sort: SortKey
  limit: number
  recordingQuery: string
}

const state: AppState = {
  tab: 'overview',
  scope: 'core',
  view: 'grid',
  query: '',
  platform: 'all',
  ownership: 'all',
  status: 'all',
  sort: 'featured',
  limit: 60,
  recordingQuery: '',
}

let catalog: Catalog | null = null
let gameBySlug = new Map<string, CatalogGame>()
let isComposing = false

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

function posterMarkup(game: CatalogGame): string {
  const firstVideo = game.recordings[0]
  const fallbackSrc = game.headerUrl ?? (firstVideo ? ytThumbUrl(firstVideo.id) : '')
  const primarySrc = game.coverUrl ?? fallbackSrc
  const platformTag =
    game.platforms.length > 0
      ? game.platforms.map((p) => PLATFORM_LABELS[p]).join(', ')
      : OWNERSHIP_LABELS[game.primaryOwnership]

  if (primarySrc) {
    const isLandscape = !game.coverUrl
    return `<img src="${escapeHtml(primarySrc)}" data-fallback="${escapeHtml(fallbackSrc)}" data-title="${escapeHtml(game.title)}" data-platform="${escapeHtml(platformTag)}" alt="${escapeHtml(game.title)} cover" loading="lazy" class="${isLandscape ? 'is-landscape' : ''}" />`
  }

  return `<div class="poster-fallback">
    <span class="poster-fallback-platform">${escapeHtml(platformTag)}</span>
    <span class="poster-fallback-title">${escapeHtml(game.title)}</span>
  </div>`
}

function posterCardMarkup(game: CatalogGame): string {
  const videoBadge =
    game.recordings.length > 0
      ? `<span class="poster-badge tabular">${game.recordings.length} vid</span>`
      : ''
  const statusBadge =
    game.status === 'playing'
      ? '<span class="poster-status">Playing</span>'
      : game.status === 'completed'
        ? '<span class="poster-status">Completed</span>'
        : ''
  const leftMeta =
    game.playtimeMinutes > 0
      ? formatHours(game.playtimeMinutes)
      : game.platforms.length > 0
        ? PLATFORM_LABELS[game.platforms[0]]
        : OWNERSHIP_LABELS[game.primaryOwnership]
  const rightMeta =
    game.rating !== undefined
      ? `${game.rating.toFixed(1)} / 5`
      : game.lastRecordedAt
        ? game.lastRecordedAt
        : game.copies.length > 1
          ? `${game.copies.length} copies`
          : OWNERSHIP_LABELS[game.primaryOwnership]

  return `<button type="button" class="poster-card" data-open-game="${escapeHtml(game.slug)}">
    <div class="poster-media">
      ${posterMarkup(game)}
      ${videoBadge}
      ${statusBadge}
    </div>
    <div class="poster-body">
      <div class="poster-title" title="${escapeHtml(game.title)}">${escapeHtml(game.title)}</div>
      <div class="poster-meta tabular">
        <span>${escapeHtml(leftMeta)}</span>
        <span>${escapeHtml(rightMeta)}</span>
      </div>
    </div>
  </button>`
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
    <section class="kpi-grid" aria-label="Library summary">
      <div class="kpi-card">
        <div class="kpi-label">Unique Games</div>
        <div class="kpi-value tabular">${cat.summary.uniqueGames.toLocaleString()}</div>
        <div class="kpi-sub tabular">${cat.summary.coreGames.toLocaleString()} core, ${cat.summary.totalCopies.toLocaleString()} total copies</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Tracked Playtime</div>
        <div class="kpi-value tabular">${formatHours(cat.summary.totalPlaytimeMinutes)}</div>
        <div class="kpi-sub tabular">${cat.summary.playingCount} playing, ${cat.summary.completedCount} completed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">@ChannelGWD Videos</div>
        <div class="kpi-value tabular">${cat.summary.totalRecordings.toLocaleString()}</div>
        <div class="kpi-sub tabular">${formatTotalRecordingHours(cat.summary.totalRecordingDurationSec)} recorded footage</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Linked Coverage</div>
        <div class="kpi-value tabular">${cat.summary.matchedRecordings.toLocaleString()} / ${cat.summary.totalRecordings.toLocaleString()}</div>
        <div class="kpi-sub tabular">${cat.sources.length} connected sources</div>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <h2 class="section-title">Active &amp; Recently Recorded</h2>
        <button type="button" class="section-link" data-jump-tab="library">Open full library</button>
      </div>
      <div class="poster-grid">
        ${nowPlaying.map(posterCardMarkup).join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <h2 class="section-title">Latest on ${escapeHtml(cat.channel.handle)}</h2>
        <button type="button" class="section-link" data-jump-tab="recordings">All recordings</button>
      </div>
      <div class="video-grid">
        ${recentVideos
          .map((item) => {
            const vidId = item.url ? (new URL(item.url).searchParams.get('v') ?? '') : ''
            return `<article class="video-card">
              <a class="video-thumb" href="${escapeHtml(item.url ?? '#')}" target="_blank" rel="noopener noreferrer">
                ${vidId ? `<img src="${escapeHtml(ytThumbUrl(vidId))}" alt="${escapeHtml(item.title)}" loading="lazy" />` : ''}
                ${item.durationSec ? `<span class="video-duration tabular">${escapeHtml(formatDurationSec(item.durationSec))}</span>` : ''}
              </a>
              <div class="video-body">
                <a class="video-title" href="${escapeHtml(item.url ?? '#')}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>
                <div class="video-meta tabular">
                  <span>${escapeHtml(item.date)}</span>
                  ${item.slug ? `<button type="button" class="section-link" data-open-game="${escapeHtml(item.slug)}">Game details</button>` : ''}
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
          <h2 class="section-title">Most Played</h2>
        </div>
        <ol class="rank-list">
          ${mostPlayed
            .map(
              (g) => `<li class="rank-item">
                <button type="button" class="rank-btn" data-open-game="${escapeHtml(g.slug)}">${escapeHtml(g.title)}</button>
                <span class="rank-val tabular">${escapeHtml(formatHours(g.playtimeMinutes))}</span>
              </li>`,
            )
            .join('')}
        </ol>
      </div>
      <div class="panel">
        <div class="section-header">
          <h2 class="section-title">Most Recorded on @ChannelGWD</h2>
        </div>
        <ol class="rank-list">
          ${mostRecorded
            .map(
              (g) => `<li class="rank-item">
                <button type="button" class="rank-btn" data-open-game="${escapeHtml(g.slug)}">${escapeHtml(g.title)}</button>
                <span class="rank-val tabular">${g.recordings.length} videos, ${escapeHtml(formatTotalRecordingHours(g.recordingDurationSec))}</span>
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
  const filtered = cat.games.filter((g) => {
    if (state.scope === 'core' && !isCoreGame(g)) return false
    if (state.scope === 'recorded' && g.recordings.length === 0) return false
    if (state.platform !== 'all' && !g.platforms.includes(state.platform)) return false
    if (state.ownership !== 'all' && !g.copies.some((c) => c.ownership === state.ownership)) {
      if (!(state.ownership === 'recorded_only' && g.primaryOwnership === 'recorded_only')) {
        return false
      }
    }
    if (state.status !== 'all' && g.status !== state.status) return false
    if (q) {
      const hay = [
        g.title,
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
    switch (state.sort) {
      case 'playtime':
        return b.playtimeMinutes - a.playtimeMinutes || a.title.localeCompare(b.title)
      case 'recordings':
        return (
          b.recordings.length - a.recordings.length ||
          b.recordingDurationSec - a.recordingDurationSec ||
          a.title.localeCompare(b.title)
        )
      case 'recent':
        return (
          (b.lastPlayedAt ?? b.acquiredAt ?? '').localeCompare(
            a.lastPlayedAt ?? a.acquiredAt ?? '',
          ) || a.title.localeCompare(b.title)
        )
      case 'title':
        return a.title.localeCompare(b.title)
      default:
        return 0
    }
  })

  return filtered
}

function renderLibraryResults(cat: Catalog): string {
  const filtered = getFilteredGames(cat)
  const visible = filtered.slice(0, state.limit)
  const body =
    visible.length === 0
      ? '<div class="empty-state">No games match the current filters. Try switching scope to All or clearing search.</div>'
      : state.view === 'grid'
        ? `<div class="poster-grid">${visible.map(posterCardMarkup).join('')}</div>`
        : `<div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Game</th>
                  <th>Platforms</th>
                  <th>Accounts</th>
                  <th>Ownership</th>
                  <th>Playtime</th>
                  <th>Videos</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${visible
                  .map((g) => {
                    const accounts = Array.from(new Set(g.copies.map((c) => c.account)))
                    return `<tr data-open-game="${escapeHtml(g.slug)}">
                      <td><strong>${escapeHtml(g.title)}</strong></td>
                      <td><div class="pill-list">${g.platforms.map((p) => `<span class="pill">${PLATFORM_LABELS[p]}</span>`).join('') || '<span class="pill">Video</span>'}</div></td>
                      <td>${escapeHtml(accounts.join(', ') || 'Recorded')}</td>
                      <td>${escapeHtml(OWNERSHIP_LABELS[g.primaryOwnership])}</td>
                      <td class="tabular">${g.playtimeMinutes > 0 ? escapeHtml(formatHours(g.playtimeMinutes)) : '—'}</td>
                      <td class="tabular">${g.recordings.length > 0 ? String(g.recordings.length) : '—'}</td>
                      <td>${escapeHtml(STATUS_LABELS[g.status])}</td>
                    </tr>`
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`

  const loadMore =
    visible.length < filtered.length
      ? `<div class="load-more-wrap"><button type="button" class="btn" id="load-more-btn">Show more (${(filtered.length - visible.length).toLocaleString()} remaining)</button></div>`
      : ''

  return `
    <div class="results-bar tabular">
      <span>Showing ${visible.length.toLocaleString()} of ${filtered.length.toLocaleString()} games</span>
    </div>
    ${body}
    ${loadMore}
  `
}

function renderLibrary(cat: Catalog): string {
  const platformOptions = (Object.keys(PLATFORM_LABELS) as Platform[])
    .filter((p) => cat.summary.platformCounts[p] > 0)
    .map(
      (p) =>
        `<option value="${p}" ${state.platform === p ? 'selected' : ''}>${PLATFORM_LABELS[p]} (${cat.summary.platformCounts[p]})</option>`,
    )
    .join('')

  const ownershipOptions = (Object.keys(OWNERSHIP_LABELS) as Ownership[])
    .filter((o) => cat.summary.ownershipCounts[o] > 0)
    .map(
      (o) =>
        `<option value="${o}" ${state.ownership === o ? 'selected' : ''}>${OWNERSHIP_LABELS[o]} (${cat.summary.ownershipCounts[o]})</option>`,
    )
    .join('')

  const statusOptions = (Object.keys(STATUS_LABELS) as PlayStatus[])
    .map(
      (s) =>
        `<option value="${s}" ${state.status === s ? 'selected' : ''}>${STATUS_LABELS[s]}</option>`,
    )
    .join('')

  return `
    <div class="toolbar">
      <div class="segmented" role="group" aria-label="Library scope">
        <button type="button" class="seg-btn" data-scope="core" aria-pressed="${state.scope === 'core'}">Core</button>
        <button type="button" class="seg-btn" data-scope="recorded" aria-pressed="${state.scope === 'recorded'}">Recorded</button>
        <button type="button" class="seg-btn" data-scope="all" aria-pressed="${state.scope === 'all'}">All</button>
      </div>
      <input id="library-search" class="search-input" type="search" placeholder="Search title, account, or playlist (/)" value="${escapeHtml(state.query)}" aria-label="Search games" />
      <select id="filter-platform" class="filter-select" aria-label="Filter by platform">
        <option value="all">All platforms</option>
        ${platformOptions}
      </select>
      <select id="filter-ownership" class="filter-select" aria-label="Filter by ownership">
        <option value="all">All ownership</option>
        ${ownershipOptions}
      </select>
      <select id="filter-status" class="filter-select" aria-label="Filter by status">
        <option value="all">All statuses</option>
        ${statusOptions}
      </select>
      <select id="filter-sort" class="filter-select" aria-label="Sort games">
        <option value="featured" ${state.sort === 'featured' ? 'selected' : ''}>Sort: Featured</option>
        <option value="playtime" ${state.sort === 'playtime' ? 'selected' : ''}>Sort: Playtime</option>
        <option value="recordings" ${state.sort === 'recordings' ? 'selected' : ''}>Sort: Recordings</option>
        <option value="recent" ${state.sort === 'recent' ? 'selected' : ''}>Sort: Recently active</option>
        <option value="title" ${state.sort === 'title' ? 'selected' : ''}>Sort: Title A to Z</option>
      </select>
      <div class="segmented" role="group" aria-label="Layout view">
        <button type="button" class="seg-btn" data-view="grid" aria-pressed="${state.view === 'grid'}">Grid</button>
        <button type="button" class="seg-btn" data-view="table" aria-pressed="${state.view === 'table'}">Table</button>
      </div>
    </div>
    <div id="library-results">${renderLibraryResults(cat)}</div>
  `
}

function renderRecordingsResults(cat: Catalog): string {
  const q = state.recordingQuery.trim().toLowerCase()
  const items = cat.activity.filter((item) => {
    if (!q) return true
    return `${item.gameTitle} ${item.title} ${item.date}`.toLowerCase().includes(q)
  })

  const byMonth = new Map<string, typeof items>()
  for (const item of items) {
    const month = item.date.slice(0, 7) || 'Undated'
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
            .map(
              (r) => `<div class="diary-row">
                <span class="diary-date tabular">${escapeHtml(r.date)}</span>
                <div class="diary-main">
                  ${r.slug ? `<button type="button" class="rank-btn diary-game" data-open-game="${escapeHtml(r.slug)}">${escapeHtml(r.gameTitle)}</button>` : `<span class="diary-game">${escapeHtml(r.gameTitle)}</span>`}
                  <span class="diary-sub">${escapeHtml(r.title)}${r.durationSec ? ` (${formatDurationSec(r.durationSec)})` : ''}</span>
                </div>
                ${r.url ? `<a class="diary-action" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Watch</a>` : ''}
              </div>`,
            )
            .join('')}
        </div>
      </section>`,
    )
    .join('')

  return sections || '<div class="empty-state">No recordings match this search.</div>'
}

function renderRecordings(cat: Catalog): string {
  return `
    <div class="toolbar">
      <input id="recording-search" class="search-input" type="search" placeholder="Filter recordings and diary by game or date" value="${escapeHtml(state.recordingQuery)}" aria-label="Filter recordings" />
      <a class="btn" href="${escapeHtml(cat.channel.url)}" target="_blank" rel="noopener noreferrer">Open ${escapeHtml(cat.channel.handle)}</a>
    </div>
    <div id="recordings-results">${renderRecordingsResults(cat)}</div>
  `
}

function renderSources(cat: Catalog): string {
  const modeLabel: Record<string, string> = {
    ci: 'Automated CI',
    'local-cli': 'Local CLI',
    'local-browser': 'Local Browser',
    'notion-migration': 'Notion Import',
  }

  return `
    <section class="section">
      <div class="section-header">
        <h2 class="section-title">Data Sources &amp; Sync Freshness</h2>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Sync Mode</th>
              <th>Items</th>
              <th>Last Synced</th>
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
        <h2 class="section-title">Platform Breakdown</h2>
      </div>
      <div class="kpi-grid">
        ${(Object.keys(PLATFORM_LABELS) as Platform[])
          .filter((p) => cat.summary.platformCounts[p] > 0)
          .map(
            (p) => `<div class="kpi-card">
              <div class="kpi-label">${PLATFORM_LABELS[p]}</div>
              <div class="kpi-value tabular">${cat.summary.platformCounts[p].toLocaleString()}</div>
              <div class="kpi-sub">unique titles</div>
            </div>`,
          )
          .join('')}
      </div>
    </section>
  `
}

function openGameDialog(slug: string): void {
  const game = gameBySlug.get(slug)
  if (!game) return

  const copiesMarkup =
    game.copies.length > 0
      ? `<div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Platform</th>
                <th>Account</th>
                <th>Ownership</th>
                <th>Playtime</th>
                <th>Price</th>
                <th>Acquired</th>
              </tr>
            </thead>
            <tbody>
              ${game.copies
                .map(
                  (c) => `<tr>
                    <td>${escapeHtml(PLATFORM_LABELS[c.platform])}</td>
                    <td>${escapeHtml(c.account)}</td>
                    <td>${escapeHtml(OWNERSHIP_LABELS[c.ownership])}</td>
                    <td class="tabular">${c.playtimeMinutes ? escapeHtml(formatHours(c.playtimeMinutes)) : '—'}</td>
                    <td class="tabular">${escapeHtml(c.price ?? '—')}</td>
                    <td class="tabular">${escapeHtml(c.acquiredAt ?? '—')}</td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>`
      : '<p class="diary-sub">Logged from @ChannelGWD gameplay recordings with no digital store copy tracked yet.</p>'

  const playlistsMarkup =
    game.playlists.length > 0
      ? `<div class="pill-list" style="margin-bottom: 12px;">
          ${game.playlists
            .map(
              (pl) =>
                `<a class="pill" href="${escapeHtml(pl.url)}" target="_blank" rel="noopener noreferrer">Playlist: ${escapeHtml(pl.title)} (${pl.videoCount})</a>`,
            )
            .join('')}
        </div>`
      : ''

  const recordingsMarkup =
    game.recordings.length > 0
      ? `<div class="diary-list">
          ${game.recordings
            .map(
              (r) => `<div class="diary-row">
                <span class="diary-date tabular">${escapeHtml(r.date ?? '—')}</span>
                <div class="diary-main">
                  <span class="diary-game">${escapeHtml(r.title)}</span>
                  <span class="diary-sub tabular">${escapeHtml(formatDurationSec(r.durationSec) || r.kind)}</span>
                </div>
                <a class="diary-action" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Watch</a>
              </div>`,
            )
            .join('')}
        </div>`
      : '<p class="diary-sub">No recordings linked from @ChannelGWD yet.</p>'

  dialogContentEl.innerHTML = `
    <div class="dialog-top">
      <div class="dialog-poster">${posterMarkup(game)}</div>
      <div>
        <h2 id="dialog-title" class="dialog-title">${escapeHtml(game.title)}</h2>
        <div class="pill-list">
          <span class="pill">${escapeHtml(STATUS_LABELS[game.status])}</span>
          <span class="pill">${escapeHtml(OWNERSHIP_LABELS[game.primaryOwnership])}</span>
          ${game.rating !== undefined ? `<span class="pill tabular">${game.rating.toFixed(1)} / 5</span>` : ''}
          ${game.steamAppId ? `<a class="pill" href="https://store.steampowered.com/app/${game.steamAppId}" target="_blank" rel="noopener noreferrer">Steam Store</a>` : ''}
        </div>
        <div class="dialog-stats tabular">
          <span>Playtime: <strong>${escapeHtml(formatHours(game.playtimeMinutes))}</strong></span>
          <span>Recordings: <strong>${game.recordings.length}</strong>${game.recordingDurationSec > 0 ? ` (${escapeHtml(formatTotalRecordingHours(game.recordingDurationSec))})` : ''}</span>
          ${game.lastPlayedAt ? `<span>Last active: <strong>${escapeHtml(game.lastPlayedAt)}</strong></span>` : ''}
        </div>
        ${game.review ? `<p style="margin-top: 12px; font-size: 0.875rem;">${escapeHtml(game.review)}</p>` : ''}
      </div>
      <button type="button" class="icon-btn" id="dialog-close">Close</button>
    </div>

    <div class="dialog-section">
      <h3>Copies (${game.copies.length})</h3>
      ${copiesMarkup}
    </div>

    <div class="dialog-section">
      <h3>@ChannelGWD Recordings (${game.recordings.length})</h3>
      ${playlistsMarkup}
      ${recordingsMarkup}
    </div>
  `

  attachImageFallbacks(dialogContentEl)
  dialogContentEl.querySelector('#dialog-close')?.addEventListener('click', () => dialogEl.close())
  dialogEl.showModal()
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
}

function wireOpenGameHandlers(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-open-game]').forEach((el) => {
    el.addEventListener('click', () => {
      const slug = el.dataset.openGame
      if (slug) openGameDialog(slug)
    })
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
    state.limit = 60
    updateLibraryResults()
  })
  appEl.querySelector<HTMLSelectElement>('#filter-ownership')?.addEventListener('change', (e) => {
    state.ownership = (e.target as HTMLSelectElement).value as Ownership | 'all'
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
  try {
    const res = await fetch('./data/catalog.json')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    catalog = (await res.json()) as Catalog
    gameBySlug = new Map(catalog.games.map((g) => [g.slug, g]))
    footerMetaEl.textContent = `Updated ${formatShortDate(catalog.generatedAt)} — ${catalog.summary.uniqueGames.toLocaleString()} games, ${catalog.summary.totalRecordings.toLocaleString()} recordings`
    render()
  } catch (err) {
    appEl.innerHTML = `<div class="error-state">Failed to load catalog data (${escapeHtml(String(err))}). Refresh the page to try again.</div>`
  }
}

void boot()
