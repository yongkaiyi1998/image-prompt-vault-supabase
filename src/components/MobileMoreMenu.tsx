import { MoreHorizontal, Settings, LogOut, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'

export function MobileMoreMenu({ isAdmin, signOut }: { isAdmin: boolean; signOut: () => Promise<void> }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { setOpen(false) }, [pathname, isAdmin])
  useEffect(() => {
    if (!open || !isAdmin) return
    const node = dialog.current!, anchor = trigger.current!
    const position = () => {
      if (innerWidth >= 1024) { setOpen(false); return }
      const bounds = anchor.getBoundingClientRect()
      node.style.left = Math.max(12, Math.min(innerWidth - 252, bounds.right - 240)) + 'px'
      node.style.top = Math.max(12, Math.min(bounds.bottom + 8, innerHeight - node.offsetHeight - 12)) + 'px'
    }
    node.showModal(); position()
    node.querySelector<HTMLAnchorElement>('a')?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('resize', position)
    return () => { node.close(); document.body.style.overflow = overflow; window.removeEventListener('resize', position); if (anchor.isConnected) anchor.focus({ preventScroll: true }) }
  }, [open, isAdmin])
  if (!isAdmin) return null
  return <div className="mobile-more">
    <button ref={trigger} type="button" className="mobile-more-trigger" aria-label="更多導覽" aria-haspopup="dialog" aria-expanded={open} data-active={pathname.startsWith('/admin') || undefined} onClick={() => setOpen(true)}><MoreHorizontal size={18} aria-hidden="true" /><span>更多</span></button>
    {open && <dialog ref={dialog} className="mobile-more-dialog" aria-label="更多導覽" onCancel={event => { event.preventDefault(); setOpen(false) }} onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) setOpen(false)
    }}>
      <div className="mobile-more-heading"><span>更多導覽</span><button type="button" aria-label="關閉更多導覽" onClick={() => setOpen(false)}><X size={18} aria-hidden="true" /></button></div>
      <nav aria-label="管理員導覽"><NavLink to="/admin" onClick={() => setOpen(false)}><Settings size={18} aria-hidden="true" />管理工作區</NavLink><button type="button" title="登出" onClick={() => { setOpen(false); void signOut() }}><LogOut size={18} aria-hidden="true" />登出</button></nav>
    </dialog>}
  </div>
}
