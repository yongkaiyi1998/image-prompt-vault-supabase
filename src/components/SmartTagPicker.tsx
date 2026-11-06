import { Check, Plus, Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { normalizeTagName, parseTagNames } from '../lib/tagSelection'
import type { Tag } from '../types'

interface SmartTagPickerProps {
  tags: Tag[]
  selectedIds: string[]
  onSelectedIdsChange: (value: string[]) => void
  newTagNames: string[]
  onNewTagNamesChange: (value: string[]) => void
  onUnconfirmedChange: (value: boolean) => void
}

export function SmartTagPicker({ tags, selectedIds, onSelectedIdsChange, newTagNames, onNewTagNamesChange, onUnconfirmedChange }: SmartTagPickerProps) {
  const [query, setQuery] = useState('')
  const [bulkText, setBulkText] = useState('')
  const [toConfirm, setToConfirm] = useState<string[]>([])
  const [message, setMessage] = useState('')
  useEffect(() => { onUnconfirmedChange(toConfirm.length > 0) }, [toConfirm, onUnconfirmedChange])
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const matchingTags = tags.filter((tag) => normalizeTagName(tag.name).includes(normalizeTagName(query)))
  const selectedTags = tags.filter((tag) => selectedSet.has(tag.id))

  const processNames = (raw: string) => {
    const names = parseTagNames(raw)
    if (!names.length) return
    const selected = new Set(selectedIds)
    const newNames = new Set(newTagNames.map(normalizeTagName))
    const waiting = new Map<string, string>(toConfirm.map((name): [string, string] => [normalizeTagName(name), name]))
    for (const name of names) {
      if (name.length > 40) { setMessage(`「${name}」超過 40 個字，請先縮短名稱。`); return }
    }
    for (const name of names) {
      const existing = tags.find((tag) => normalizeTagName(tag.name) === normalizeTagName(name))
      if (existing) selected.add(existing.id)
      else if (!newNames.has(normalizeTagName(name))) waiting.set(normalizeTagName(name), name)
    }
    onSelectedIdsChange([...selected])
    setToConfirm([...waiting.values()])
    setBulkText('')
    setMessage(`已辨識 ${names.length} 個標籤。${waiting.size ? `有 ${waiting.size} 個新標籤需要確認。` : ''}`)
  }
  const toggleTag = (id: string) => onSelectedIdsChange(selectedSet.has(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id])

  return <div className="admin-tag-picker mt-5 space-y-4">
    <div className="admin-selected-tags">
      <p className="label">已選取（{selectedTags.length + newTagNames.length}）</p>
      {!selectedTags.length && !newTagNames.length && <p className="text-sm text-stone-500">尚未選取標籤，搜尋或批量貼上以加入。</p>}
      <div className="flex flex-wrap gap-2" aria-label="已選取的標籤">
        {selectedTags.map((tag) => <button type="button" key={tag.id} onClick={() => toggleTag(tag.id)} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-stone-100 px-3 py-2 text-sm hover:bg-stone-200" aria-label={`移除 ${tag.name}`}>{tag.name}<X size={14} /></button>)}
        {newTagNames.map((name) => <button type="button" key={normalizeTagName(name)} onClick={() => onNewTagNamesChange(newTagNames.filter((item) => normalizeTagName(item) !== normalizeTagName(name)))} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-amber-50 px-3 py-2 text-sm text-amber-900 hover:bg-amber-100" aria-label={`移除待建立標籤 ${name}`}>{name}<span className="text-xs">待建立</span><X size={14} /></button>)}
      </div>
    </div>
    <div>
      <label className="label" htmlFor="tag-search">搜尋現有標籤</label>
      <div className="relative"><Search size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-stone-400" /><input id="tag-search" className="field pl-11" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="輸入名稱快速尋找標籤…" /></div>
      {query.trim() && <div className="mt-3 flex max-h-44 flex-wrap content-start gap-2 overflow-y-auto rounded-2xl border border-stone-200 p-3" aria-label="現有標籤">
        {matchingTags.map((tag) => <button key={tag.id} type="button" aria-pressed={selectedSet.has(tag.id)} onClick={() => toggleTag(tag.id)} className={`inline-flex min-h-11 items-center gap-1 rounded-full border px-3 py-2 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade ${selectedSet.has(tag.id) ? 'border-jade bg-jade text-white' : 'border-stone-300 hover:border-jade'}`}>{selectedSet.has(tag.id) && <Check size={13} />}{tag.name}</button>)}
        {!matchingTags.length && <p className="py-2 text-sm text-stone-500">找不到符合的標籤，可在下方批量貼上並確認新增。</p>}
      </div>}
    </div>
    <details className="admin-tag-bulk"><summary>批量貼上標籤</summary>
      <label className="label" htmlFor="tag-bulk">批量貼上標籤</label>
      <textarea id="tag-bulk" className="field min-h-20 resize-y" value={bulkText} onChange={(event) => { setBulkText(event.target.value); setMessage('') }} placeholder="真人寫實 · 女性人像 · 室內攝影" />
      <p className="mt-1 text-xs text-stone-500">支援 ·、逗號、頓號、分號及換行。自動選取現有標籤；新標籤須確認後才會在儲存時建立。</p>
      <button type="button" disabled={!bulkText.trim()} onClick={() => processNames(bulkText)} className="btn-secondary mt-3 min-h-11"><Plus size={15} />辨識並加入</button>
    </details>
    {message && <p role="status" className="text-sm text-stone-600">{message}</p>}
    {toConfirm.length > 0 && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm font-medium">確認新增標籤（{toConfirm.length}）</p>
      <div className="mt-3 flex flex-wrap gap-2">{toConfirm.map((name) => <span key={normalizeTagName(name)} className="rounded-full bg-white px-3 py-1.5 text-sm">{name}</span>)}</div>
      <p className="mt-2 text-xs text-stone-600">確認後僅會暫存；按下「儲存」才寫入資料庫。</p>
      <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-primary" onClick={() => { onNewTagNamesChange([...newTagNames, ...toConfirm]); setToConfirm([]); setMessage('已加入待建立標籤，儲存時才會建立。') }}>確認加入</button><button type="button" className="btn-secondary" onClick={() => { setToConfirm([]); setMessage('已取消尚未確認的新標籤。') }}>取消新增</button></div>
    </div>}

  </div>
}
