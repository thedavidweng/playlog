export const PLATFORMS = [
  'steam',
  'epic',
  'gog',
  'xbox',
  'playstation',
  'nintendo-switch',
  'psp',
  'ps1',
  'ps2',
  'ps3',
  'ps4',
  'ps5',
  'n64',
  'wii',
  'wii-u',
  'amazon-games',
  'amazon-luna',
  'ea',
  'ubisoft',
  'meta-quest',
  'ios',
  'other',
] as const

export type Platform = (typeof PLATFORMS)[number]

export const OWNERSHIPS = [
  'owned',
  'free_claim',
  'family_shared',
  'subscription',
  'physical',
  'game_key_card',
  'dumped',
  'recorded_only',
] as const

export type Ownership = (typeof OWNERSHIPS)[number]

export const PLAY_STATUSES = [
  'playing',
  'completed',
  'backlog',
  'shelved',
  'dropped',
  'wishlist',
] as const

export type PlayStatus = (typeof PLAY_STATUSES)[number]

export type SyncMode = 'ci' | 'local-cli' | 'local-browser' | 'notion-migration'

export interface SourceCopy {
  title: string
  platform: Platform
  account: string
  ownership: Ownership
  externalId?: string
  storeUrl?: string
  coverUrl?: string
  playtimeMinutes?: number
  lastPlayedAt?: string
  acquiredAt?: string
  price?: string
  statusHint?: PlayStatus
  note?: string
  bundleTitle?: string
}

export interface SourceSnapshot {
  source: Platform | 'local-archive' | 'xbox-gamepass' | 'retroachievements'
  syncedAt: string
  syncMode: SyncMode
  items: SourceCopy[]
}

export interface YouTubePlaylist {
  id: string
  title: string
  url: string
  videoIds: string[]
}

export interface YouTubeVideo {
  id: string
  title: string
  url: string
  kind: 'video' | 'stream'
  privacyStatus?: 'public' | 'unlisted'
  durationSec?: number
  recordedDate?: string
  publishedAt?: string
  playlistIds: string[]
}

export interface YouTubeSnapshot {
  channelHandle?: string
  channelId: string
  channelTitle: string
  syncedAt: string
  playlists: YouTubePlaylist[]
  videos: YouTubeVideo[]
}

export interface CuratedGameEntry {
  title?: string
  titleEn?: string
  titleZh?: string
  status?: PlayStatus
  rating?: number
  review?: string
  tags?: string[]
  completedAt?: string
  manualCopies?: SourceCopy[]
  copyOverrides?: Array<{
    platform: Platform
    account?: string
    ownership?: Ownership
    note?: string
  }>
}

export interface CuratedGamesFile {
  games: Record<string, CuratedGameEntry>
}

export interface AliasesFile {
  titleMerges: Record<string, string>
  bundleExpansions?: Record<string, string[]>
  playlistToGame: Record<string, string | null>
  videoPrefixToGame: Record<string, string | null>
  videoIdToGame: Record<string, string | null>
}

export type DiaryEventKind = 'started' | 'completed' | 'replayed' | 'session' | 'dropped'

export interface DiaryEntry {
  date: string
  slug: string
  event: DiaryEventKind
  note?: string
  rating?: number
  videoId?: string
}

export interface DiaryFile {
  entries: DiaryEntry[]
}

export interface GameLinks {
  hltb?: string
  pcgamingwiki?: string
  igdb?: string
  wikipedia?: string
}

export interface TimeToBeat {
  main?: number
  extra?: number
  complete?: number
}

export type ProtonTier = 'native' | 'platinum' | 'gold' | 'silver' | 'bronze' | 'borked'
export type DeckStatus = 'verified' | 'playable' | 'unsupported'

export interface LinuxSupport {
  native?: boolean
  proton?: ProtonTier
  reports?: number
  deck?: DeckStatus
}

export interface GameMetadata {
  titleEn?: string
  titleZh?: string
  coverUrl?: string
  headerUrl?: string
  steamAppId?: number
  releaseYear?: number
  genres?: string[]
  developer?: string
  links?: GameLinks
  timeToBeat?: TimeToBeat
  linux?: LinuxSupport
}

export interface MetadataCacheFile {
  updatedAt: string
  games: Record<string, GameMetadata>
}

export interface CatalogRecording {
  id: string
  title: string
  url: string
  kind: 'video' | 'stream'
  privacyStatus?: 'public' | 'unlisted'
  recordedPlatform?: Platform
  durationSec?: number
  date?: string
  isUploadDate: boolean
  playlistTitles: string[]
}

export interface CatalogPlaylist {
  id: string
  title: string
  url: string
  videoCount: number
}

export interface CatalogGame {
  slug: string
  title: string
  titleEn?: string
  titleZh?: string
  platforms: Platform[]
  copies: SourceCopy[]
  primaryOwnership: Ownership
  status: PlayStatus
  rating?: number
  review?: string
  tags: string[]
  completedAt?: string
  playtimeMinutes: number
  lastPlayedAt?: string
  acquiredAt?: string
  steamAppId?: number
  coverUrl?: string
  headerUrl?: string
  releaseYear?: number
  links?: GameLinks
  timeToBeat?: TimeToBeat
  linux?: LinuxSupport
  genres: string[]
  recordings: CatalogRecording[]
  playlists: CatalogPlaylist[]
  recordingDurationSec: number
}

export interface CatalogActivityItem {
  date: string
  isUploadDate?: boolean
  kind: 'recording' | DiaryEventKind
  slug?: string
  gameTitle: string
  gameTitleEn?: string
  gameTitleZh?: string
  title: string
  url?: string
  privacyStatus?: 'public' | 'unlisted'
  recordedPlatform?: Platform
  durationSec?: number
  note?: string
  rating?: number
  platform?: Platform
}

export interface SourceStatusSummary {
  source: string
  syncedAt: string
  syncMode: SyncMode | 'ci'
  itemCount: number
}

export interface CatalogSummary {
  uniqueGames: number
  totalCopies: number
  coreGames: number
  playingCount: number
  completedCount: number
  totalPlaytimeMinutes: number
  totalRecordings: number
  matchedRecordings: number
  totalRecordingDurationSec: number
  platformCounts: Record<Platform, number>
  ownershipCounts: Record<Ownership, number>
}

export interface Catalog {
  generatedAt: string
  channel?: {
    handle?: string
    id: string
    title: string
    url: string
  }
  summary: CatalogSummary
  sources: SourceStatusSummary[]
  games: CatalogGame[]
  activity: CatalogActivityItem[]
  unmatchedVideoCount: number
}
