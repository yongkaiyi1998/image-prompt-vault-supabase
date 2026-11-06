import { Check, ChevronDown, Search, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

interface Option { id: string; name: string }

interface Props {
  label: string
  options: Option[]
  selectedIds: string[]
  onChange: (ids: string[]) => void
  multiple?: boolean
  allowAll?: boolean
}

export function SearchableFilter({ label, options, selectedIds, onChange, multiple = false, allowAll = true }: Props) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const panelId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current!
    const trigger = triggerRef.current!
    const position = () => {
      if (window.matchMedia('(min-width: 640px)').matches) {
        const anchor = trigger.getBoundingClientRect()
        const top = Math.max(12, Math.min(anchor.bottom + 8, window.innerHeight - 160))
        panel.style.left = Math.max(12, Math.min(anchor.left, window.innerWidth - 316)) + 'px'
        panel.style.top = top + 'px'
        panel.style.maxHeight = Math.max(0, window.innerHeight - top - 12) + 'px'
      } else {
        panel.style.left = ''; panel.style.top = ''; panel.style.maxHeight = ''
      }
    }
    position()
    panel.showModal()
    inputRef.current?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const controls = panel.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])')
      const first = controls[0], last = controls[controls.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    panel.addEventListener('keydown', trapTab)
    window.addEventListener('resize', position)
    return () => {
      panel.removeEventListener('keydown', trapTab)
      window.removeEventListener('resize', position)
      panel.close()
      document.body.style.overflow = overflow
      trigger.focus()
    }
  }, [open])

  const visible = options.filter((option) => option.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const chosen = options.find((option) => option.id === selectedIds[0])
  const caption = multiple && selectedIds.length ? `${label} (${selectedIds.length})` : chosen?.name ?? `全部${label}`

  const close = () => {
    setOpen(false)
    setSearch('')
    triggerRef.current?.focus()
  }
  const toggle = (id: string) => {
    if (multiple) {
      onChange(selectedIds.includes(id) ? selectedIds.filter((value) => value !== id) : [...selectedIds, id])
    } else {
      onChange(id ? [id] : [])
      close()
    }
  }

  return (
    <div className={`relative min-w-0 ${open ? 'z-50' : ''}`}>
      <button ref={triggerRef} type="button" onClick={() => { setOpen(!open); setSearch('') }} aria-expanded={open} aria-haspopup="dialog" aria-controls={panelId} className="field flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-full py-2 text-left sm:w-auto sm:min-w-36">
        <span className="min-w-0 max-w-40 truncate">{caption}</span><ChevronDown size={16} aria-hidden="true" className="shrink-0 text-stone-500" />
      </button>
      {open && <dialog ref={panelRef} id={panelId} aria-label={`選擇${label}`} onCancel={(event) => { event.preventDefault(); close() }} onClick={(event) => {
          if (event.target !== event.currentTarget) return
          const rect = event.currentTarget.getBoundingClientRect()
          if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
        }} className="fixed inset-x-3 bottom-3 top-auto m-0 max-h-[calc(100dvh-1.5rem)] w-auto max-w-none overflow-y-auto overscroll-contain rounded-2xl border border-stone-200 bg-white p-3 text-ink shadow-card backdrop:bg-black/30 sm:bottom-auto sm:right-auto sm:w-76 sm:backdrop:bg-transparent">
          <div className="relative mb-2">
            <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-500" />
            <input ref={inputRef} className="field w-full rounded-xl py-2 pl-9 pr-3" placeholder={`搜尋${label}…`} aria-label={`搜尋${label}`} value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto" role="group" aria-label={`${label}選項`}>
            {!multiple && allowAll && <button type="button" onClick={() => toggle('')} className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-stone-100">全部{label}{!selectedIds.length && <Check size={16} className="text-jade" />}</button>}
            {visible.map((option) => <button type="button" key={option.id} aria-pressed={selectedIds.includes(option.id)} onClick={() => toggle(option.id)} className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-stone-100 ${selectedIds.includes(option.id) ? 'bg-jade/10 text-jade' : ''}`}>
              <span className="break-words">{option.name}</span>{selectedIds.includes(option.id) && <Check size={16} aria-hidden="true" className="shrink-0" />}
            </button>)}
            {!visible.length && <p className="px-3 py-5 text-center text-sm text-stone-600">找不到符合的{label}</p>}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-stone-100 pt-3">
            {multiple ? <button type="button" className="inline-flex min-h-11 items-center gap-1 px-2 text-xs text-stone-600 hover:text-ink" onClick={() => onChange([])}><X size={14} />清除選取</button> : <span />}
            <button type="button" className="btn-primary" onClick={close}>完成</button>
          </div>
      </dialog>}
    </div>
  )
}
