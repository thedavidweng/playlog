import type { Catalog, CatalogGame } from '../types'
import { escapeHtml } from './format'
import { type Lang, loadInitialLang, saveLang, UI_COPY } from './i18n'
import {
  DEFAULT_LIBRARY,
  ICONS,
  type LibraryState,
  renderGame,
  renderLibraryBody,
  renderLibraryShell,
  renderPlaying,
  renderRecordingsBody,
  renderRecordingsShell,
  renderSources,
  SORT_KEYS,
  type Tab,
  type ViewContext,
} from './views'

const REPO_URL: string | undefined = import.meta.env.VITE_REPO_URL
const PAGE_SIZE = 120
const LAYOUT_KEY = 'playlog-layout'
const THEME_KEY = 'playlog-theme'
const TABS: Tab[] = ['playing', 'library', 'recordings', 'sources']
const LIBRARY_KEYS = Object.keys(DEFAULT_LIBRARY) as Array<keyof LibraryState>

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const app = byId('app')
const dialog = byId<HTMLDialogElement>('game-dialog')

let lang: Lang = loadInitialLang()
let tab: Tab = 'playing'
let gameSlug: string | null = null
let library: LibraryState = { ...DEFAULT_LIBRARY }
let layout: 'grid' | 'list' = localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'
let limit = PAGE_SIZE
let recordingQuery = ''
let catalog: Catalog
let gameBySlug = new Map<string, CatalogGame>()

const context = (): ViewContext => ({
  catalog,
  lang,
  now: new Date(),
  library,
  layout,
  limit,
  recordingQuery,
})

function readRoute(): void {
  const [name = '', search = ''] = location.hash.slice(1).split('?')
  const params = new URLSearchParams(search)
  tab = TABS.includes(name as Tab) ? (name as Tab) : 'playing'
  gameSlug = params.get('game')
  if (tab === 'library') {
    library = { ...DEFAULT_LIBRARY }
    for (const key of LIBRARY_KEYS) {
      const value = params.get(key)
      if (value) library = { ...library, [key]: value }
    }
    if (!SORT_KEYS.includes(library.sort)) library.sort = DEFAULT_LIBRARY.sort
  }
}

function routeHash(game: string | null): string {
  const params = new URLSearchParams()
  if (tab === 'library') {
    for (const key of LIBRARY_KEYS) {
      if (library[key] !== DEFAULT_LIBRARY[key]) params.set(key, library[key])
    }
  }
  if (game) params.set('game', game)
  return params.size > 0 ? `#${tab}?${params}` : `#${tab}`
}

function renderChrome(): void {
  const copy = UI_COPY[lang]
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  const nav = byId('nav')
  nav.setAttribute('aria-label', copy.navAria)
  nav.innerHTML = (
    [
      ['playing', copy.navPlaying],
      ['library', copy.navLibrary],
      ['recordings', copy.navRecordings],
    ] as const
  )
    .filter(([id]) => id !== 'recordings' || !catalog || catalog.channel)
    .map(
      ([id, label]) =>
        `<a href="#${id}" ${tab === id ? 'aria-current="page"' : ''}>${ICONS[id]}<span>${label}</span></a>`,
    )
    .join('')
  byId('actions').innerHTML = `
    <button type="button" class="icon-btn" data-search aria-label="${copy.search}" title="${copy.search} (/)">${ICONS.search}</button>
    <button type="button" class="icon-btn" data-theme-toggle aria-label="${copy.themeButtonTitle}" title="${copy.themeButtonTitle}">${ICONS.theme}</button>
    <button type="button" class="icon-btn" data-lang-toggle aria-label="${copy.langButtonTitle}" title="${copy.langButtonTitle}">${copy.langButton}</button>`
  byId('footer').innerHTML = `
    <span>${catalog ? copy.footerMeta(catalog.generatedAt.slice(0, 10)) : ''}</span>
    <a class="text-link" href="#sources">${copy.footerData}</a>
    ${REPO_URL ? `<a class="text-link" href="${REPO_URL}" target="_blank" rel="noopener">${copy.footerRepo}</a>` : ''}`
}

