export function parseIsoDurationSeconds(iso?: string): number | undefined {
  if (!iso) return undefined
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso)
  if (!m) return undefined
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
}

interface BwsSecretSummary {
  id: string
  key: string
}

async function runCmd(
  args: string[],
  input?: string,
  extraEnv?: Record<string, string>,
): Promise<string> {
  const proc = Bun.spawn(args, {
    stdin: input !== undefined ? new Response(input) : undefined,
    stdout: 'pipe',
    stderr: 'pipe',
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) {
    throw new Error(`${args[0]} ${args[1] ?? ''} failed (exit ${code}): ${stderr.trim()}`)
  }
  return stdout
}

export async function persistBwsSecret(key: string, value: string): Promise<boolean> {
  let persisted = false

  if (process.env.BWS_ACCESS_TOKEN) {
    const projectId = process.env.BWS_PROJECT_ID
    const listArgs = projectId ? ['bws', 'secret', 'list', projectId] : ['bws', 'secret', 'list']
    const raw = await runCmd(listArgs)
    const secrets = JSON.parse(raw) as BwsSecretSummary[]
    const bwsKey = process.env.BWS_KEY_PREFIX ? `${process.env.BWS_KEY_PREFIX}${key}` : key
    const existing = secrets.find((s) => s.key === bwsKey || s.key === key)
    if (existing) {
      await runCmd(['bws', 'secret', 'edit', existing.id, '--value', value])
      console.log(`persisted rotated bws secret: ${existing.key}`)
      persisted = true
    } else if (projectId) {
      await runCmd(['bws', 'secret', 'create', bwsKey, value, projectId])
      console.log(`created bws secret: ${bwsKey}`)
      persisted = true
    }
  }

  if (process.env.PLAYLOG_GH_SECRETS_TOKEN && process.env.GITHUB_REPOSITORY) {
    await runCmd(['gh', 'secret', 'set', key, '--repo', process.env.GITHUB_REPOSITORY], value, {
      GH_TOKEN: process.env.PLAYLOG_GH_SECRETS_TOKEN,
    })
    console.log(`persisted rotated GitHub Actions secret: ${key}`)
    persisted = true
  }

  return persisted
}
