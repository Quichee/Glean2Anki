import { extension } from './browser'
import { createPackage } from './anki/package'
import { entryDisplayText, readEntries, type Entry } from './entries'
import { appendSentence } from './sentence'
import { sourceUrl } from './source'

const list = document.querySelector<HTMLDivElement>('#entries')!
const status = document.querySelector<HTMLParagraphElement>('#status')!
const actions = document.querySelector<HTMLDivElement>('#export-actions')!
const exportSelected = document.querySelector<HTMLButtonElement>('#export-selected')!
const exportAll = document.querySelector<HTMLButtonElement>('#export-all')!
const exportStatus = document.querySelector<HTMLParagraphElement>('#export-status')!
const download = document.querySelector<HTMLAnchorElement>('#download')!
const selectedDates = new Set<string>()
let savedEntries: Entry[] = []
let exporting = false
let downloadUrl: string | undefined
let refreshVersion = 0

function updateActions() {
  actions.hidden = savedEntries.length === 0
  exportSelected.disabled = exporting || selectedDates.size === 0
  exportAll.disabled = exporting || savedEntries.length === 0
}

function render(entries: readonly Entry[]) {
  const expanded = new Set(Array.from(list.querySelectorAll<HTMLDetailsElement>('details[open]'), (details) => details.dataset.entryId))
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    const group = groups.get(entry.date) ?? []
    group.push(entry)
    groups.set(entry.date, group)
  }
  list.replaceChildren(...[...groups].map(([date, group]) => {
    const section = document.createElement('section')
    section.className = 'date-group'
    const heading = document.createElement('h2')
    const label = document.createElement('label')
    label.textContent = date
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = selectedDates.has(date)
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedDates.add(date)
      else selectedDates.delete(date)
      updateActions()
    })
    label.prepend(checkbox)
    heading.append(label)
    const words = document.createElement('ul')
    for (const entry of group) {
      const row = document.createElement('li')
      const word = entryDisplayText(entry)
      const url = entry.source && sourceUrl(entry.source.url)
      if (entry.sentence || url) {
        const details = document.createElement('details')
        details.dataset.entryId = entry.id
        details.open = expanded.has(entry.id)
        const summary = document.createElement('summary')
        summary.textContent = word
        details.append(summary)
        if (entry.sentence) {
          const original = document.createElement('p')
          appendSentence(original, entry.sentence)
          details.append(original)
        }
        if (url) {
          const source = document.createElement('a')
          source.href = url
          source.textContent = entry.source?.title || url
          source.target = '_blank'
          source.rel = 'noreferrer'
          details.append(source)
        }
        row.append(details)
      } else {
        row.textContent = word
      }
      words.append(row)
    }
    section.append(heading, words)
    return section
  }))
  status.hidden = entries.length > 0
  status.textContent = entries.length ? '' : '暂无收录'
}

function resetDownload() {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl)
  downloadUrl = undefined
  download.hidden = true
  download.removeAttribute('href')
}

async function exportPackage(entries: readonly Entry[]) {
  if (exporting || !entries.length) return
  resetDownload()
  exporting = true
  updateActions()
  exportStatus.hidden = false
  exportStatus.textContent = '正在生成牌组包…'
  try {
    const bytes = await createPackage(entries)
    downloadUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }))
    download.href = downloadUrl
    download.download = `Glean2Anki-${entries[0].date}-${entries.length}.apkg`
    download.hidden = false
    exportStatus.textContent = `已生成 ${entries.length} 条记录。`
    if (extension.runtime.getManifest().permissions?.includes('sidePanel')) download.click()
  } catch (error) {
    console.error('无法生成 Anki 牌组包。', error)
    exportStatus.textContent = '导出失败，请重试。'
  } finally {
    exporting = false
    updateActions()
  }
}

async function refresh() {
  const version = ++refreshVersion
  try {
    const entries = await readEntries()
    if (version !== refreshVersion) return
    savedEntries = entries
    render(entries)
    updateActions()
  } catch {
    if (version !== refreshVersion) return
    status.hidden = false
    status.textContent = '无法读取词本，请重新打开。'
  }
}

exportSelected.addEventListener('click', () => void exportPackage(savedEntries.filter((entry) => selectedDates.has(entry.date))))
exportAll.addEventListener('click', () => void exportPackage(savedEntries))
extension.storage.onChanged?.addListener((_changes, area) => {
  if (area === 'local') void refresh()
})
window.addEventListener('focus', () => void refresh())
void refresh()
