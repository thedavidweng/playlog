import type {
  CatalogActivityItem,
  CatalogGame,
  DeckStatus,
  Ownership,
  Platform,
  ProtonTier,
} from '../types'
import type { Stage } from './stage'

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
    physical: 'Physical',
    game_key_card: 'Game-Key Card',
    dumped: 'Dumped',
    free_claim: 'Claimed free',
    family_shared: 'Family sharing',
    subscription: 'Subscription',
    recorded_only: 'Recordings only',
  },
  zh: {
    owned: '数字购买',
    physical: '实体版',
    game_key_card: '钥匙卡',
    dumped: '转储',
    free_claim: '免费领取',
    family_shared: '家庭共享',
    subscription: '订阅',
    recorded_only: '仅录像',
  },
}

export const STAGE_LABELS: Record<Lang, Record<Stage, string>> = {
  en: {
    playing: 'Playing',
    unfinished: 'Unfinished',
    unplayed: 'Not started',
    completed: 'Finished',
    endless: 'No ending',
    shelved: 'Shelved',
    dropped: 'Dropped',
    wishlist: 'Wishlist',
    utility: 'Software',
  },
  zh: {
    playing: '在玩',
    unfinished: '没玩完',
    unplayed: '没开始',
    completed: '已通关',
    endless: '没有结局',
    shelved: '搁置',
    dropped: '弃坑',
    wishlist: '愿望单',
    utility: '软件',
  },
}

export const PROTON_LABELS: Record<Lang, Record<ProtonTier, string>> = {
  en: {
    native: 'Native',
    platinum: 'Runs perfectly',
    gold: 'Runs perfectly after tweaks',
    silver: 'Runs with minor issues',
    bronze: 'Runs, often crashes',
    borked: 'Does not run',
  },
  zh: {
    native: '原生支持',
    platinum: '完美运行',
    gold: '调整后完美运行',
    silver: '能玩，有小问题',
    bronze: '能运行，常崩溃',
    borked: '无法运行',
  },
}

export const PROTON_TIERS: Record<Lang, Record<ProtonTier, string>> = {
  en: {
    native: 'Native',
    platinum: 'Platinum',
    gold: 'Gold',
    silver: 'Silver',
    bronze: 'Bronze',
    borked: 'Borked',
  },
  zh: {
    native: '原生',
    platinum: '白金',
    gold: '金牌',
    silver: '银牌',
    bronze: '铜牌',
    borked: 'Borked',
  },
}

export const DECK_LABELS: Record<Lang, Record<DeckStatus, string>> = {
  en: { verified: 'Verified', playable: 'Playable', unsupported: 'Unsupported' },
  zh: { verified: '已验证', playable: '可玩', unsupported: '不支持' },
}

export const SYNC_MODE_LABELS: Record<Lang, Record<string, string>> = {
  en: {
    ci: 'Daily',
    'local-cli': 'By hand, command line',
    'local-browser': 'By hand, browser',
  },
  zh: {
    ci: '每天自动',
    'local-cli': '手动，命令行',
    'local-browser': '手动，浏览器',
  },
}

const n = (value: number) => value.toLocaleString('en-US')

