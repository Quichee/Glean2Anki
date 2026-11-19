export interface Source {
  title: string
  url: string
}

export function sourceUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    url.username = ''
    url.password = ''
    return url.href
  } catch {
    return undefined
  }
}
