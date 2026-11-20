const browser = (globalThis as typeof globalThis & { browser?: typeof chrome }).browser
const promises = Boolean(browser?.runtime?.id)
export const extension = promises ? browser! : chrome

function withCallback<T>(start: (finish: (value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    start((value) => {
      const error = extension.runtime.lastError
      if (error) reject(new Error(error.message))
      else resolve(value)
    })
  })
}

export async function request<T>(message: object): Promise<T> {
  const response: T | undefined = promises
    ? await extension.runtime.sendMessage(message)
    : await withCallback<T | undefined>((finish) => extension.runtime.sendMessage(message, finish))
  if (response === undefined) throw new Error('扩展未返回结果。')
  return response
}

export function saveLocal(items: Record<string, unknown>): Promise<void> {
  return promises ? extension.storage.local.set(items) : withCallback((finish) => extension.storage.local.set(items, finish))
}

export function readLocal(): Promise<Record<string, unknown>> {
  return promises ? extension.storage.local.get(null) : withCallback((finish) => extension.storage.local.get(null, finish))
}

export function removeLocal(keys: string[]): Promise<void> {
  return promises ? extension.storage.local.remove(keys) : withCallback((finish) => extension.storage.local.remove(keys, finish))
}
