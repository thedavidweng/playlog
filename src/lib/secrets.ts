interface BwsSecret {
  id: string
  key: string
}

/** Stores a renewed login where the next sync reads it. `print` shows it when there is nowhere to store it. */
export async function persistSecret(key: string, value: string, print = false): Promise<void> {
  const { BWS_ACCESS_TOKEN, PLAYLOG_GH_SECRETS_TOKEN, GITHUB_REPOSITORY } = process.env
  let isStored = false
  if (BWS_ACCESS_TOKEN) {
    const secrets = (await Bun.$`bws secret list`.quiet().json()) as BwsSecret[]
    const secret = secrets.find((s) => s.key === key || s.key === `PLAYLOG_${key}`)
    if (secret) {
      await Bun.$`bws secret edit ${secret.id} --value ${value}`.quiet()
      console.log(`stored ${secret.key} in bws`)
      isStored = true
    }
  }
  if (PLAYLOG_GH_SECRETS_TOKEN && GITHUB_REPOSITORY) {
    await Bun.$`gh secret set ${key} --repo ${GITHUB_REPOSITORY} < ${new Response(value)}`
      .env({ ...process.env, GH_TOKEN: PLAYLOG_GH_SECRETS_TOKEN })
      .quiet()
    console.log(`stored ${key} in GitHub Actions secrets`)
    isStored = true
  }
  if (!isStored && print) console.log(`Save this as the secret ${key}:\n${value}`)
}