function updateLibrary(): void {
  const body = byId('library-body')
  const focusedId = body.contains(document.activeElement) ? document.activeElement?.id : undefined
  const scrolled = ['.chips', '.filters'].map(
    (sel) => [sel, body.querySelector(sel)?.scrollLeft ?? 0] as const,
  )
  body.innerHTML = renderLibraryBody(context())
  for (const [sel, left] of scrolled) body.querySelector(sel)?.scrollTo({ left })
  if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true })
}

function renderView(): void {
  if (tab === 'library') {
    app.innerHTML = renderLibraryShell(context())
    updateLibrary()
  } else if (tab === 'recordings') {
    app.innerHTML = renderRecordingsShell(context())
    byId('recordings-body').innerHTML = renderRecordingsBody(context())
  } else {
    app.innerHTML = tab === 'sources' ? renderSources(context()) : renderPlaying(context())
  }
}

function syncDialog(): void {
  const game = gameSlug ? gameBySlug.get(gameSlug) : undefined
  document.title = game ? `${game.title}, Playlog` : UI_COPY[lang].pageTitle
  if (!game) {
    dialog.close()
    return
  }
  dialog.style.transform = ''
  dialog.innerHTML = renderGame(game, context())
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}

let renderedView = ''

function applyRoute(): void {
  readRoute()
  const view = routeHash(null)
  if (view !== renderedView) {
    const isNewTab = !renderedView.startsWith(`#${tab}`)
    renderedView = view
    limit = PAGE_SIZE
    renderChrome()
    renderView()
    if (isNewTab) window.scrollTo(0, 0)
  }
  syncDialog()
}

function setLibrary(change: Partial<LibraryState>): void {
  library = { ...library, ...change }
  limit = PAGE_SIZE
  renderedView = routeHash(null)
  history.replaceState(history.state, '', renderedView)
  updateLibrary()
}

function openGame(slug: string): void {
  history.pushState({ openedHere: true }, '', routeHash(slug))
  gameSlug = slug
  syncDialog()
}

function closeGame(): void {
  const state = history.state as { openedHere?: boolean } | null
  if (state?.openedHere) {
    history.back()
    return
  }
  history.replaceState(null, '', routeHash(null))
  gameSlug = null
  syncDialog()
}

function focusSearch(): void {
  if (tab !== 'library') {
    history.pushState(null, '', '#library')
    applyRoute()
  }
  byId<HTMLInputElement>('library-search').focus()
}

function paintThemeColor(): void {
  const color = getComputedStyle(document.body).backgroundColor
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = color
  }
}

function toggleTheme(): void {
  const root = document.documentElement
  const isLight = root.dataset.theme
    ? root.dataset.theme === 'light'
    : matchMedia('(prefers-color-scheme: light)').matches
  root.dataset.theme = isLight ? 'dark' : 'light'
  localStorage.setItem(THEME_KEY, root.dataset.theme)
  paintThemeColor()
}

function onClick(e: MouseEvent): void {
  const target = e.target as HTMLElement
  const gameLink = target.closest<HTMLElement>('[data-game]')
  if (gameLink?.dataset.game && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    e.preventDefault()
    openGame(gameLink.dataset.game)
    return
  }
  const button = target.closest<HTMLButtonElement>('button')
  if (!button) return
  const { stage, layout: nextLayout } = button.dataset
  if (stage) {
    setLibrary({ stage: stage as LibraryState['stage'] })
  } else if (nextLayout) {
    layout = nextLayout === 'list' ? 'list' : 'grid'
    localStorage.setItem(LAYOUT_KEY, layout)
    updateLibrary()
  } else if ('clear' in button.dataset) {
    setLibrary({ platform: 'all', holding: 'mine', account: 'all', linux: 'all' })
  } else if ('more' in button.dataset) {
    limit += PAGE_SIZE
    updateLibrary()
  } else if ('close' in button.dataset) {
    closeGame()
  } else if ('search' in button.dataset) {
    focusSearch()
  } else if ('themeToggle' in button.dataset) {
    toggleTheme()
  } else if ('langToggle' in button.dataset) {
    lang = lang === 'en' ? 'zh' : 'en'
    saveLang(lang)
    renderChrome()
    renderView()
  }
}

