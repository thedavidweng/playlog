import type { CatalogActivityItem, CatalogGame, Ownership, Platform, PlayStatus } from '../types'

export type Lang = 'en' | 'zh'

const LANG_STORAGE_KEY = 'playlog-lang'

export function loadInitialLang(): Lang {
  const saved = localStorage.getItem(LANG_STORAGE_KEY)
  if (saved === 'en' || saved === 'zh') return saved
  const nav = (navigator.language || '').toLowerCase()
  return nav.startsWith('zh') ? 'zh' : 'en'
}

export function saveLang(lang: Lang): void {
  localStorage.setItem(LANG_STORAGE_KEY, lang)
}

export function displayGameTitle(
  game: Pick<CatalogGame, 'title' | 'titleEn' | 'titleZh'>,
  lang: Lang,
): string {
  if (lang === 'zh') {
    return game.titleZh || game.title
  }
  return game.titleEn || game.title
}

export function secondaryGameTitle(
  game: Pick<CatalogGame, 'title' | 'titleEn' | 'titleZh'>,
  lang: Lang,
): string | undefined {
  const primary = displayGameTitle(game, lang)
  const alt = lang === 'zh' ? (game.titleEn ?? game.title) : game.titleZh
  if (!alt || alt.trim().toLowerCase() === primary.trim().toLowerCase()) {
    return undefined
  }
  return alt
}

export function displayActivityGameTitle(item: CatalogActivityItem, lang: Lang): string {
  if (lang === 'zh') {
    return item.gameTitleZh || item.gameTitle
  }
  return item.gameTitleEn || item.gameTitle
}

export const PLATFORM_LABELS: Record<Lang, Record<Platform, string>> = {
  en: {
    steam: 'Steam',
    epic: 'Epic',
    gog: 'GOG',
    xbox: 'Xbox',
    playstation: 'PlayStation',
    'nintendo-switch': 'Switch',
    psp: 'PSP',
    ps1: 'PS1',
    ps2: 'PS2',
    ps3: 'PS3',
    ps4: 'PS4',
    ps5: 'PS5',
    n64: 'N64',
    wii: 'Wii',
    'wii-u': 'Wii U',
    'amazon-games': 'Amazon Games',
    'amazon-luna': 'Luna',
    ea: 'EA',
    ubisoft: 'Ubisoft',
    'meta-quest': 'Meta Quest',
    ios: 'iOS',
    other: 'Other',
  },
  zh: {
    steam: 'Steam',
    epic: 'Epic',
    gog: 'GOG',
    xbox: 'Xbox',
    playstation: 'PlayStation',
    'nintendo-switch': 'Switch',
    psp: 'PSP',
    ps1: 'PS1',
    ps2: 'PS2',
    ps3: 'PS3',
    ps4: 'PS4',
    ps5: 'PS5',
    n64: 'N64',
    wii: 'Wii',
    'wii-u': 'Wii U',
    'amazon-games': 'Amazon Games',
    'amazon-luna': 'Luna',
    ea: 'EA',
    ubisoft: '育碧',
    'meta-quest': 'Meta Quest',
    ios: 'iOS',
    other: '其他',
  },
}

export const OWNERSHIP_LABELS: Record<Lang, Record<Ownership, string>> = {
  en: {
    owned: 'Digital',
    physical: 'Physical Disc/Cart',
    game_key_card: 'Game-Key Card',
    dumped: 'Dumped',
    free_claim: 'Free Claim',
    family_shared: 'Family Shared',
    subscription: 'Subscription',
    recorded_only: 'Recorded Only',
  },
  zh: {
    owned: '数字购买',
    physical: '实体光盘/卡带',
    game_key_card: '实体钥匙卡',
    dumped: '转储',
    free_claim: '免费领取',
    family_shared: '家庭共享',
    subscription: '订阅制',
    recorded_only: '仅录像',
  },
}

