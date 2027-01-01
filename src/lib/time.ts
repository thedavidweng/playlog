export function parseIsoDurationSeconds(iso?: string): number | undefined {
  if (!iso) return undefined
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso)
  if (!m) return undefined
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
}

export const isoDay = (unixSeconds?: number | null): string | undefined =>
  unixSeconds ? new Date(unixSeconds * 1000).toISOString().slice(0, 10) : undefined

export const laterDay = (a?: string, b?: string): string | undefined =>
  (a ?? '') > (b ?? '') ? a : b
