import type { SourceSnapshot } from '../types'

export async function readSnapshot(path: string): Promise<SourceSnapshot | undefined> {
  const file = Bun.file(path)
  return (await file.exists()) ? ((await file.json()) as SourceSnapshot) : undefined
}