function onInput(e: Event): void {
  const input = e.target as HTMLInputElement
  if ((e as InputEvent).isComposing) return
  if (input.id === 'library-search') {
    setLibrary({ query: input.value })
  } else if (input.id === 'recording-search') {
    recordingQuery = input.value
    byId('recordings-body').innerHTML = renderRecordingsBody(context())
  }
}

function onImageError(e: Event): void {
  const img = e.target
  if (!(img instanceof HTMLImageElement)) return
  const [next, ...rest] = (img.dataset.next ?? '').split(' ')
  if (!next) {
    img.remove()
    return
  }
  img.dataset.next = rest.join(' ')
  img.src = next
}

// Releasing a captured drag fires a click on the dialog itself, which would read as a backdrop tap.
let ignoreClickUntil = 0

function enableSheetDrag(): void {
  let start: { id: number; y: number; time: number; isDragging: boolean } | null = null
  dialog.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement
    if (start || !target.closest('.sheet-head') || target.closest('button')) return
    if (!matchMedia('(max-width: 640px)').matches) return
    start = { id: e.pointerId, y: e.clientY, time: e.timeStamp, isDragging: false }
  })
  dialog.addEventListener('pointermove', (e) => {
    if (e.pointerId !== start?.id) return
    const distance = e.clientY - start.y
    if (!start.isDragging) {
      if (Math.abs(distance) < 6) return
      start.isDragging = true
      dialog.setPointerCapture(e.pointerId)
      dialog.style.transition = 'none'
    }
    dialog.style.transform = `translateY(${distance > 0 ? distance : distance / 8}px)`
  })
  const release = (e: PointerEvent) => {
    if (e.pointerId !== start?.id) return
    const distance = e.clientY - start.y
    const velocity = distance / Math.max(1, e.timeStamp - start.time)
    const { isDragging } = start
    start = null
    if (!isDragging) return
    ignoreClickUntil = e.timeStamp + 300
    dialog.style.transition = ''
    const shouldClose =
      e.type === 'pointerup' && distance > 10 && (distance > 120 || velocity > 0.4)
    dialog.style.transform = shouldClose ? 'translateY(100%)' : ''
    if (shouldClose) closeGame()
  }
  dialog.addEventListener('pointerup', release)
  dialog.addEventListener('pointercancel', release)
}

function wireEvents(): void {
  document.addEventListener('click', onClick)
  document.addEventListener('input', onInput)
  document.addEventListener('compositionend', onInput)
  document.addEventListener('error', onImageError, true)
  document.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement
    if (!el.dataset.filter) return
    const change = { [el.dataset.filter]: el.value } as Partial<LibraryState>
    setLibrary(change.platform ? { ...change, account: 'all' } : change)
  })
  document.addEventListener('keydown', (e) => {
    const isTyping = (e.target as HTMLElement).matches('input, select, textarea')
    if (e.key !== '/' || isTyping || dialog.open) return
    e.preventDefault()
    focusSearch()
  })
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && e.timeStamp > ignoreClickUntil) closeGame()
  })
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    closeGame()
  })
  window.addEventListener('popstate', applyRoute)
  enableSheetDrag()
}

async function boot(): Promise<void> {
  const copy = UI_COPY[lang]
  renderChrome()
  app.innerHTML = `<p class="empty">${copy.loading}</p>`
  try {
    const res = await fetch('./data/catalog.json')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    catalog = (await res.json()) as Catalog
  } catch (err) {
    app.innerHTML = `<p class="empty">${escapeHtml(copy.loadError(String(err)))}</p>`
    return
  }
  gameBySlug = new Map(catalog.games.map((g) => [g.slug, g]))
  wireEvents()
  applyRoute()
  if (document.documentElement.dataset.theme) paintThemeColor()
}

void boot()
