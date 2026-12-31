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

async function runBws(args: string[]): Promise<string> {
  const proc = Bun.spawn(['bws', ...args], {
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
    throw new Error(`bws ${args[0]} failed (exit ${code}): ${stderr.trim()}`)
  }
  return stdout
}

export async function persistBwsSecret(key: string, value: string): Promise<boolean> {
  if (!process.env.BWS_ACCESS_TOKEN) return false
  const projectId = process.env.BWS_PROJECT_ID
  const listArgs = projectId ? ['secret', 'list', projectId] : ['secret', 'list']
  const raw = await runBws(listArgs)
  const secrets = JSON.parse(raw) as BwsSecretSummary[]
  const existing = secrets.find((s) => s.key === key)
  if (existing) {
    await runBws(['secret', 'edit', existing.id, '--value', value])
    console.log(`persisted rotated bws secret: ${key}`)
    return true
  }
  if (projectId) {
    await runBws(['secret', 'create', key, value, projectId])
    console.log(`created bws secret: ${key}`)
    return true
  }
  return false
}
