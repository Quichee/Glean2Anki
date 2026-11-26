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
    if (url.searchParams.has('__cf_chl_tk')) url.searchParams.delete('__cf_chl_tk')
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
  if (!url) return
  if (!/^#(?:\/|!)/.test(url.hash)) url.hash = ''
  if (/^(?:www\.)?(?:archiveofourown\.org|ao3-cn\.com)$/.test(url.hostname)
      && /^\/works\/\d+(?:\/chapters\/\d+)?\/?$/.test(url.pathname)
      && url.searchParams.has('view_adult')) {
    url.searchParams.delete('view_adult')
  }
  return url.href
}
