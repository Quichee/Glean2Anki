export interface Recording {
  bytes: Uint8Array
  acquiredAt: number
}

const storeName = 'pronunciations'
const fallback = new Map<string, Recording>()
let opening: Promise<IDBDatabase> | undefined

function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('glean2anki-media', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Media database is blocked.'))
  })
  return opening
}

export async function cachedRecording(key: string): Promise<Recording | undefined> {
  const value = fallback.get(key)
  if (value) return value
  try {
    const connection = await database()
    return await new Promise((resolve, reject) => {
      const request = connection.transaction(storeName).objectStore(storeName).get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return undefined
  }
}

export async function rememberRecording(key: string, value: Recording) {
  try {
    const connection = await database()
    await new Promise<void>((resolve, reject) => {
      const transaction = connection.transaction(storeName, 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
      transaction.objectStore(storeName).put(value, key)
    })
  } catch {
    if (fallback.size >= 128) fallback.delete(fallback.keys().next().value!)
    fallback.set(key, value)
  }
}
