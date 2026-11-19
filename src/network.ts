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
