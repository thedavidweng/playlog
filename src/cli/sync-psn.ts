import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import {
  exchangeAccessCodeForAuthTokens,
  exchangeNpssoForAccessCode,
  exchangeRefreshTokenForAuthTokens,
  getUserPlayedGames,
} from 'psn-api'

import { parseIsoDurationSeconds, persistBwsSecret } from '../lib/bws'
import type { Ownership, SourceCopy, SourceSnapshot } from '../types'

interface PsnAuthConfig {
  refreshToken?: string
  npsso?: string
}

export async function syncPsn(dataDir: string): Promise<void> {
  const rawAuth = process.env.PSN_AUTH_JSON
  if (!rawAuth) {
    throw new Error('PSN_AUTH_JSON is required (JSON with refreshToken or npsso)')
  }
  const authCfg = JSON.parse(rawAuth) as PsnAuthConfig
  const account = process.env.PSN_ACCOUNT_LABEL || 'PSN-Main'

  let accessToken: string
  let nextRefreshToken: string | undefined

  if (authCfg.refreshToken) {
    const tokens = await exchangeRefreshTokenForAuthTokens(authCfg.refreshToken)
    accessToken = tokens.accessToken
    nextRefreshToken = tokens.refreshToken
  } else if (authCfg.npsso) {
    const accessCode = await exchangeNpssoForAccessCode(authCfg.npsso)
    const tokens = await exchangeAccessCodeForAuthTokens(accessCode)
    accessToken = tokens.accessToken
    nextRefreshToken = tokens.refreshToken
  } else {
    throw new Error('PSN_AUTH_JSON must contain refreshToken or npsso')
  }

  if (nextRefreshToken && nextRefreshToken !== authCfg.refreshToken) {
    await persistBwsSecret('PSN_AUTH_JSON', JSON.stringify({ refreshToken: nextRefreshToken }))
  }

  const outPath = join(dataDir, 'sources/playstation.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const byId = new Map<string, SourceCopy>()
  for (const item of existing) {
    byId.set(item.externalId ?? item.title, { ...item })
  }

  let offset = 0
  let totalFetched = 0
  const limit = 200

  while (true) {
    const page = await getUserPlayedGames({ accessToken }, 'me', { limit, offset })
    const titles = page.titles ?? []
    if (titles.length === 0) break

    for (const game of titles) {
      const title = (game.localizedName || game.name || '').trim()
      if (!title) continue
      const durationSec = parseIsoDurationSeconds(game.playDuration)
      const playtimeMinutes = durationSec ? Math.round(durationSec / 60) : undefined
      const ownership: Ownership = game.service === 'ps_plus' ? 'subscription' : 'owned'
      const prev = byId.get(game.titleId)
      const copy: SourceCopy = {
        title,
        platform: 'playstation',
        account,
        ownership: prev?.ownership ?? ownership,
        externalId: game.titleId,
      }
      if (playtimeMinutes && playtimeMinutes > 0) copy.playtimeMinutes = playtimeMinutes
      if (game.lastPlayedDateTime) copy.lastPlayedAt = game.lastPlayedDateTime.slice(0, 10)
      if (game.firstPlayedDateTime) {
        copy.acquiredAt = prev?.acquiredAt ?? game.firstPlayedDateTime.slice(0, 10)
      }
      if (prev?.price) copy.price = prev.price
      byId.set(game.titleId, copy)
      totalFetched += 1
    }

    if (titles.length < limit) break
    offset += limit
  }

  const items = [...byId.values()].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'playstation',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(`synced playstation: ${totalFetched} titles fetched (total ${items.length})`)
}
