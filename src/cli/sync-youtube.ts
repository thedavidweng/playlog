import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { extractDateFromTitle } from '../lib/slug'
import type { YouTubePlaylist, YouTubeSnapshot, YouTubeVideo } from '../types'

const DEFAULT_CHANNEL_ID = 'UCWbqCQfRhgs9BGisiivpLsw'
const DEFAULT_CHANNEL_HANDLE = '@ChannelGWD'
const DEFAULT_CHANNEL_TITLE = 'Gaming with David'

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

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`YouTube API ${res.status}: ${await res.text()}`)
  }
  return (await res.json()) as T
}

async function syncViaApi(apiKey: string, channelId: string): Promise<YouTubeSnapshot> {
  const ch = await fetchJson<{
    items?: Array<{
      snippet?: { title?: string; customUrl?: string }
      contentDetails?: { relatedPlaylists?: { uploads?: string } }
    }>
  }>(
    `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&id=${channelId}&key=${apiKey}`,
  )
  const channelItem = ch.items?.[0]
  const uploadsId = channelItem?.contentDetails?.relatedPlaylists?.uploads
  if (!uploadsId) throw new Error(`Uploads playlist not found for channel ${channelId}`)

  const playlists: YouTubePlaylist[] = []
  let plToken = ''
  do {
    const url =
      `https://www.googleapis.com/youtube/v3/playlists?part=snippet&channelId=${channelId}&maxResults=50&key=${apiKey}` +
      (plToken ? `&pageToken=${plToken}` : '')
    const data = await fetchJson<{
      nextPageToken?: string
      items?: Array<{ id: string; snippet?: { title?: string } }>
    }>(url)
    for (const item of data.items ?? []) {
      const videoIds: string[] = []
      let itemToken = ''
      do {
        const iUrl =
          `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${item.id}&maxResults=50&key=${apiKey}` +
          (itemToken ? `&pageToken=${itemToken}` : '')
        const iData = await fetchJson<{
          nextPageToken?: string
          items?: Array<{ contentDetails?: { videoId?: string } }>
        }>(iUrl)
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
      `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${uploadsId}&maxResults=50&key=${apiKey}` +
      (upToken ? `&pageToken=${upToken}` : '')
    const data = await fetchJson<{
      nextPageToken?: string
      items?: Array<{ contentDetails?: { videoId?: string } }>
    }>(url)
    for (const item of data.items ?? []) {
      if (item.contentDetails?.videoId) uploadIds.push(item.contentDetails.videoId)
    }
    upToken = data.nextPageToken ?? ''
  } while (upToken)

  const videos: YouTubeVideo[] = []
  for (let i = 0; i < uploadIds.length; i += 50) {
    const chunk = uploadIds.slice(i, i + 50).join(',')
    const data = await fetchJson<{
      items?: Array<{
        id: string
        snippet?: { title?: string; publishedAt?: string }
        contentDetails?: { duration?: string }
        liveStreamingDetails?: { actualStartTime?: string }
      }>
    }>(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,liveStreamingDetails&id=${chunk}&key=${apiKey}`,
    )
    for (const item of data.items ?? []) {
      const title = item.snippet?.title ?? ''
      videos.push({
        id: item.id,
        title,
        url: `https://www.youtube.com/watch?v=${item.id}`,
        kind: item.liveStreamingDetails ? 'stream' : 'video',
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
    channelId,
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
    const apiKey = process.env.YOUTUBE_API_KEY
    const channelId = process.env.YOUTUBE_CHANNEL_ID || DEFAULT_CHANNEL_ID
    if (!apiKey) {
      throw new Error(
        'YOUTUBE_API_KEY is required for API sync (or pass --from-raw <yt-dlp-dump.json>)',
      )
    }
    snapshot = await syncViaApi(apiKey, channelId)
  }

  const sourcesDir = join(dataDir, 'sources')
  await mkdir(sourcesDir, { recursive: true })
  await Bun.write(join(sourcesDir, 'youtube-gwd.json'), `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(
    `synced youtube-gwd: ${snapshot.videos.length} videos/streams, ${snapshot.playlists.length} playlists`,
  )
}
