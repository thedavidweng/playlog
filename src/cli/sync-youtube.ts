import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { extractDateFromTitle } from '../lib/slug'
import type { YouTubePlaylist, YouTubeSnapshot, YouTubeVideo } from '../types'

const DEFAULT_CHANNEL_ID = 'UCWbqCQfRhgs9BGisiivpLsw'
const DEFAULT_CHANNEL_HANDLE = '@ChannelGWD'
const DEFAULT_CHANNEL_TITLE = 'Gaming with David'
const OWNERSHIP_VERIFICATION_RE = /^this feed \(feedId:\d+\) belongs to me/i

interface YouTubeOAuthConfig {
  client_id: string
  client_secret: string
  refresh_token: string
}

interface RawYtDlpEntry {
  id?: string
  title?: string
  duration?: number | null
  upload_date?: string | null
  url?: string
}

interface RawYtDlpDump {
  channelHandle?: string
  channelId?: string
  channelTitle?: string
  videos?: RawYtDlpEntry[]
  streams?: RawYtDlpEntry[]
  playlists?: Array<{ id: string; title: string; url: string; videoIds: string[] }>
}

function parseIsoDuration(iso?: string): number | undefined {
  if (!iso) return undefined
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso)
  if (!m) return undefined
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
}

async function fetchJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, headers ? { headers } : undefined)
  if (!res.ok) {
    throw new Error(`YouTube API ${res.status}: ${await res.text()}`)
  }
  return (await res.json()) as T
}

async function exchangeOAuthToken(cfg: YouTubeOAuthConfig): Promise<string> {
  const body = new URLSearchParams({
    client_id: cfg.client_id,
    client_secret: cfg.client_secret,
    refresh_token: cfg.refresh_token,
    grant_type: 'refresh_token',
  })
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) {
    throw new Error(`Google OAuth refresh failed (${res.status}): ${await res.text()}`)
  }
  const data = (await res.json()) as { access_token?: string }
  if (!data.access_token) {
    throw new Error('Google OAuth response missing access_token')
  }
  return data.access_token
}

async function loadOAuthConfig(): Promise<YouTubeOAuthConfig | null> {
  const envJson = process.env.YOUTUBE_OAUTH_JSON?.trim()
  if (envJson) {
    return JSON.parse(envJson) as YouTubeOAuthConfig
  }
  const credPath = process.env.YUTU_CREDENTIAL
  const tokenPath = process.env.YUTU_CACHE_TOKEN
  if (credPath && tokenPath) {
    const credFile = Bun.file(credPath)
    const tokenFile = Bun.file(tokenPath)
    if ((await credFile.exists()) && (await tokenFile.exists())) {
      const cred = (await credFile.json()) as {
        installed?: { client_id: string; client_secret: string }
        web?: { client_id: string; client_secret: string }
      }
      const token = (await tokenFile.json()) as { refresh_token?: string }
      const client = cred.installed ?? cred.web
      if (client?.client_id && client?.client_secret && token.refresh_token) {
        return {
          client_id: client.client_id,
          client_secret: client.client_secret,
          refresh_token: token.refresh_token,
        }
      }
    }
  }
  return null
}

