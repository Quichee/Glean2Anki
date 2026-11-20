import type { Accent } from '../dictionary'
import type { Entry } from '../entries'
import { readResponse } from '../network'
import { cachedRecording, rememberRecording } from './audio-cache'

export type AudioFiles = Partial<Record<Accent, { filename: string; acquiredAt: number }>>

const accents = { us: '2', uk: '1' } as const
let blockedUntil = 0

function audioFormat(bytes: Uint8Array): 'wav' | 'mp3' | undefined {
  const signature = (offset: number, tag: string) => Array.from(tag).every((char, index) => bytes[offset + index] === char.charCodeAt(0))
  if (bytes.length >= 44 && signature(0, 'RIFF') && signature(8, 'WAVE')) return 'wav'
  if (bytes.length >= 4 && (signature(0, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) return 'mp3'
}

export async function fetchPronunciation(word: string, accent: Accent) {
  const url = new URL('https://dict.youdao.com/dictvoice')
  url.searchParams.set('audio', word)
  url.searchParams.set('type', accents[accent])
  const key = url.href
  const cached = await cachedRecording(key)
  if (cached) {
    const format = audioFormat(cached.bytes)
    if (format) return { ...cached, format }
  }
  if (Date.now() < blockedUntil) return

  try {
    const response = await fetch(url, {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Accept: 'audio/mpeg, audio/wav' },
    })
    if (response.status === 403 || response.status === 429) blockedUntil = Date.now() + 3000
    if (!response.ok) return
    const bytes = await readResponse(response, 5_000_000)
    const format = audioFormat(bytes)
    if (!format) return
    const recording = { bytes, acquiredAt: Date.now() }
    await rememberRecording(key, recording)
    return { ...recording, format }
  } catch {
    return undefined
  }
}

async function audioPrefix(word: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(word))
  return 'g2a-' + Array.from(new Uint8Array(digest, 0, 12), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function collectAudio(entries: readonly Entry[]) {
  const words = [...new Set(entries.flatMap((entry) => entry.dictionary?.headword ? [entry.dictionary.headword] : []))]
  const names = new Map<string, AudioFiles>()
  const files = new Map<string, Uint8Array>()
  for (let start = 0; start < words.length; start += 3) {
    await Promise.all(words.slice(start, start + 3).map(async (word) => {
      const [prefix, us, uk] = await Promise.all([audioPrefix(word), fetchPronunciation(word, 'us'), fetchPronunciation(word, 'uk')])
      const audio: AudioFiles = {}
      if (us) {
        audio.us = { filename: `${prefix}-us.${us.format}`, acquiredAt: us.acquiredAt }
        files.set(audio.us.filename, us.bytes)
      }
      if (uk) {
        audio.uk = { filename: `${prefix}-uk.${uk.format}`, acquiredAt: uk.acquiredAt }
        files.set(audio.uk.filename, uk.bytes)
      }
      names.set(word, audio)
    }))
  }
  return { names, files }
}
