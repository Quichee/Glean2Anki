export interface Source {
  title: string
  url: string
}

function httpUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    url.username = ''
    url.password = ''
    return url
  } catch {
    return undefined
  }
}

export function sourceUrl(raw: string) {
  return httpUrl(raw)?.href
}

export function sourcePage(raw: string) {
  const url = httpUrl(raw)
  if (url && !/^#(?:\/|!)/.test(url.hash)) url.hash = ''
  return url?.href
}