async function syncViaApi(options: {
  apiKey?: string
  accessToken?: string
  channelId: string
}): Promise<YouTubeSnapshot> {
  const headers = options.accessToken
    ? { Authorization: `Bearer ${options.accessToken}` }
    : undefined
  const authQuery = options.accessToken ? '' : `&key=${options.apiKey ?? ''}`
  const channelQuery = options.accessToken ? 'mine=true' : `id=${options.channelId}`

  const ch = await fetchJson<{
    items?: Array<{
      id?: string
      snippet?: { title?: string; customUrl?: string }
      contentDetails?: { relatedPlaylists?: { uploads?: string } }
    }>
  }>(
    `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&${channelQuery}${authQuery}`,
    headers,
  )
  const channelItem = ch.items?.[0]
  const resolvedChannelId = channelItem?.id ?? options.channelId
  const uploadsId = channelItem?.contentDetails?.relatedPlaylists?.uploads
  if (!uploadsId) throw new Error(`Uploads playlist not found for channel ${resolvedChannelId}`)

  const playlists: YouTubePlaylist[] = []
  let plToken = ''
  const plScope = options.accessToken ? 'mine=true' : `channelId=${resolvedChannelId}`
  do {
    const url =
      `https://www.googleapis.com/youtube/v3/playlists?part=snippet,status&${plScope}&maxResults=50${authQuery}` +
      (plToken ? `&pageToken=${plToken}` : '')
    const data = await fetchJson<{
      nextPageToken?: string
      items?: Array<{
        id: string
        snippet?: { title?: string }
        status?: { privacyStatus?: string }
      }>
    }>(url, headers)
    for (const item of data.items ?? []) {
      if (item.status?.privacyStatus === 'private') continue
      const videoIds: string[] = []
      let itemToken = ''
      do {
        const iUrl =
          `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${item.id}&maxResults=50${authQuery}` +
          (itemToken ? `&pageToken=${itemToken}` : '')
        const iData = await fetchJson<{
          nextPageToken?: string
          items?: Array<{ contentDetails?: { videoId?: string } }>
        }>(iUrl, headers)
        for (const pi of iData.items ?? []) {
          if (pi.contentDetails?.videoId) videoIds.push(pi.contentDetails.videoId)
        }
        itemToken = iData.nextPageToken ?? ''
      } while (itemToken)
      playlists.push({
        id: item.id,
        title: item.snippet?.title ?? '',
        url: `https://www.youtube.com/playlist?list=${item.id}`,
        videoIds,
      })
    }
    plToken = data.nextPageToken ?? ''
  } while (plToken)

  const playlistMembership = new Map<string, string[]>()
  for (const pl of playlists) {
    for (const vid of pl.videoIds) {
      const list = playlistMembership.get(vid) ?? []
      list.push(pl.id)
      playlistMembership.set(vid, list)
    }
  }

  const uploadIds: string[] = []
  let upToken = ''
  do {
    const url =
      `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${uploadsId}&maxResults=50${authQuery}` +
      (upToken ? `&pageToken=${upToken}` : '')
    const data = await fetchJson<{
      nextPageToken?: string
      items?: Array<{ contentDetails?: { videoId?: string } }>
    }>(url, headers)
    for (const item of data.items ?? []) {
      if (item.contentDetails?.videoId) uploadIds.push(item.contentDetails.videoId)
    }
    upToken = data.nextPageToken ?? ''
  } while (upToken)

  const uniqueUploadIds = Array.from(new Set(uploadIds))
  const videos: YouTubeVideo[] = []
  for (let i = 0; i < uniqueUploadIds.length; i += 50) {
    const chunk = uniqueUploadIds.slice(i, i + 50).join(',')
    const data = await fetchJson<{
      items?: Array<{
        id: string
        snippet?: { title?: string; publishedAt?: string }
        contentDetails?: { duration?: string }
        status?: { privacyStatus?: string }
        liveStreamingDetails?: { actualStartTime?: string }
      }>
    }>(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status,liveStreamingDetails&id=${chunk}${authQuery}`,
      headers,
    )
    for (const item of data.items ?? []) {
      const privacy = item.status?.privacyStatus
      if (privacy !== 'public' && privacy !== 'unlisted') continue
      const title = item.snippet?.title ?? ''
      if (OWNERSHIP_VERIFICATION_RE.test(title)) continue
      videos.push({
        id: item.id,
        title,
        url: `https://www.youtube.com/watch?v=${item.id}`,
        kind: item.liveStreamingDetails ? 'stream' : 'video',
        privacyStatus: privacy,
        durationSec: parseIsoDuration(item.contentDetails?.duration),
        recordedDate: extractDateFromTitle(title),
        publishedAt: item.snippet?.publishedAt?.slice(0, 10),
        playlistIds: (playlistMembership.get(item.id) ?? []).sort(),
      })
    }
  }

  videos.sort(
    (a, b) =>
      (b.recordedDate ?? b.publishedAt ?? '').localeCompare(
        a.recordedDate ?? a.publishedAt ?? '',
      ) || a.id.localeCompare(b.id),
  )
  playlists.sort((a, b) => a.title.localeCompare(b.title))

  return {
    channelHandle: channelItem?.snippet?.customUrl ?? DEFAULT_CHANNEL_HANDLE,
    channelId: resolvedChannelId,
    channelTitle: channelItem?.snippet?.title ?? DEFAULT_CHANNEL_TITLE,
    syncedAt: new Date().toISOString(),
    playlists,
    videos,
  }
}

