import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { EAuthTokenPlatformType, LoginSession } from 'steam-session'

import { persistBwsSecret } from '../lib/bws'
import type { SourceCopy, SourceSnapshot } from '../types'

interface FamilyGroupResponse {
  response?: {
    family_groupid?: string
  }
}

interface SharedLibraryApp {
  appid: number
  name?: string
  owner_steamids?: string[]
  exclude_reason?: number
  rt_time_acquired?: number
  app_type?: number
}

interface SharedLibraryResponse {
  response?: {
    apps?: SharedLibraryApp[]
  }
}

export async function syncSteamFamily(dataDir: string): Promise<void> {
  const refreshToken = process.env.STEAM_FAMILY_REFRESH_TOKEN
  if (!refreshToken) {
    throw new Error('STEAM_FAMILY_REFRESH_TOKEN is required')
  }
  const account = process.env.STEAM_FAMILY_ACCOUNT || 'Steam-CN'

  const session = new LoginSession(EAuthTokenPlatformType.MobileApp)
  session.refreshToken = refreshToken
  const renewed = await session.renewRefreshToken()
  if (renewed && session.refreshToken && session.refreshToken !== refreshToken) {
    await persistBwsSecret('STEAM_FAMILY_REFRESH_TOKEN', session.refreshToken)
  }

  const accessToken = session.accessToken
  const ownSteamId = session.steamID?.getSteamID64()
  if (!accessToken) {
    throw new Error('Failed to obtain Steam access token from refresh token')
  }

  const groupRes = await fetch(
    `https://api.steampowered.com/IFamilyGroupsService/GetFamilyGroupForUser/v1/?access_token=${encodeURIComponent(accessToken)}`,
  )
  if (!groupRes.ok) {
    throw new Error(`GetFamilyGroupForUser failed: ${groupRes.status}`)
  }
  const groupData = (await groupRes.json()) as FamilyGroupResponse
  const familyGroupId = groupData.response?.family_groupid
  if (!familyGroupId || familyGroupId === '0') {
    throw new Error('Steam account is not in a Steam Family group')
  }

  const appsUrl =
    `https://api.steampowered.com/IFamilyGroupsService/GetSharedLibraryApps/v1/` +
    `?access_token=${encodeURIComponent(accessToken)}&family_groupid=${encodeURIComponent(familyGroupId)}` +
    `&include_own=false&include_excluded=false&include_free=false&include_non_games=false`
  const appsRes = await fetch(appsUrl)
  if (!appsRes.ok) {
    throw new Error(`GetSharedLibraryApps failed: ${appsRes.status}`)
  }
  const appsData = (await appsRes.json()) as SharedLibraryResponse

  const outPath = join(dataDir, 'sources/steam.json')
  const existing: SourceCopy[] = (await Bun.file(outPath).exists())
    ? (((await Bun.file(outPath).json()) as SourceSnapshot).items ?? [])
    : []

  const prevSharedByApp = new Map<string, SourceCopy>()
  for (const item of existing) {
    if (item.ownership === 'family_shared' && item.externalId) {
      prevSharedByApp.set(item.externalId, item)
    }
  }

  const sharedItems: SourceCopy[] = []
  for (const app of appsData.response?.apps ?? []) {
    if (app.exclude_reason && app.exclude_reason !== 0) continue
    if (ownSteamId && app.owner_steamids?.includes(ownSteamId)) continue
    const appId = String(app.appid)
    const prev = prevSharedByApp.get(appId)
    const copy: SourceCopy = {
      title: app.name ?? prev?.title ?? `Steam App ${appId}`,
      platform: 'steam',
      account,
      ownership: 'family_shared',
      externalId: appId,
    }
    if (prev?.playtimeMinutes) copy.playtimeMinutes = prev.playtimeMinutes
    if (prev?.lastPlayedAt) copy.lastPlayedAt = prev.lastPlayedAt
    if (app.rt_time_acquired && app.rt_time_acquired > 0) {
      copy.acquiredAt = new Date(app.rt_time_acquired * 1000).toISOString().slice(0, 10)
    }
    sharedItems.push(copy)
  }

  const keptNonShared = existing.filter(
    (item) => !(item.ownership === 'family_shared' && item.account === account),
  )
  const merged = [...keptNonShared, ...sharedItems].sort((a, b) =>
    `${a.account}:${a.title}:${a.externalId ?? ''}`.localeCompare(
      `${b.account}:${b.title}:${b.externalId ?? ''}`,
    ),
  )

  const snapshot: SourceSnapshot = {
    source: 'steam',
    syncedAt: new Date().toISOString(),
    syncMode: 'ci',
    items: merged,
  }
  await mkdir(join(dataDir, 'sources'), { recursive: true })
  await Bun.write(outPath, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(`synced steam-family: ${sharedItems.length} shared apps (total ${merged.length})`)
}

interface BwItem {
  login?: {
    username?: string
    password?: string
  }
}

async function readFromBw(itemName: string): Promise<{
  accountName: string
  password: string
  steamGuardCode: string
}> {
  if (!process.env.BW_SESSION) {
    throw new Error('BW_SESSION is not set. Run: export BW_SESSION="$(bw unlock --raw)"')
  }
  const runBw = async (args: string[]): Promise<string> => {
    const proc = Bun.spawn(['bw', ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: process.env,
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (code !== 0) {
      throw new Error(`bw ${args.join(' ')} failed (exit ${code}): ${stderr.trim()}`)
    }
    return stdout.trim()
  }

  const item = JSON.parse(await runBw(['get', 'item', itemName])) as BwItem
  const accountName = item.login?.username?.trim()
  const password = item.login?.password
  if (!accountName || !password) {
    throw new Error(`Bitwarden item '${itemName}' is missing login.username or login.password`)
  }
  const steamGuardCode = (await runBw(['get', 'totp', itemName])).toUpperCase()
  return { accountName, password, steamGuardCode }
}

export async function authSteamFamily(bwItem?: string): Promise<void> {
  const readline = await import('node:readline/promises')
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    let accountName: string
    let password: string
    let steamGuardCode: string

    if (bwItem) {
      const creds = await readFromBw(bwItem)
      accountName = creds.accountName
      password = creds.password
      steamGuardCode = creds.steamGuardCode
      console.log(`Loaded Steam credentials and live TOTP from Bitwarden item '${bwItem}'.`)
    } else {
      accountName = (await rl.question('Steam account name: ')).trim()
      password = (await rl.question('Steam password: ')).trim()
      steamGuardCode = (await rl.question('Steam Guard 5-char code (from 2FAS / steamguard-cli): '))
        .trim()
        .toUpperCase()
    }

    if (!accountName || !password) {
      throw new Error('Steam account name and password are required')
    }

    const session = new LoginSession(EAuthTokenPlatformType.MobileApp)
    const start = await session.startWithCredentials({
      accountName,
      password,
      steamGuardCode: steamGuardCode || undefined,
    })

    if (start.actionRequired) {
      const code = (await rl.question('Enter Steam Guard code: ')).trim().toUpperCase()
      await session.submitSteamGuardCode(code)
    }

    await new Promise<void>((resolve, reject) => {
      session.on('authenticated', () => {
        resolve()
      })
      session.on('error', reject)
      session.on('timeout', () => reject(new Error('Steam login timed out')))
    })

    if (!session.refreshToken) {
      throw new Error('Authenticated but no refreshToken returned')
    }

    const persisted = await persistBwsSecret('STEAM_FAMILY_REFRESH_TOKEN', session.refreshToken)
    if (persisted) {
      console.log('Saved STEAM_FAMILY_REFRESH_TOKEN via configured secret store.')
    } else {
      console.log('\nSave this value as STEAM_FAMILY_REFRESH_TOKEN (BWS + GitHub Secrets):')
      console.log(session.refreshToken)
    }
  } finally {
    rl.close()
  }
}