export const STATUS_LABELS: Record<Lang, Record<PlayStatus, string>> = {
  en: {
    playing: 'Playing',
    completed: 'Completed',
    backlog: 'Backlog',
    shelved: 'Shelved',
    dropped: 'Dropped',
    wishlist: 'Wishlist',
  },
  zh: {
    playing: '在玩',
    completed: '已通关',
    backlog: '待玩',
    shelved: '搁置',
    dropped: '弃坑',
    wishlist: '愿望单',
  },
}

export const SYNC_MODE_LABELS: Record<Lang, Record<string, string>> = {
  en: {
    ci: 'Automated CI',
    'local-cli': 'Local CLI',
    'local-browser': 'Local Browser',
    'notion-migration': 'Notion Import',
  },
  zh: {
    ci: 'CI 自动同步',
    'local-cli': '本地 CLI',
    'local-browser': '浏览器导入',
    'notion-migration': 'Notion 迁移',
  },
}

export const UI_COPY = {
  en: {
    pageTitle: 'Playlog — Game Library & Recordings',
    navAria: 'Primary navigation',
    navOverview: 'Overview',
    navLibrary: 'Library',
    navRecordings: 'Recordings',
    navSources: 'Sources',
    langButton: '中文',
    langButtonTitle: 'Switch language to Chinese',
    themeButton: 'Theme',
    themeButtonTitle: 'Switch color theme',
    loading: 'Loading game library…',
    loadError: (err: string) =>
      `Failed to load catalog data (${err}). Refresh the page to try again.`,
    footerMeta: (date: string, games: number, recordings: number) =>
      `Updated ${date} — ${games.toLocaleString()} games, ${recordings.toLocaleString()} recordings`,
    footerDefault: 'File-first game catalog',
    footerRepo: 'GitHub Repository',
    kpiAria: 'Library summary',
    kpiUniqueGames: 'Unique Games',
    kpiUniqueGamesSub: (core: number, copies: number) =>
      `${core.toLocaleString()} core, ${copies.toLocaleString()} total copies`,
    kpiPlaytime: 'Tracked Playtime',
    kpiPlaytimeSub: (playing: number, completed: number) =>
      `${playing} playing, ${completed} completed`,
    kpiVideos: '@ChannelGWD Videos',
    kpiVideosSub: (hours: string) => `${hours} recorded footage`,
    kpiCoverage: 'Linked Coverage',
    kpiCoverageSub: (sources: number) => `${sources} connected sources`,
    sectionActive: 'Active & Recently Recorded',
    openFullLibrary: 'Open full library',
    sectionLatestOn: (handle: string) => `Latest on ${handle}`,
    allRecordings: 'All recordings',
    gameDetails: 'Game details',
    sectionMostPlayed: 'Most Played',
    sectionMostRecorded: 'Most Recorded on @ChannelGWD',
    rankVideos: (count: number, hours: string) => `${count} videos, ${hours}`,
    vidBadge: (count: number) => `${count} vid`,
    copiesCount: (count: number) => `${count} copies`,
    coverAlt: (title: string) => `${title} cover`,
    scopeAria: 'Library scope',
    scopeCore: 'Core',
    scopeRecorded: 'Recorded',
    scopeAll: 'All',
    searchPlaceholder: 'Search EN / 中文 title, account, or playlist (/)',
    searchAria: 'Search games',
    filterPlatformAria: 'Filter by platform',
    allPlatforms: 'All platforms',
    filterOwnershipAria: 'Filter by ownership format',
    allOwnership: 'All formats',
    filterAccountAria: 'Filter by source account',
    allAccounts: 'All accounts',
    filterStatusAria: 'Filter by status',
    allStatuses: 'All statuses',
    sortAria: 'Sort games',
    sortFeatured: 'Sort: Featured',
    sortPlaytime: 'Sort: Playtime',
    sortRecordings: 'Sort: Recordings',
    sortRecent: 'Sort: Recently active',
    sortTitle: 'Sort: Title A to Z',
    viewAria: 'Layout view',
    viewGrid: 'Grid',
    viewTable: 'Table',
    showingGames: (shown: number, total: number) =>
      `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} games`,
    emptyLibrary: 'No games match the current filters. Switch scope to All or clear search.',
    showMore: (remaining: number) => `Show more (${remaining.toLocaleString()} remaining)`,
    colGame: 'Game',
    colPlatforms: 'Platforms',
    colAccounts: 'Accounts',
    colOwnership: 'Ownership',
    colPlaytime: 'Playtime',
    colVideos: 'Videos',
    colStatus: 'Status',
    videoPlatformFallback: 'Video',
    recordedAccountFallback: 'Recorded',
    recordingSearchPlaceholder: 'Filter recordings and diary by game, title, or date',
    recordingSearchAria: 'Filter recordings',
    openChannel: (handle: string) => `Open ${handle}`,
    showingRecordings: (shown: number, total: number) =>
      `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} entries`,
    emptyRecordings: 'No recordings match this search.',
    undated: 'Undated',
    watch: 'Watch',
    unlisted: 'Unlisted',
    sourcesHeading: 'Data Sources & Sync Freshness',
    colSource: 'Source',
    colSyncMode: 'Sync Mode',
    colItems: 'Items',
    colLastSynced: 'Last Synced',
    backupExportsHeading: 'Automated CSV Backups (Updated by CI)',
    platformBreakdown: 'Platform Breakdown',
    uniqueTitles: 'unique titles',
    dialogClose: 'Close',
    dialogSteamStore: 'Steam Store',
    verifySubscription: 'Verify subscription',
    colLink: 'Link',
    openStore: 'Verify ↗',
    dialogPlaytime: 'Playtime',
    dialogRecordings: 'Recordings',
    dialogLastActive: 'Last active',
    dialogCopiesHeading: (count: number) => `Copies (${count})`,
    dialogRecordingsHeading: (count: number) => `@ChannelGWD Recordings (${count})`,
    colPlatform: 'Platform',
    colAccount: 'Account',
    colPrice: 'Price',
    colAcquired: 'Acquired',
    noCopies: 'Logged from @ChannelGWD gameplay recordings with no digital store copy tracked yet.',
    playlistLabel: (title: string, count: number) => `Playlist: ${title} (${count})`,
    noRecordings: 'No recordings linked from @ChannelGWD yet.',
    hoursUnit: 'h',
  },
  zh: {
    pageTitle: 'Playlog — 游戏库与录像归档',
    navAria: '主导航',
    navOverview: '概览',
    navLibrary: '游戏库',
    navRecordings: '录像日记',
    navSources: '数据源',
    langButton: 'EN',
    langButtonTitle: '切换为英文界面与英文标题',
    themeButton: '主题',
    themeButtonTitle: '切换明暗主题',
    loading: '正在加载游戏库…',
    loadError: (err: string) => `无法加载游戏目录数据（${err}），请刷新页面重试。`,
    footerMeta: (date: string, games: number, recordings: number) =>
      `更新于 ${date} — 共 ${games.toLocaleString()} 款游戏，${recordings.toLocaleString()} 条录像`,
    footerDefault: '文件优先的个人游戏目录',
    footerRepo: 'GitHub 仓库',
    kpiAria: '游戏库摘要',
    kpiUniqueGames: '收录游戏',
    kpiUniqueGamesSub: (core: number, copies: number) =>
      `${core.toLocaleString()} 款核心游戏，共 ${copies.toLocaleString()} 份副本`,
    kpiPlaytime: '累计游玩时长',
    kpiPlaytimeSub: (playing: number, completed: number) =>
      `${playing} 款在玩，${completed} 款已通关`,
    kpiVideos: '@ChannelGWD 录像',
    kpiVideosSub: (hours: string) => `累计 ${hours} 实况与片段`,
    kpiCoverage: '录像关联率',
    kpiCoverageSub: (sources: number) => `已接入 ${sources} 个数据源`,
    sectionActive: '正在游玩与近期录像',
    openFullLibrary: '查看完整游戏库',
    sectionLatestOn: (handle: string) => `${handle} 最新录像`,
    allRecordings: '查看全部录像',
    gameDetails: '游戏详情',
    sectionMostPlayed: '游玩时长排行',
    sectionMostRecorded: '@ChannelGWD 录像最多',
    rankVideos: (count: number, hours: string) => `${count} 个视频，${hours}`,
    vidBadge: (count: number) => `${count} 录像`,
    copiesCount: (count: number) => `${count} 份`,
    coverAlt: (title: string) => `${title} 封面`,
    scopeAria: '游戏库范围',
    scopeCore: '核心',
    scopeRecorded: '有录像',
    scopeAll: '全部',
    searchPlaceholder: '搜索中英文游戏名、账号或播放列表 (/)',
    searchAria: '搜索游戏',
    filterPlatformAria: '按平台筛选',
    allPlatforms: '全部平台',
    filterOwnershipAria: '按购买与媒介形式筛选',
    allOwnership: '全部媒介/形式',
    filterAccountAria: '按来源账号筛选',
    allAccounts: '全部来源账号',
    filterStatusAria: '按状态筛选',
    allStatuses: '全部状态',
    sortAria: '排序方式',
    sortFeatured: '排序：综合推荐',
    sortPlaytime: '排序：游玩时长',
    sortRecordings: '排序：录像数量',
    sortRecent: '排序：最近活跃',
    sortTitle: '排序：标题名称',
    viewAria: '视图切换',
    viewGrid: '海报墙',
    viewTable: '表格',
    showingGames: (shown: number, total: number) =>
      `显示 ${shown.toLocaleString()} / ${total.toLocaleString()} 款游戏`,
    emptyLibrary: '当前筛选条件下没有匹配的游戏，可切换至“全部”或清空搜索词。',
    showMore: (remaining: number) => `加载更多（剩余 ${remaining.toLocaleString()} 项）`,
    colGame: '游戏',
    colPlatforms: '平台',
    colAccounts: '账号',
    colOwnership: '拥有方式',
    colPlaytime: '时长',
    colVideos: '录像',
    colStatus: '状态',
    videoPlatformFallback: '录像',
    recordedAccountFallback: '频道录像',
    recordingSearchPlaceholder: '按游戏名、视频标题或日期筛选录像与日记',
    recordingSearchAria: '筛选录像',
    openChannel: (handle: string) => `前往 ${handle}`,
    showingRecordings: (shown: number, total: number) =>
      `显示 ${shown.toLocaleString()} / ${total.toLocaleString()} 条记录`,
    emptyRecordings: '没有匹配的录像记录。',
    undated: '未知日期',
    watch: '观看',
    unlisted: '不公开',
    sourcesHeading: '数据源与同步状态',
    colSource: '来源',
    colSyncMode: '同步方式',
    colItems: '条目数',
    colLastSynced: '最近同步',
    backupExportsHeading: '自动生成的 CSV 备份（随 CI 构建更新）',
    platformBreakdown: '各平台数量统计',
    uniqueTitles: '款游戏',
    dialogClose: '关闭',
    dialogSteamStore: 'Steam 商店',
    verifySubscription: '验证在库',
    colLink: '验证链接',
    openStore: '验证 ↗',
    dialogPlaytime: '游玩时长',
    dialogRecordings: '频道录像',
    dialogLastActive: '最近活跃',
    dialogCopiesHeading: (count: number) => `拥有副本 (${count})`,
    dialogRecordingsHeading: (count: number) => `@ChannelGWD 录像 (${count})`,
    colPlatform: '平台',
    colAccount: '账号',
    colPrice: '价格',
    colAcquired: '入库日期',
    noCopies: '当前来自 @ChannelGWD 频道录像记录，尚未关联数字商店副本。',
    playlistLabel: (title: string, count: number) => `播放列表：${title} (${count})`,
    noRecordings: '暂未关联 @ChannelGWD 录像。',
    hoursUnit: '小时',
  },
} as const
