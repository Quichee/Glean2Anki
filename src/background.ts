import { extension } from './browser'
import { lookupEntry } from './dictionary'
import { saveEntry, type Capture } from './entries'

extension.runtime.onMessage.addListener((message: { action: string; capture?: Capture; selection?: string }, _sender, reply) => {
  if (message?.action === 'lookup' && typeof message.selection === 'string') {
    void lookupEntry(message.selection).then(reply)
    return true
  }
  if (message?.action === 'save' && typeof message.capture?.selection === 'string' && message.capture.selection.trim()) {
    saveEntry(message.capture).then(() => reply({ ok: true }), () => reply({ ok: false }))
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