export function normalizeRawYtDlp(raw: RawYtDlpDump): YouTubeSnapshot {
  const playlists: YouTubePlaylist[] = (raw.playlists ?? [])
    .map((pl) => ({
      id: pl.id,
      title: pl.title,
      url: pl.url,
      videoIds: Array.from(new Set(pl.videoIds)),
    }))
    .sort((a, b) => a.title.localeCompare(b.title))

  const playlistMembership = new Map<string, string[]>()
  for (const pl of playlists) {
    for (const vid of pl.videoIds) {
      const list = playlistMembership.get(vid) ?? []
      list.push(pl.id)
      playlistMembership.set(vid, list)
    }
  }

  const byId = new Map<string, YouTubeVideo>()
  const addEntries = (entries: RawYtDlpEntry[], kind: 'video' | 'stream'): void => {
    for (const entry of entries) {
      if (!entry.id) continue
      const title = entry.title ?? ''
      if (OWNERSHIP_VERIFICATION_RE.test(title)) continue
      const publishedAt =
        entry.upload_date && entry.upload_date.length === 8
          ? `${entry.upload_date.slice(0, 4)}-${entry.upload_date.slice(4, 6)}-${entry.upload_date.slice(6, 8)}`
          : undefined
      byId.set(entry.id, {
        id: entry.id,
        title,
        url: `https://www.youtube.com/watch?v=${entry.id}`,
        kind,
        durationSec: typeof entry.duration === 'number' ? Math.round(entry.duration) : undefined,
        recordedDate: extractDateFromTitle(title),
        publishedAt,
        playlistIds: (playlistMembership.get(entry.id) ?? []).sort(),
      })
    }
  }

  addEntries(raw.videos ?? [], 'video')
  addEntries(raw.streams ?? [], 'stream')

  const videos = [...byId.values()].sort(
    (a, b) =>
      (b.recordedDate ?? b.publishedAt ?? '').localeCompare(
        a.recordedDate ?? a.publishedAt ?? '',
      ) || a.id.localeCompare(b.id),
  )

  return {
    channelHandle: raw.channelHandle ?? DEFAULT_CHANNEL_HANDLE,
    channelId: raw.channelId ?? DEFAULT_CHANNEL_ID,
    channelTitle: raw.channelTitle ?? DEFAULT_CHANNEL_TITLE,
    syncedAt: new Date().toISOString(),
    playlists,
    videos,
  }
}

export async function syncYouTube(dataDir: string, fromRawPath?: string): Promise<void> {
  let snapshot: YouTubeSnapshot
  if (fromRawPath) {
    const raw = (await Bun.file(fromRawPath).json()) as RawYtDlpDump
    snapshot = normalizeRawYtDlp(raw)
  } else {
    const channelId = process.env.YOUTUBE_CHANNEL_ID || DEFAULT_CHANNEL_ID
    const oauthCfg = await loadOAuthConfig()
    if (oauthCfg) {
      const accessToken = await exchangeOAuthToken(oauthCfg)
      snapshot = await syncViaApi({ accessToken, channelId })
    } else {
      const apiKey = process.env.YOUTUBE_API_KEY
      if (!apiKey) {
        throw new Error(
          'YOUTUBE_OAUTH_JSON or YOUTUBE_API_KEY is required for YouTube sync (or pass --from-raw)',
        )
      }
      snapshot = await syncViaApi({ apiKey, channelId })
    }
  }

  const sourcesDir = join(dataDir, 'sources')
  await mkdir(sourcesDir, { recursive: true })
  await Bun.write(join(sourcesDir, 'youtube-gwd.json'), `${JSON.stringify(snapshot, null, 2)}\n`)
  const unlistedCount = snapshot.videos.filter((v) => v.privacyStatus === 'unlisted').length
  console.log(
    `synced youtube-gwd: ${snapshot.videos.length} videos/streams (${unlistedCount} unlisted), ${snapshot.playlists.length} playlists`,
  )
}
