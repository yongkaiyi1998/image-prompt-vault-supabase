import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

// Native composition owns the input. URL acknowledgements must never rewrite
// a pre-edit range; external navigation still restores the visible query.
export function GallerySearch({ query, onQuery, label = '搜尋提示詞', placeholder = '標題或提示詞關鍵字…', maxLength }: { query: string; onQuery: (value: string) => void; label?: string; placeholder?: string; maxLength?: number }) {
  const input = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const submitted = useRef(query)
  const pending = useRef(new Set<string>())
  const [hasValue, setHasValue] = useState(Boolean(query))
  useEffect(() => {
    if (pending.current.has(query)) {
      if (query === submitted.current) pending.current.clear()
      return
    }
    if (composing.current) return
    submitted.current = query
    if (input.current) input.current.value = query
    setHasValue(Boolean(query))
  }, [query])
  const commit = (value: string) => {
    setHasValue(Boolean(value))
    if (value === submitted.current) return
    submitted.current = value
    pending.current.add(value)
    onQuery(value)
  }
  return <label className="archive-search">
    <Search size={21} strokeWidth={1.5} aria-hidden="true" />
    <span className="archive-search-text"><span>{label === '搜尋提示詞' ? '搜尋圖庫' : label}</span>
      <input ref={input} type="search" name="q" autoComplete="off" spellCheck={false} defaultValue={query} placeholder={placeholder} aria-label={label} maxLength={maxLength}
        onCompositionStart={() => { composing.current = true }}
        onCompositionEnd={event => { composing.current = false; commit(event.currentTarget.value) }}
        onChange={event => {
          setHasValue(Boolean(event.currentTarget.value))
          if (!composing.current && !(event.nativeEvent as InputEvent).isComposing) commit(event.currentTarget.value)
        }} />
    </span>
    {hasValue && <button type="button" aria-label="清除搜尋" onClick={() => { composing.current = false; if (input.current) input.current.value = ''; commit(''); input.current?.focus() }}><X size={18} aria-hidden="true" /></button>}
  </label>
}
