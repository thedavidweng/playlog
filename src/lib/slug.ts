const EDITION_PATTERNS: RegExp[] = [
  /\s*[-:–—]\s*(complete|definitive|ultimate|goty|game of the year|deluxe|gold|standard|enhanced|remastered|collector'?s|directors? cut|anniversary|legendary|special|hd|expanded)\s+edition$/i,
  /\s+(complete|definitive|ultimate|goty|game of the year|deluxe|gold|standard|enhanced|collector'?s|anniversary|legendary|special)\s+edition$/i,
  /\s*\((complete|definitive|goty|pc|mac|steam|demo|beta|playtest)\)$/i,
  /\s+edition$/i,
]

const VIDEO_DATE_RE = /\b(20\d{2}-\d{2}-\d{2})\b/
const VIDEO_PART_RE = /\s+(?:pt\.?\s*\d+|part\s*\d+|ep\.?\s*\d+|#\d+).*$/i
const VIDEO_MODE_SUFFIX_RE =
  /\s+(?:demo|beta|open beta|playtest|trial|dmz|campaign|co-?op|multiplayer|(?<!vs\.\s)zombies|warzone|xbox|ios|clips?|edited|raw|vod|stream|livestream|live|highlights?|trailer|benchmark|test|\+)$/i
const PLAYLIST_SUFFIX_RE = /\s*[—–-]\s*(?:clips?|edited|highlights?|vods?|streams?|full)$/i

export function cleanTitle(raw: string): string {
  return raw
    .replace(/[®™©]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeKey(raw: string): string {
  const cleaned = cleanTitle(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, ' ')
    .trim()
  return cleaned
}

export function stripEdition(raw: string): string {
  let current = cleanTitle(raw)
  for (let i = 0; i < 2; i += 1) {
    let changed = false
    for (const pattern of EDITION_PATTERNS) {
      const next = current.replace(pattern, '').trim()
      if (next !== current && next.length >= 3) {
        current = next
        changed = true
      }
    }
    if (!changed) break
  }
  return current
}

export function toSlug(raw: string): string {
  const ascii = cleanTitle(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return ascii || 'untitled'
}

export function extractDateFromTitle(title: string): string | undefined {
  const match = VIDEO_DATE_RE.exec(title)
  return match?.[1]
}

export function stripPlaylistSuffix(title: string): string {
  return cleanTitle(title.replace(PLAYLIST_SUFFIX_RE, ''))
}

export function extractGameCandidateFromVideoTitle(title: string): string {
  let base = cleanTitle(title)
  base = base.replace(VIDEO_DATE_RE, '').trim()
  base = base.replace(VIDEO_PART_RE, '').trim()
  for (let i = 0; i < 3; i += 1) {
    const next = base.replace(VIDEO_MODE_SUFFIX_RE, '').trim()
    if (next === base || next.length < 3) break
    base = next
  }
  return base.replace(/[-–—:|]+$/, '').trim()
}
