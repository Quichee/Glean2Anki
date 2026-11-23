import { extension, request } from './browser'
import { createPackage } from './anki/package'
import type { Sense } from './dictionary'
import { chosenSense, entriesChanged, entryDisplayText, readEntries, type Entry } from './entries'
import { appendSentence } from './sentence'
import { senseDefinition, sensePartLabel } from './sense-view'
import { initSettingsPanel } from './settings-panel'
import { sourceUrl } from './source'

const list = document.querySelector<HTMLDivElement>('#entries')!
const status = document.querySelector<HTMLParagraphElement>('#status')!
const empty = document.querySelector<HTMLElement>('#empty')!
const actions = document.querySelector<HTMLDivElement>('#export-actions')!
const search = document.querySelector<HTMLInputElement>('#library-search')!
const noMatches = document.querySelector<HTMLParagraphElement>('#no-matches')!
const exportAll = document.querySelector<HTMLButtonElement>('#export-all')!
const deleteSelected = document.querySelector<HTMLButtonElement>('#delete-selected')!
const operationStatus = document.querySelector<HTMLParagraphElement>('#operation-status')!
const download = document.querySelector<HTMLAnchorElement>('#download')!
const dialog = document.querySelector<HTMLDialogElement>('#confirm-delete')!
const deleteMessage = document.querySelector<HTMLParagraphElement>('#delete-message')!
const directDownload = extension.runtime.getManifest().permissions?.includes('sidePanel')
const selectedDates = new Set<string>()
const collapsedDates = new Set<string>()
let savedEntries: Entry[] = []
let busy = false
let pendingDelete: readonly Entry[] = []
let downloadUrl: string | undefined
let refreshVersion = 0
let entriesSnapshot: string | undefined

function updateActions() {
  actions.hidden = savedEntries.length === 0
  deleteSelected.disabled = busy || selectedDates.size === 0
  exportAll.disabled = busy || savedEntries.length === 0
  for (const button of list.querySelectorAll<HTMLButtonElement>('.date-export, .record-delete')) button.disabled = busy
}

function iconButton(label: string, icon: string, action: () => void, danger = false) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `icon-button ${icon}${danger ? ' danger' : ''}`
  button.setAttribute('aria-label', label)
  button.title = label
  if (icon === 'record-delete') button.textContent = '×'
  if (icon === 'date-export') button.textContent = '↓'
  button.addEventListener('click', action)
  return button
}

function dateExpansionButton(date: string, records: HTMLElement) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'icon-button date-expand'
  button.setAttribute('aria-controls', records.id)
  const svgNamespace = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(svgNamespace, 'svg')
  icon.setAttribute('viewBox', '0 0 16 16')
  icon.setAttribute('aria-hidden', 'true')
  const chevrons = document.createElementNS(svgNamespace, 'path')
  icon.append(chevrons)
  button.append(icon)

  function updateIcon() {
    const expanded = !collapsedDates.has(date)
    const label = expanded ? '收起全部' : '展开全部'
    records.hidden = !expanded
    button.title = label
    button.setAttribute('aria-label', `${label} ${date}`)
    button.setAttribute('aria-expanded', String(expanded))
    chevrons.setAttribute('d', expanded
      ? 'M5 3.5 8 6.5 11 3.5 M5 12.5 8 9.5 11 12.5'
      : 'M5 5.5 8 2.5 11 5.5 M5 10.5 8 13.5 11 10.5')
  }
  button.addEventListener('click', () => {
    if (!collapsedDates.delete(date)) collapsedDates.add(date)
    updateIcon()
  })
  updateIcon()
  return button
}

function showSenseSummary(hint: HTMLElement, sense: Sense) {
  const part = sensePartLabel(sense)
  const translation = document.createElement('span')
  translation.textContent = sense.translation || '暂无中文释义'
  hint.replaceChildren()
  if (part) hint.append(part)
  hint.append(translation)
}

