import { extension, requestTab } from './browser'
import { fetchPronunciation } from './anki/audio'
import { lookupEntry, type Accent } from './dictionary'
import { changeSense, isCollected, removeEntries, saveEntry, type Capture } from './entries'
import { isTranslationProvider } from './preferences'
import { maxParagraphLength, pageTranslationMenu, translateParagraphs, translationBatchCount } from './translation-service'

extension.runtime.onMessage.addListener((message: {
  action: string; capture?: Capture; selection?: string; headword?: string; accent?: Accent
  id?: string; senseIndex?: number; ids?: string[]; provider?: unknown; texts?: unknown
}, sender, reply) => {
  if (message?.action === 'translate-paragraphs' && sender.tab && isTranslationProvider(message.provider)
      && Array.isArray(message.texts) && message.texts.length > 0 && message.texts.length <= translationBatchCount
      && message.texts.every((text) => typeof text === 'string' && text.trim())
      && message.texts.reduce((length: number, text: string) => length + text.length, 0) <= maxParagraphLength) {
    void translateParagraphs(message.provider, message.texts).then(reply)
    return true
  }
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

if (extension.contextMenus && extension.runtime.getManifest().permissions?.includes('contextMenus')) {
  const translate = '翻译本页'
  let menuVersion = 0

  async function updateTranslationMenu(tabId: number, action: string) {
    const version = ++menuVersion
    const active = await requestTab<boolean>(tabId, { action }).catch(() => false)
    if (menuVersion !== version) return
    try {
      await extension.contextMenus.update(pageTranslationMenu, { title: active ? '关闭本页翻译' : translate })
    } catch {
      // The menu may still be registering after the extension was installed.
    }
  }

  extension.runtime.onInstalled.addListener(() => {
    extension.contextMenus.create({ id: pageTranslationMenu, title: translate, contexts: ['page', 'selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'] })
  })
  extension.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === pageTranslationMenu && tab?.id !== undefined) void updateTranslationMenu(tab.id, 'toggle-page-translation')
  })
  extension.runtime.onMessage.addListener((message: { action?: string }, sender, reply) => {
    if (message?.action !== 'page-translation-changed' || !sender.tab?.active || sender.tab.id === undefined) return
    void updateTranslationMenu(sender.tab.id, 'page-translation-status').then(() => reply(true))
    return true
  })
  extension.tabs.onActivated.addListener(({ tabId }) => void updateTranslationMenu(tabId, 'page-translation-status'))
  extension.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (tab.active && change.status === 'complete') void updateTranslationMenu(tabId, 'page-translation-status')
  })
}

if (extension.runtime.getManifest().permissions?.includes('sidePanel')) {
  const configurePanel = () => {
    void extension.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error)
  }
  extension.runtime.onInstalled.addListener(configurePanel)
  extension.runtime.onStartup.addListener(configurePanel)
  configurePanel()
}
