import { join } from 'node:path'

import type { Source } from '../lib/config'
import { chunk, mapPool } from '../lib/pool'
import { extractDateFromTitle } from '../lib/slug'
import { writeJson } from '../lib/snapshot'
import { parseIsoDurationSeconds } from '../lib/time'
import type { YouTubeSnapshot, YouTubeVideo } from '../types'

const OWNERSHIP_VERIFICATION_RE = /^this feed \(feedId:\d+\) belongs to me/i

type Get = <T>(resource: string, params: Record<string, string>) => Promise<T>

async function connect(): Promise<{ get: Get; channel: Record<string, string> }> {
  const { YOUTUBE_OAUTH_JSON, YOUTUBE_API_KEY, YOUTUBE_CHANNEL_ID } = process.env
  const headers: Record<string, string> = {}
  let channel: Record<string, string> = { mine: 'true' }
  if (YOUTUBE_OAUTH_JSON) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        ...(JSON.parse(YOUTUBE_OAUTH_JSON) as Record<string, string>),
        grant_type: 'refresh_token',
      }),
    })
    if (!res.ok) throw new Error(`Google login failed: HTTP ${res.status} ${await res.text()}`)
    const { access_token } = (await res.json()) as { access_token: string }
    headers.Authorization = `Bearer ${access_token}`
  } else {
    if (!YOUTUBE_CHANNEL_ID) {
      throw new Error('YOUTUBE_CHANNEL_ID is required with YOUTUBE_API_KEY')
    }
    headers['X-Goog-Api-Key'] = YOUTUBE_API_KEY ?? ''
    channel = { id: YOUTUBE_CHANNEL_ID }
  }
  const get: Get = async <T>(resource: string, params: Record<string, string>) => {
    const query = new URLSearchParams(params)
    const res = await fetch(`https://www.googleapis.com/youtube/v3/${resource}?${query}`, {
      headers,
    })
    if (!res.ok) throw new Error(`YouTube ${resource} failed: HTTP ${res.status}`)
    return (await res.json()) as T
  }
  return { get, channel }
}

async function getAll<T>(get: Get, resource: string, params: Record<string, string>): Promise<T[]> {
  const items: T[] = []
  let pageToken: string | undefined
  do {
    const page = await get<{ items?: T[]; nextPageToken?: string }>(resource, {
      maxResults: '50',
      ...params,
      ...(pageToken ? { pageToken } : {}),
    })
    items.push(...(page.items ?? []))
    pageToken = page.nextPageToken
  } while (pageToken)
  return items
}

async function getVideoIds(get: Get, playlistId: string): Promise<string[]> {
  const items = await getAll<{ contentDetails: { videoId: string } }>(get, 'playlistItems', {
    part: 'contentDetails',
    playlistId,
  })
  return items.map((i) => i.contentDetails.videoId)
}

interface ApiVideo {
  id: string
  snippet: { title: string; publishedAt: string }
  contentDetails: { duration?: string }
  status: { privacyStatus: string }
  liveStreamingDetails?: object
}

async function fetchChannel(): Promise<YouTubeSnapshot> {
  const { get, channel } = await connect()
  const found = await get<{
    items?: Array<{
      id: string
      snippet: { title: string; customUrl?: string }
      contentDetails: { relatedPlaylists: { uploads: string } }
    }>
  }>('channels', { part: 'snippet,contentDetails', ...channel })
  const info = found.items?.[0]
  if (!info) throw new Error(`YouTube channel not found: ${channel.id ?? 'signed-in account'}`)

  const [lists, uploads] = await Promise.all([
    getAll<{ id: string; snippet: { title: string }; status: { privacyStatus: string } }>(
      get,
      'playlists',
      { part: 'snippet,status', ...(channel.id ? { channelId: channel.id } : channel) },
    ),
    getVideoIds(get, info.contentDetails.relatedPlaylists.uploads),
  ])
  const playlists = await mapPool(
    lists.filter((l) => l.status.privacyStatus !== 'private'),
    8,
    async ({ id, snippet }) => ({
      id,
      title: snippet.title,
      url: `https://www.youtube.com/playlist?list=${id}`,
      videoIds: await getVideoIds(get, id),
    }),
  )

  const pages = await mapPool(chunk([...new Set(uploads)], 50), 8, (ids) =>
    get<{ items?: ApiVideo[] }>('videos', {
      part: 'snippet,contentDetails,status,liveStreamingDetails',
      id: ids.join(','),
    }),
  )
  const videos = pages
    .flatMap((p) => p.items ?? [])
    .flatMap((v): YouTubeVideo[] => {
      const { title, publishedAt } = v.snippet
      const { privacyStatus } = v.status
      if (privacyStatus !== 'public' && privacyStatus !== 'unlisted') return []
      if (OWNERSHIP_VERIFICATION_RE.test(title)) return []
      return [
        {
          id: v.id,
          title,
          url: `https://www.youtube.com/watch?v=${v.id}`,
          kind: v.liveStreamingDetails ? 'stream' : 'video',
          privacyStatus,
          durationSec: parseIsoDurationSeconds(v.contentDetails.duration),
          recordedDate: extractDateFromTitle(title),
          publishedAt: publishedAt.slice(0, 10),
          playlistIds: playlists
            .filter((p) => p.videoIds.includes(v.id))
            .map((p) => p.id)
            .sort(),
        },
      ]
    })

  const dayOf = (v: YouTubeVideo) => v.recordedDate ?? v.publishedAt ?? ''
  return {
    channelHandle: info.snippet.customUrl,
    channelId: info.id,
    channelTitle: info.snippet.title,
    syncedAt: new Date().toISOString(),
    playlists: playlists.sort((a, b) => a.title.localeCompare(b.title)),
    videos: videos.sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || a.id.localeCompare(b.id)),
  }
}

async function sync(dataDir: string): Promise<void> {
  const snapshot = await fetchChannel()
  await writeJson(join(dataDir, 'sources/youtube.json'), snapshot)
  const unlisted = snapshot.videos.filter((v) => v.privacyStatus === 'unlisted').length
  console.log(
    `synced youtube: ${snapshot.videos.length} videos (${unlisted} unlisted), ${snapshot.playlists.length} playlists`,
  )
}

export default { needs: ['YOUTUBE_OAUTH_JSON or YOUTUBE_API_KEY'], sync } satisfies Source
