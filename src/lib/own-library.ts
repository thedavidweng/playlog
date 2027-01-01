import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

const WARNING =
  'data/ holds the library of the repository this one was copied from. Starting your own deletes all of data/, including changes you made there.'

/** A fork or a repository made from the template starts with someone else's library. */
export async function isCopiedRepo(): Promise<boolean> {
  const origin = (await Bun.$`git remote get-url origin`.text()).trim()
  const info = (await Bun.$`gh repo view ${origin} --json isFork,templateRepository`.json()) as {
    isFork: boolean
    templateRepository: object | null
  }
  return info.isFork || info.templateRepository !== null
}

function confirmRemoval(): boolean {
  const { GITHUB_ACTIONS, GITHUB_EVENT_NAME, GITHUB_SHA } = process.env
  if (!GITHUB_ACTIONS) return confirm(`WARNING: ${WARNING}\nDelete it and start your own?`)
  const isScheduled = GITHUB_EVENT_NAME === 'schedule'
  const next = isScheduled
    ? 'Nothing was deleted. To start, run Sync Sources by hand on the Actions tab.'
    : `It was deleted now. To get it back: git checkout ${GITHUB_SHA} -- data`
  console.log(`::warning title=The copied library::${WARNING} ${next}`)
  return !isScheduled
}

export async function startOwnLibrary(
  dataDir: string,
  isCopy = isCopiedRepo,
  mayRemove = confirmRemoval,
): Promise<void> {
  const marker = join(dataDir, '.own-library')
  if ((await Bun.file(marker).exists()) || !(await isCopy())) return
  if (existsSync(dataDir) && !mayRemove()) {
    throw new Error('Stopped. Nothing was deleted or synced.')
  }
  await rm(dataDir, { recursive: true, force: true })
  await Bun.write(marker, '')
}