function senseEditor(entry: Entry, current: Sense, hint: HTMLElement) {
  const senses = entry.dictionary!.senses
  const editor = document.createElement('div')
  editor.className = 'sense-editor'
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'sense-toggle'
  const choices = document.createElement('div')
  choices.id = `sense-choices-${entry.id}`
  choices.className = 'sense-choices'
  choices.setAttribute('role', 'group')
  const prompt = document.createElement('p')
  prompt.id = `${choices.id}-prompt`
  prompt.textContent = '选择与原句匹配的释义'
  choices.setAttribute('aria-labelledby', prompt.id)
  choices.append(prompt)
  toggle.setAttribute('aria-controls', choices.id)
  const feedback = document.createElement('p')
  feedback.className = 'sense-feedback'
  feedback.setAttribute('role', 'status')
  let switching = false
  function setOpen(open: boolean) {
    choices.hidden = !open
    toggle.textContent = open ? '收起义项' : '更换义项'
    toggle.setAttribute('aria-expanded', String(open))
  }
  toggle.addEventListener('click', () => {
    if (switching) return
    feedback.textContent = ''
    setOpen(choices.hidden === true)
  })
  for (const [index, sense] of senses.entries()) {
    const choice = document.createElement('button')
    choice.type = 'button'
    choice.className = 'sense-choice'
    choice.setAttribute('aria-pressed', String(sense === current))
    choice.append(senseDefinition(sense))
    choice.addEventListener('click', async () => {
      if (switching) return
      feedback.textContent = ''
      setOpen(false)
      toggle.focus({ preventScroll: true })
      if (sense === current) return
      switching = true
      toggle.setAttribute('aria-disabled', 'true')
      showSenseSummary(hint, sense)
      try {
        const { ok } = await request<{ ok: boolean }>({ action: 'change-sense', id: entry.id, senseIndex: index })
        if (!ok) throw new Error('保存义项失败')
        await refresh()
      } catch {
        showSenseSummary(hint, current)
        feedback.textContent = '切换失败，请重试。'
        setOpen(true)
        choice.focus({ preventScroll: true })
      } finally {
        switching = false
        toggle.removeAttribute('aria-disabled')
      }
    })
    choices.append(choice)
  }
  setOpen(false)
  editor.append(toggle, choices, feedback)
  return editor
}

function entryCard(entry: Entry) {
  const card = document.createElement('li')
  card.className = 'entry-card'
  card.dataset.entryId = entry.id
  const header = document.createElement('div')
  header.className = 'entry-header'
  const title = document.createElement('h3')
  const word = entryDisplayText(entry)
  title.textContent = word
  title.title = word
  header.append(title, iconButton(`删除 ${word}`, 'record-delete', () => void deleteEntries([entry]), true))
  card.append(header)

  const sense = chosenSense(entry)
  const hint = document.createElement('p')
  if (sense) {
    hint.className = 'sense-summary'
    showSenseSummary(hint, sense)
    card.append(hint)
  }
  if (entry.translation) {
    const translation = document.createElement('p')
    translation.className = 'entry-translation'
    translation.lang = 'zh-CN'
    translation.textContent = entry.translation
    card.append(translation)
  }
  if (entry.sentence) {
    const original = document.createElement('p')
    original.className = 'entry-original'
    appendSentence(original, entry.sentence)
    card.append(original)
  }
  const url = entry.source && sourceUrl(entry.source.url)
  if (url) {
    const source = document.createElement('a')
    source.className = 'entry-source'
    source.href = url
    source.textContent = entry.source?.title || url
    source.target = '_blank'
    source.rel = 'noreferrer'
    card.append(source)
  }
  if (sense) card.append(senseEditor(entry, sense, hint))
  return card
}

