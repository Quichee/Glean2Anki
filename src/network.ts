const htmlEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

export function decodeHtmlEntities(text: string) {
  return text.replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity: string) => {
    const normalized = entity.toLowerCase()
    if (!normalized.startsWith('#')) return htmlEntities[normalized] ?? match
    const hex = normalized.startsWith('#x')
    const value = Number.parseInt(normalized.slice(hex ? 2 : 1), hex ? 16 : 10)
    return value <= 0x10ffff ? String.fromCodePoint(value) : match
  })
}

export async function readResponse(response: Response, limit: number) {
  const declaredLength = Number(response.headers.get('content-length'))
  if (declaredLength > limit) throw new Error('响应过大。')
  if (!response.body) throw new Error('服务没有返回内容。')

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      length += chunk.value.length
      if (length > limit) {
        await reader.cancel()
        throw new Error('响应过大。')
      }
      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}