export const UI_COPY = {
  en: {
    pageTitle: 'Playlog',
    navAria: 'Main',
    navPlaying: 'Playing',
    navLibrary: 'Library',
    navRecordings: 'Recordings',
    search: 'Search games',
    langButton: '中文',
    langButtonTitle: '切换到中文',
    themeButtonTitle: 'Switch between light and dark',
    loading: 'Loading games…',
    loadError: (err: string) => `Could not load the games (${err}). Refresh the page to try again.`,
    footerMeta: (date: string) => `Updated ${date}`,
    footerData: 'Data',
    footerRepo: 'GitHub',
    playingHint: (days: number) =>
      `Played or recorded in the last ${days} days, or marked as playing`,
    playingEmpty: (days: number) => `Nothing played in the last ${days} days`,
    unfinished: 'Unfinished',
    latestRecordings: 'Latest recordings',
    mostPlayed: 'Most played',
    mostRecorded: 'Most recorded',
    platforms: 'My games by platform',
    seeAll: 'See all',
    seeAllCount: (count: number) => `See all ${n(count)}`,
    totalPlaytime: (hours: string) => `${hours} in total`,
    gamesCount: (count: number) => (count === 1 ? '1 game' : `${n(count)} games`),
    recordingsCount: (count: number) => (count === 1 ? '1 recording' : `${n(count)} recordings`),
    lastPlayed: 'Last played',
    lastPlayedOn: (date: string) => `Last played ${date}`,
    lastRecordedOn: (date: string) => `Last recorded ${date}`,
    uploadedOn: (date: string) => `Uploaded ${date}`,
    today: 'today',
    yesterday: 'yesterday',
    neverPlayed: 'Not played',
    noDate: 'Date unknown',
    noData: 'No data',
    hours: (value: string) => `${value} h`,
    hoursRecorded: (hours: string) => `${hours} recorded`,
    mainLeft: (main: string, left: string) => `Main story ${main}, about ${left} left`,
    mainAtMost: (main: string, left: string) => `Main story ${main}, at most ${left} left`,
    timeLeft: (left: string) => `${left} left`,
    timeLeftAtMost: (left: string) => `Up to ${left} left`,
    pastMain: 'Past story length',
    mainOnly: (main: string) => `Main story ${main}`,
    mainPassed: (main: string) => `Past the ${main} main story length`,
    progressAria: 'Playtime against main story length',
    searchPlaceholder: 'Title, account or initials',
    allStages: 'All',
    stageAria: 'Progress',
    filterPlatform: 'Platform',
    filterHolding: 'Ownership',
    filterAccount: 'Account',
    filterLinux: 'Linux',
    anySystem: 'Any system',
    runsOnLinux: 'Runs on Linux',
    linuxNative: 'Native version',
    linuxProton: (tier: string, reports: number) =>
      `${tier}, ${reports === 1 ? '1 report' : `${n(reports)} reports`}`,
    linuxUnknown: 'No reports yet',
    sortAria: 'Sort by',
    anyPlatform: 'All platforms',
    anyAccount: 'All accounts',
    holdingMine: 'My games',
    holdingAll: 'With subscriptions and family',
    holdingRecorded: 'With recordings',
    sortRecent: 'Last played',
    sortPlaytime: 'Most played',
    sortShortest: 'Least time left',
    sortRecordings: 'Most recorded',
    sortTitle: 'Title',
    viewGrid: 'Covers',
    viewList: 'List',
    viewAria: 'Layout',
    clearFilters: 'Clear',
    emptyLibrary: 'No games match',
    showMore: (remaining: number) => `Show more (${n(remaining)} left)`,
    recordingSearchPlaceholder: 'Game, video title or date',
    recordingSearchAria: 'Search recordings',
    emptyRecordings: 'No recordings match',
    channel: 'YouTube channel',
    unlisted: 'Unlisted',
    subscriptionOn: (platform: string) => `${platform} subscription`,
    familyOn: (platform: string) => `${platform} family sharing`,
    statPlayed: 'Played',
    statRecorded: 'Recorded',
    statMain: 'Main story',
    statExtra: 'With extras',
    statComplete: 'Everything',
    timesFromIgdb: 'Story lengths are IGDB averages',
    lookUp: 'Look up',
    searchOn: (name: string) => `Search ${name}`,
    owned: 'Owned on',
    available: 'Also playable through',
    notOwned: 'No copy on record, only recordings',
    bundle: (title: string) => `Part of ${title}`,
    bundleTime: (title: string) => `Part of ${title}, playtime covers the whole bundle`,
    acquired: (date: string) => `Added ${date}`,
    store: 'Store',
    recordings: 'Recordings',
    playlist: (title: string) => `Playlist: ${title}`,
    close: 'Close',
    dataTitle: 'Data',
    colSource: 'Source',
    colSyncMode: 'Updates',
    colItems: 'Items',
    colLastSynced: 'Last update',
    exports: 'Download as CSV',
  },
  zh: {
    pageTitle: 'Playlog',
    navAria: '主导航',
    navPlaying: '在玩',
    navLibrary: '游戏库',
    navRecordings: '录像',
    search: '搜索游戏',
    langButton: 'EN',
    langButtonTitle: 'Switch to English',
    themeButtonTitle: '切换浅色和深色',
    loading: '正在加载游戏…',
    loadError: (err: string) => `游戏数据加载失败（${err}），请刷新页面重试。`,
    footerMeta: (date: string) => `更新于 ${date}`,
    footerData: '数据',
    footerRepo: 'GitHub',
    playingHint: (days: number) => `最近 ${days} 天玩过或录过，或标记为在玩`,
    playingEmpty: (days: number) => `最近 ${days} 天没有玩过游戏`,
    unfinished: '没玩完',
    latestRecordings: '最新录像',
    mostPlayed: '玩得最久',
    mostRecorded: '录得最多',
    platforms: '各平台的游戏',
    seeAll: '查看全部',
    seeAllCount: (count: number) => `全部 ${n(count)} 款`,
    totalPlaytime: (hours: string) => `共 ${hours}`,
    gamesCount: (count: number) => `${n(count)} 款游戏`,
    recordingsCount: (count: number) => `${n(count)} 个录像`,
    lastPlayed: '上次玩',
    lastPlayedOn: (date: string) => `上次玩：${date}`,
    lastRecordedOn: (date: string) => `最近录像：${date}`,
    uploadedOn: (date: string) => `${date}上传`,
    today: '今天',
    yesterday: '昨天',
    neverPlayed: '没玩过',
    noDate: '日期未知',
    noData: '无数据',
    hours: (value: string) => `${value} 小时`,
    hoursRecorded: (hours: string) => `录像 ${hours}`,
    mainLeft: (main: string, left: string) => `主线 ${main}，约剩 ${left}`,
    mainAtMost: (main: string, left: string) => `主线 ${main}，最多还剩 ${left}`,
    timeLeft: (left: string) => `约剩 ${left}`,
    timeLeftAtMost: (left: string) => `最多剩 ${left}`,
    pastMain: '已超过主线时长',
    mainOnly: (main: string) => `主线 ${main}`,
    mainPassed: (main: string) => `已超过主线时长 ${main}`,
    progressAria: '已玩时长占主线时长的比例',
    searchPlaceholder: '游戏名、账号或英文缩写',
    allStages: '全部',
    stageAria: '进度',
    filterPlatform: '平台',
    filterHolding: '拥有方式',
    filterAccount: '账号',
    filterLinux: 'Linux',
    anySystem: '不限系统',
    runsOnLinux: 'Linux 能玩',
    linuxNative: '有原生版本',
    linuxProton: (tier: string, reports: number) => `${tier}，${n(reports)} 份报告`,
    linuxUnknown: '还没有报告',
    sortAria: '排序',
    anyPlatform: '全部平台',
    anyAccount: '全部账号',
    holdingMine: '我的游戏',
    holdingAll: '含订阅和家庭共享',
    holdingRecorded: '有录像',
    sortRecent: '最近玩过',
    sortPlaytime: '玩得最久',
    sortShortest: '剩余时长最短',
    sortRecordings: '录像最多',
    sortTitle: '名称',
    viewGrid: '封面',
    viewList: '列表',
    viewAria: '显示方式',
    clearFilters: '清除筛选',
    emptyLibrary: '没有符合条件的游戏',
    showMore: (remaining: number) => `显示更多（还有 ${n(remaining)} 款）`,
    recordingSearchPlaceholder: '游戏名、视频标题或日期',
    recordingSearchAria: '搜索录像',
    emptyRecordings: '没有符合条件的录像',
    channel: 'YouTube 频道',
    unlisted: '不公开列出',
    subscriptionOn: (platform: string) => `${platform} 订阅`,
    familyOn: (platform: string) => `${platform} 家庭共享`,
    statPlayed: '已玩',
    statRecorded: '录像时长',
    statMain: '主线',
    statExtra: '主线加支线',
    statComplete: '全收集',
    timesFromIgdb: '通关时长为 IGDB 平均值',
    lookUp: '查资料',
    searchOn: (name: string) => `搜索 ${name}`,
    owned: '拥有的平台',
    available: '还可以这样玩',
    notOwned: '没有拥有记录，只有录像',
    bundle: (title: string) => `来自合集 ${title}`,
    bundleTime: (title: string) => `来自合集 ${title}，时长按整个合集计算`,
    acquired: (date: string) => `${date} 入库`,
    store: '商店',
    recordings: '录像',
    playlist: (title: string) => `播放列表：${title}`,
    close: '关闭',
    dataTitle: '数据',
    colSource: '来源',
    colSyncMode: '更新方式',
    colItems: '条目',
    colLastSynced: '最近更新',
    exports: '下载 CSV',
  },
}

export type Copy = (typeof UI_COPY)['en']