function render(entries: readonly Entry[]) {
  const query = search.value.trim().replace(/\s+/g, ' ').toLowerCase()
  const focused = document.activeElement
  const focusedEditor = focused?.matches('.sense-toggle') ? focused.closest<HTMLElement>('.entry-card')?.dataset.entryId : undefined
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    const group = groups.get(entry.date) ?? []
    group.push(entry)
    groups.set(entry.date, group)
  }
  for (const date of selectedDates) if (!groups.has(date)) selectedDates.delete(date)
  for (const date of collapsedDates) if (!groups.has(date)) collapsedDates.delete(date)
  const sections: HTMLElement[] = []
  for (const [date, group] of groups) {
    const matches = query ? group.filter((entry) => [
      entry.dictionary?.headword, entry.selection, entry.translation,
      ...(entry.dictionary?.senses.map((sense) => sense.translation) ?? []),
    ].some((field) => field?.replace(/\s+/g, ' ').toLowerCase().includes(query))) : group
    if (!matches.length) continue
    const section = document.createElement('section')
    section.className = 'date-group'
    const tools = document.createElement('div')
    tools.className = 'date-toolbar'
    const heading = document.createElement('h2')
    const label = document.createElement('label')
    label.textContent = `${date}（${group.length}）`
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
    const dateActions = document.createElement('div')
    dateActions.className = 'date-actions'
    dateActions.append(iconButton(`导出 ${date}`, 'date-export', () => void exportPackage(group)))
    tools.append(heading, dateActions)
    const words = document.createElement('ul')
    words.id = `cards-${date}`
    words.className = 'date-cards'
    for (const entry of matches) words.append(entryCard(entry))
    if (!query) dateActions.append(dateExpansionButton(date, words))
    section.append(tools, words)
    sections.push(section)
  }
  list.replaceChildren(...sections)
  if (focusedEditor) {
    list.querySelector<HTMLButtonElement>(`.entry-card[data-entry-id="${CSS.escape(focusedEditor)}"] .sense-toggle`)?.focus({ preventScroll: true })
  }
  empty.hidden = entries.length > 0
  noMatches.hidden = !query || !entries.length || sections.length > 0
}

function resetDownload() {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl)
  downloadUrl = undefined
  download.hidden = true
  download.removeAttribute('href')
}

async function exportPackage(entries: readonly Entry[]) {
  if (busy || !entries.length) return
  resetDownload()
  busy = true
  updateActions()
  showStatus('正在生成牌组包…')
  try {
    const bytes = await createPackage(entries)
    downloadUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }))
    download.href = downloadUrl
    download.download = `Glean2Anki-${entries[0].date}-${entries.length}.apkg`
    download.hidden = Boolean(directDownload)
    if (directDownload) download.click()
    showStatus('')
  } catch (error) {
    console.error('无法生成 Anki 牌组包。', error)
    showStatus('导出失败，请重试。')
  } finally {
    busy = false
    updateActions()
  }
}

function showStatus(message: string) {
  operationStatus.textContent = message
  operationStatus.hidden = !message
}

function confirmDeletion(entries: readonly Entry[]) {
  if (busy || dialog.open || !entries.length) return
  const dates = [...new Set(entries.map(({ date }) => date))]
  pendingDelete = entries
  deleteMessage.textContent = `将删除 ${dates.join('、')} 的 ${entries.length} 条收录记录。`
  dialog.returnValue = ''
  dialog.showModal()
}

async function deleteEntries(entries: readonly Entry[]) {
  if (busy || !entries.length) return
  busy = true
  resetDownload()
  showStatus('')
  updateActions()
  try {
    const { ok } = await request<{ ok: boolean }>({ action: 'delete-entries', ids: entries.map(({ id }) => id) })
    if (!ok) throw new Error('删除失败')
    await refresh()
  } catch {
    showStatus('删除失败，请重试。')
  } finally {
    busy = false
    updateActions()
  }
}

async function refresh() {
  const version = ++refreshVersion
  try {
    const entries = await readEntries()
    if (version !== refreshVersion) return
    const snapshot = JSON.stringify(entries)
    if (snapshot !== entriesSnapshot) {
      render(entries)
      savedEntries = entries
      entriesSnapshot = snapshot
    }
    status.hidden = true
    status.textContent = ''
    updateActions()
  } catch {
    if (version !== refreshVersion) return
    status.hidden = false
    status.textContent = '无法读取词本，请重新打开。'
  }
}

exportAll.addEventListener('click', () => void exportPackage(savedEntries))
search.addEventListener('input', () => {
  render(savedEntries)
  updateActions()
})
deleteSelected.addEventListener('click', () => confirmDeletion(savedEntries.filter(({ date }) => selectedDates.has(date))))
dialog.addEventListener('close', () => {
  const entries = pendingDelete
  pendingDelete = []
  if (dialog.returnValue === 'delete') void deleteEntries(entries)
})
extension.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && entriesChanged(changes)) void refresh()
})
window.addEventListener('focus', () => void refresh())
initSettingsPanel()
void refresh()
