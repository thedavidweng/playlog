import { EAuthTokenPlatformType, LoginSession } from 'steam-session'

import type { Source } from '../lib/config'
import { persistSecret } from '../lib/secrets'
import { readItems, writeItems } from '../lib/snapshot'
import { isoDay } from '../lib/time'
import type { SourceCopy } from '../types'

export interface SharedApp {
  appid: number
  name?: string
  owner_steamids?: string[]
  exclude_reason?: number
  rt_time_acquired?: number
}

async function callFamilyApi<T>(method: string, params: Record<string, string>): Promise<T> {
  const res = await fetch(
    `https://api.steampowered.com/IFamilyGroupsService/${method}/v1/?${new URLSearchParams(params)}`,
  )
  if (!res.ok) throw new Error(`Steam ${method} failed: HTTP ${res.status}`)
  return ((await res.json()) as { response: T }).response
}

/** Steam names this account as an owner only when the request has include_own. */
export function borrowedApps(apps: SharedApp[], ownSteamId: string): SharedApp[] {
  return apps.filter((app) => !app.exclude_reason && !app.owner_steamids?.includes(ownSteamId))
}

async function sync(dataDir: string): Promise<void> {
  const refreshToken = process.env.STEAM_FAMILY_REFRESH_TOKEN ?? ''
  const account = process.env.STEAM_FAMILY_ACCOUNT || 'Steam-Main'

  const session = new LoginSession(EAuthTokenPlatformType.MobileApp)
  session.refreshToken = refreshToken
  await session.renewRefreshToken()
  if (session.refreshToken !== refreshToken) {
    await persistSecret('STEAM_FAMILY_REFRESH_TOKEN', session.refreshToken)
  }

  const access_token = session.accessToken
  const ownSteamId = session.steamID.getSteamID64()
  const { family_groupid } = await callFamilyApi<{ family_groupid?: string }>(
    'GetFamilyGroupForUser',
    { access_token },
  )
  if (!family_groupid || family_groupid === '0') {
    throw new Error('Steam account is not in a Steam Family group')
  }
  const { apps = [] } = await callFamilyApi<{ apps?: SharedApp[] }>('GetSharedLibraryApps', {
    access_token,
    family_groupid,
    include_own: 'true',
    include_excluded: 'false',
    include_free: 'false',
    include_non_games: 'false',
  })

  const existing = await readItems(dataDir, 'steam')
  const before = new Map(
    existing.filter((i) => i.ownership === 'family_shared').map((i) => [i.externalId, i]),
  )
  const own = existing.filter((i) => i.ownership !== 'family_shared' || i.account !== account)
  const ownIds = new Set(own.filter((i) => i.account === account).map((i) => i.externalId))
  const shared = borrowedApps(apps, ownSteamId)
    .filter((app) => !ownIds.has(String(app.appid)))
    .map((app): SourceCopy => {
      const externalId = String(app.appid)
      const prev = before.get(externalId)
      return {
        title: app.name ?? prev?.title ?? `Steam App ${externalId}`,
        platform: 'steam',
        account,
        ownership: 'family_shared',
        externalId,
        playtimeMinutes: prev?.playtimeMinutes,
        lastPlayedAt: prev?.lastPlayedAt,
        acquiredAt: isoDay(app.rt_time_acquired),
      }
    })

  await writeItems(dataDir, 'steam', [...own, ...shared])
  console.log(`synced steam-family: ${shared.length} shared games`)
}

async function readBitwarden(...args: string[]): Promise<string> {
  return (await Bun.$`bw get ${args}`.text()).trim()
}

async function auth([item]: string[]): Promise<void> {
  const ask = (question: string) => prompt(question)?.trim() ?? ''
  const [accountName, password, steamGuardCode] = item
    ? [
        await readBitwarden('username', item),
        await readBitwarden('password', item),
        await readBitwarden('totp', item),
      ]
    : [ask('Steam account name:'), ask('Steam password:'), ask('Steam Guard code:')]

  const session = new LoginSession(EAuthTokenPlatformType.MobileApp)
  const authenticated = new Promise<void>((resolve, reject) => {
    session.on('authenticated', resolve)
    session.on('error', reject)
    session.on('timeout', () => reject(new Error('Steam login timed out')))
  })
  const { actionRequired } = await session.startWithCredentials({
    accountName,
    password,
    steamGuardCode: steamGuardCode.toUpperCase(),
  })
  if (actionRequired) await session.submitSteamGuardCode(ask('Steam Guard code:').toUpperCase())
  await authenticated
  await persistSecret('STEAM_FAMILY_REFRESH_TOKEN', session.refreshToken, true)
}

export default {
  needs: ['STEAM_FAMILY_REFRESH_TOKEN'],
  after: 'steam',
  sync,
  auth,
} satisfies Source
