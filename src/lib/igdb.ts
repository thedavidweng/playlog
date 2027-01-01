export type IgdbQuery = <T>(endpoint: string, body: string) => Promise<T[]>

export async function connectIgdb(): Promise<IgdbQuery> {
  const clientId = process.env.TWITCH_CLIENT_ID
  const clientSecret = process.env.TWITCH_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error('TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are required')
  }
  const tokenRes = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
    }),
  })
  if (!tokenRes.ok) throw new Error(`Twitch token request failed: HTTP ${tokenRes.status}`)
  const { access_token: token } = (await tokenRes.json()) as { access_token: string }

  return async <T>(endpoint: string, body: string) => {
    const res = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
      method: 'POST',
      headers: { 'Client-ID': clientId, Authorization: `Bearer ${token}` },
      body,
    })
    if (!res.ok) throw new Error(`IGDB ${endpoint} failed: HTTP ${res.status}`)
    await Bun.sleep(300)
    return (await res.json()) as T[]
  }
}
