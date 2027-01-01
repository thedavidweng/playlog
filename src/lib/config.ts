import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { CatalogGame, MetadataCacheFile } from '../types'

const SECTIONS = ['sources', 'metadata', 'extras'] as const
export type Section = (typeof SECTIONS)[number]

interface Module {
  /** Secrets it cannot run without. "A or B" means either one. */
  needs: string[]
  /** Runs once this one is done, when both are turned on. */
  after?: string
}

export interface Source extends Module {
  sync: (dataDir: string) => Promise<void>
  auth?: (args: string[]) => Promise<void>
}

export interface MetadataStep extends Module {
  update: (cache: MetadataCacheFile, games: CatalogGame[]) => Promise<void>
}

export interface Config extends Record<Section, string[]> {
  disabled: Set<string>
}

const SRC = join(import.meta.dir, '..')

export async function available(section: Section): Promise<string[]> {
  const files = await readdir(join(SRC, section))
  return files.map((f) => f.replace(/\.ts$/, '')).sort()
}

export async function parseConfig(text: string): Promise<Config> {
  const raw = Bun.YAML.parse(text) as Partial<Record<Section, string[] | null>> | null
  const config: Config = { sources: [], metadata: [], extras: [], disabled: new Set() }
  for (const section of SECTIONS) {
    const names = await available(section)
    config[section] = raw?.[section] ?? []
    for (const name of config[section]) {
      if (!names.includes(name)) {
        throw new Error(
          `playlog.yaml: no "${name}" in ${section}. Choose from: ${names.join(', ')}`,
        )
      }
    }
    for (const name of names) if (!config[section].includes(name)) config.disabled.add(name)
  }
  return config
}

export async function loadConfig(): Promise<Config> {
  return parseConfig(await Bun.file(join(SRC, '../playlog.yaml')).text())
}

export function missingSecrets(module: Module): string[] {
  return module.needs.filter((need) => !need.split(' or ').some((key) => process.env[key]))
}

export async function loadModule<T extends Module>(section: Section, name: string): Promise<T> {
  return ((await import(join(SRC, section, `${name}.ts`))) as { default: T }).default
}

/** Runs everything at once, except what has to wait for another one. Returns the names that failed. */
export async function runAll<T extends Module>(
  modules: Map<string, T>,
  run: (module: T) => Promise<void>,
): Promise<string[]> {
  const failed: string[] = []
  const started = new Map<string, Promise<void>>()
  const start = (name: string): Promise<void> | undefined => {
    const module = modules.get(name)
    if (!module) return undefined
    const running =
      started.get(name) ??
      (async () => {
        if (module.after) await start(module.after)
        const missing = missingSecrets(module)
        if (missing.length > 0) {
          console.log(`skipping ${name} (${missing.join(', ')} unset)`)
          return
        }
        const begin = performance.now()
        try {
          await run(module)
          console.log(`${name} took ${((performance.now() - begin) / 1000).toFixed(1)}s`)
        } catch (err) {
          failed.push(name)
          console.error(
            `ERROR in ${name}:`,
            err instanceof Bun.$.ShellError ? err.stderr.toString() : err,
          )
        }
      })()
    started.set(name, running)
    return running
  }
  await Promise.all([...modules.keys()].map(async (name) => start(name)))
  return failed
}
