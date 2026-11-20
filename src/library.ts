import { extension, request } from './browser'
import { createPackage } from './anki/package'
import { chosenSense, entriesChanged, entryDisplayText, readEntries, type Entry } from './entries'
import { appendSentence } from './sentence'
import { senseContents, sensePart } from './sense-view'
import { sourceUrl } from './source'

const list = document.querySelector<HTMLDivElement>('#entries')!
const status = document.querySelector<HTMLParagraphElement>('#status')!
const empty = document.querySelector<HTMLElement>('#empty')!
const settings = document.querySelector<HTMLDetailsElement>('.settings')!
const actions = document.querySelector<HTMLDivElement>('#export-actions')!
const exportAll = document.querySelector<HTMLButtonElement>('#export-all')!
const deleteSelected = document.querySelector<HTMLButtonElement>('#delete-selected')!
const operationStatus = document.querySelector<HTMLParagraphElement>('#operation-status')!
const download = document.querySelector<HTMLAnchorElement>('#download')!
const dialog = document.querySelector<HTMLDialogElement>('#confirm-delete')!
const deleteMessage = document.querySelector<HTMLParagraphElement>('#delete-message')!
const directDownload = extension.runtime.getManifest().permissions?.includes('sidePanel')
const selectedDates = new Set<string>()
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
  const details = Array.from(records.querySelectorAll('details'))
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'icon-button date-expand'
  button.disabled = details.length === 0
  const svgNamespace = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(svgNamespace, 'svg')
  icon.setAttribute('viewBox', '0 0 16 16')
  icon.setAttribute('aria-hidden', 'true')
  const chevrons = document.createElementNS(svgNamespace, 'path')
  icon.append(chevrons)
  button.append(icon)

  function updateIcon() {
    const expanded = details.length > 0 && details.every((detail) => detail.open)
    const label = expanded ? '收起全部' : '展开全部'
    button.title = label
    button.setAttribute('aria-label', `${label} ${date}`)
    chevrons.setAttribute('d', expanded
      ? 'M5 3.5 8 6.5 11 3.5 M5 12.5 8 9.5 11 12.5'
      : 'M5 5.5 8 2.5 11 5.5 M5 10.5 8 13.5 11 10.5')
  }
  button.addEventListener('click', () => {
    const expand = details.some((detail) => !detail.open)
    for (const detail of details) detail.open = expand
    updateIcon()
  })
  for (const detail of details) detail.addEventListener('toggle', updateIcon)
  updateIcon()
  return button
}

function senseEditor(entry: Entry) {
  const senses = entry.dictionary!.senses
  const editor = document.createElement('div')
  editor.className = 'sense-editor'
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.textContent = '更改义项'
  const form = document.createElement('form')
  form.hidden = true
  const label = document.createElement('label')
  label.textContent = '所选义项'
  const choice = document.createElement('select')
  for (const [index, sense] of senses.entries()) {
    const text = [sensePart(sense), sense.translation || sense.definition].filter(Boolean).join(' · ')
    choice.add(new Option(text, String(index), false, sense === chosenSense(entry)))
  }
  label.append(choice)
  const sample = document.createElement('div')
  sample.className = 'sense-sample'
  const updateSample = () => sample.replaceChildren(senseContents(senses[choice.selectedIndex]))
  choice.addEventListener('change', updateSample)
  updateSample()
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.textContent = '保存义项'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = '取消'
  const feedback = document.createElement('div')
  feedback.setAttribute('role', 'status')
  const toggleEditor = (open: boolean) => {
    edit.hidden = open
    form.hidden = !open
    if (open) choice.focus()
    else edit.focus()
  }
  edit.addEventListener('click', () => toggleEditor(true))
  cancel.addEventListener('click', () => {
    choice.selectedIndex = senses.indexOf(chosenSense(entry)!)
    updateSample()
    feedback.textContent = ''
    toggleEditor(false)
  })
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    submit.disabled = true
    try {
      const { ok } = await request<{ ok: boolean }>({ action: 'change-sense', id: entry.id, senseIndex: choice.selectedIndex })
      if (!ok) throw new Error('保存义项失败')
      toggleEditor(false)
      await refresh()
    } catch {
      feedback.textContent = '保存义项失败，请重试。'
    } finally {
      submit.disabled = false
    }
  })
  form.append(label, sample, submit, cancel, feedback)
  editor.append(edit, form)
  return editor
}

function render(entries: readonly Entry[]) {
  const expanded = new Set(Array.from(list.querySelectorAll<HTMLDetailsElement>('details[open]'), (details) => details.dataset.entryId))
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) {
    const group = groups.get(entry.date) ?? []
    group.push(entry)
    groups.set(entry.date, group)
  }
  for (const date of selectedDates) if (!groups.has(date)) selectedDates.delete(date)
  list.replaceChildren(...[...groups].map(([date, group]) => {
    const section = document.createElement('section')
    section.className = 'date-group'
    const tools = document.createElement('div')
    tools.className = 'date-toolbar'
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
    const dateActions = document.createElement('div')
    dateActions.className = 'date-actions'
    dateActions.append(iconButton(`导出 ${date}`, 'date-export', () => void exportPackage(group)))
    tools.append(heading, dateActions)
    const words = document.createElement('ul')
    for (const entry of group) {
      const row = document.createElement('li')
      const word = entryDisplayText(entry)
      const url = entry.source && sourceUrl(entry.source.url)
      const sense = chosenSense(entry)
      if (entry.sentence || url || sense) {
        const details = document.createElement('details')
        details.dataset.entryId = entry.id
        details.open = expanded.has(entry.id)
        const summary = document.createElement('summary')
        const name = document.createElement('span')
        name.textContent = word
        summary.append(name)
        if (sense) {
          const hint = document.createElement('span')
          hint.className = 'sense-summary'
          const part = document.createElement('span')
          part.className = 'sense-part'
          part.textContent = sensePart(sense)
          const translation = document.createElement('span')
          translation.textContent = sense.translation || '暂无中文释义'
          hint.append(part, translation)
          if (entry.senseIndex === undefined) {
            const fallback = document.createElement('span')
            fallback.className = 'muted'
            fallback.textContent = '默认义项'
            hint.append(fallback)
          }
          summary.append(hint)
        }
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
        if (sense) details.append(senseEditor(entry))
        row.append(details)
      } else {
        const name = document.createElement('span')
        name.textContent = word
        row.append(name)
      }
      row.append(iconButton(`删除 ${word}`, 'record-delete', () => void deleteEntries([entry]), true))
      words.append(row)
    }
    dateActions.append(dateExpansionButton(date, words))
    section.append(tools, words)
    return section
  }))
  empty.hidden = entries.length > 0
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
document.addEventListener('pointerdown', (event) => {
  if (settings.open && !event.composedPath().includes(settings)) settings.open = false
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
void refresh()
