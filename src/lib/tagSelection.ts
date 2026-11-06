export function normalizeTagName(value: string): string {
  return value.trim().normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase()
}

export function parseTagNames(value: string): string[] {
  const seen = new Set<string>()
  return value.split(/[·,，、;；\n\r]+/).map((name) => name.trim().replace(/\s+/g, ' ')).filter((name) => {
    const key = normalizeTagName(name)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function slugifyTag(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}-]/gu, '')
  return normalized || crypto.randomUUID().slice(0, 8)
}
