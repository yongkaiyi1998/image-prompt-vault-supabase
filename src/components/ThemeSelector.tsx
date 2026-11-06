import { Check, ChevronDown, Palette, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { selectTheme, THEMES, validTheme, type Theme } from '../lib/theme'

export function ThemeSelector({ gallery = false }: { gallery?: boolean }) {
  const [theme, setTheme] = useState(() => validTheme(document.documentElement.dataset.theme))
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!open || !gallery) return
    const node = panel.current!, anchor = trigger.current!
    const position = () => {
      const rect = anchor.getBoundingClientRect()
      const mobile = innerWidth < 640
      node.style.left = mobile ? '12px' : Math.max(12, Math.min(innerWidth - 292, rect.right - 280)) + 'px'
      node.style.top = mobile ? '' : rect.bottom + 10 + 'px'
    }
    position(); node.showModal()
    node.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('resize', position)
    return () => { node.close(); document.body.style.overflow = overflow; window.removeEventListener('resize', position); if (anchor.isConnected) anchor.focus({ preventScroll: true }) }
  }, [open, gallery])
  useEffect(() => { if (!gallery) setOpen(false) }, [gallery])
  const choose = (next: Theme) => { selectTheme(next); setTheme(next); setOpen(false) }
  if (!gallery) return <label className="theme-control"><span className="theme-swatch" aria-hidden="true" /><span className="sr-only">配色</span><select aria-label="網站配色" value={theme} onChange={event => choose(validTheme(event.target.value))}>{THEMES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select><ChevronDown size={13} aria-hidden="true" /></label>
  return <div className="archive-theme-control">
    <button ref={trigger} type="button" className="archive-theme-trigger" aria-label="網站配色" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><Palette size={18} strokeWidth={1.5} aria-hidden="true" /><span>{THEMES.find(item => item.id === theme)?.label}</span><ChevronDown size={13} aria-hidden="true" /></button>
    {open && <dialog ref={panel} className="archive-theme-dialog" aria-label="網站配色選項" onCancel={event => { event.preventDefault(); setOpen(false) }} onClick={event => {
      if (event.target !== event.currentTarget) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) setOpen(false)
    }}>
      <div className="archive-theme-heading"><span>選擇配色</span><button type="button" aria-label="關閉配色選項" onClick={() => setOpen(false)}><X size={18} aria-hidden="true" /></button></div>
      <div role="group" aria-label="配色選項">{THEMES.map(item => <button key={item.id} type="button" className="archive-theme-option" data-palette={item.id} aria-pressed={theme === item.id} onClick={() => choose(item.id)}><span className="archive-palette" aria-hidden="true"><i /><i /><i /></span><span>{item.label}</span>{theme === item.id && <Check size={16} aria-hidden="true" />}</button>)}</div>
    </dialog>}
  </div>
}
