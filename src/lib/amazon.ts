import { createDecipheriv, createHash } from 'node:crypto'

/** nile login files, base64 by name, as stored in AMAZON_NILE_USER_JSON. */
export interface NileBundle {
  version: 2
  files: Record<string, string>
}

export interface NileLogin {
  tokens: { bearer: { refresh_token: string } }
}

// nile encrypts its login with AES-256-CBC under sha256(user id), and the IV with AES-ECB.
// A first login may still be nile's plain user.json.
export function readNileLogin(stored: NileBundle | NileLogin): NileLogin {
  if ('tokens' in stored) return stored
  const { files } = stored
  const file = (match: (name: string) => boolean) => {
    const name = Object.keys(files).find(match)
    if (!name) throw new Error('AMAZON_NILE_USER_JSON is missing a nile login file')
    return Buffer.from(files[name] ?? '', 'base64')
  }
  const { user_id } = JSON.parse(file((n) => n === 'current_user.json').toString()) as {
    user_id: string
  }
  const key = createHash('sha256').update(user_id).digest()
  const encrypted = file((n) => n.endsWith('.enc'))
  const ivCipher = createDecipheriv('aes-256-ecb', key, null).setAutoPadding(false)
  const iv = Buffer.concat([ivCipher.update(encrypted.subarray(0, 16)), ivCipher.final()])
  const cipher = createDecipheriv('aes-256-cbc', key, iv)
  const login = Buffer.concat([cipher.update(encrypted.subarray(16)), cipher.final()])
  return JSON.parse(login.toString()) as NileLogin
}

/** The refresh token does not rotate, so nile's own login stays valid. */
export async function fetchAmazonAccessToken(stored: NileBundle | NileLogin): Promise<string> {
  const res = await fetch('https://api.amazon.com/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_token: readNileLogin(stored).tokens.bearer.refresh_token,
      source_token_type: 'refresh_token',
      requested_token_type: 'access_token',
      app_name: 'AGSLauncher for Windows',
      app_version: '1.0.0',
    }),
  })
  if (!res.ok) throw new Error(`Amazon token refresh failed: HTTP ${res.status}`)
  return ((await res.json()) as { access_token: string }).access_token
}
