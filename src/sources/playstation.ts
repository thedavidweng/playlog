import {
  exchangeAccessCodeForAuthTokens,
  exchangeNpssoForAccessCode,
  exchangeRefreshTokenForAuthTokens,
  getUserPlayedGames,
} from 'psn-api'

import type { Source } from '../lib/config'
import { persistSecret } from '../lib/secrets'
import { readItems, writeItems } from '../lib/snapshot'
import { parseIsoDurationSeconds } from '../lib/time'

const PAGE_SIZE = 200

async function sync(dataDir: string): Promise<void> {
  const login = JSON.parse(process.env.PSN_AUTH_JSON ?? '') as {
    refreshToken?: string
    npsso?: string
  }
  const tokens = login.refreshToken
    ? await exchangeRefreshTokenForAuthTokens(login.refreshToken)
    : await exchangeAccessCodeForAuthTokens(await exchangeNpssoForAccessCode(login.npsso ?? ''))
  if (tokens.refreshToken !== login.refreshToken) {
    await persistSecret('PSN_AUTH_JSON', JSON.stringify({ refreshToken: tokens.refreshToken }))
  }

  const byId = new Map(
    (await readItems(dataDir, 'playstation')).map((i) => [i.externalId ?? i.title, i]),
  )
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { titles } = await getUserPlayedGames(tokens, 'me', { limit: PAGE_SIZE, offset })
    for (const game of titles) {
      const prev = byId.get(game.titleId)
      byId.set(game.titleId, {
        title: (game.localizedName || game.name).trim(),
        platform: 'playstation',
        account: prev?.account ?? 'PSN-Main',
        ownership: prev?.ownership ?? (game.service === 'ps_plus' ? 'subscription' : 'owned'),
        externalId: game.titleId,
        playtimeMinutes:
          Math.round((parseIsoDurationSeconds(game.playDuration) ?? 0) / 60) || undefined,
        lastPlayedAt: game.lastPlayedDateTime?.slice(0, 10),
        acquiredAt: prev?.acquiredAt ?? game.firstPlayedDateTime?.slice(0, 10),
        price: prev?.price,
      })
    }
    if (titles.length < PAGE_SIZE) break
  }
  await writeItems(dataDir, 'playstation', [...byId.values()])
  console.log(`synced playstation: ${byId.size} games`)
}

export default { needs: ['PSN_AUTH_JSON'], sync } satisfies Source
