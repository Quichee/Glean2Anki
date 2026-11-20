import { extension } from './browser'
import { fetchPronunciation } from './anki/audio'
import { lookupEntry, type Accent } from './dictionary'
import { changeSense, isCollected, removeEntries, saveEntry, type Capture } from './entries'

extension.runtime.onMessage.addListener((message: {
  action: string; capture?: Capture; selection?: string; headword?: string; accent?: Accent
  id?: string; senseIndex?: number; ids?: string[]
}, _sender, reply) => {
  if (message?.action === 'lookup' && typeof message.selection === 'string') {
    void lookupEntry(message.selection).then(reply)
    return true
  }
  if (message?.action === 'change-sense' && typeof message.id === 'string' && typeof message.senseIndex === 'number') {
    void changeSense(message.id, message.senseIndex).then((ok) => reply({ ok }), () => reply({ ok: false }))
    return true
  }
  if (message?.action === 'delete-entries' && Array.isArray(message.ids) && message.ids.every((id) => typeof id === 'string')) {
    void removeEntries(message.ids).then(() => reply({ ok: true }), () => reply({ ok: false }))
    return true
  }
  if (typeof message?.capture?.selection === 'string' && message.capture.selection.trim()) {
    if (message.action === 'collection-status') {
      void isCollected(message.capture).then((collected) => reply({ collected }), () => reply({ collected: null }))
      return true
    }
    if (message.action === 'save') {
      void saveEntry(message.capture).then((outcome) => reply({ outcome }), () => reply({ outcome: 'error' }))
      return true
    }
  }
  if (message?.action === 'pronounce' && typeof message.headword === 'string' && message.headword.trim()
      && (message.accent === 'us' || message.accent === 'uk')) {
    void fetchPronunciation(message.headword, message.accent).then((recording) => {
      let data = ''
      if (recording) {
        for (let offset = 0; offset < recording.bytes.length; offset += 8192) {
          data += String.fromCharCode(...recording.bytes.subarray(offset, offset + 8192))
        }
      }
      reply({ audio: data ? btoa(data) : null })
    }, () => reply({ audio: null }))
    return true
  }
})

if (extension.runtime.getManifest().permissions?.includes('sidePanel')) {
  const configurePanel = () => {
    void extension.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error)
  }
  extension.runtime.onInstalled.addListener(configurePanel)
  extension.runtime.onStartup.addListener(configurePanel)
  configurePanel()
}
