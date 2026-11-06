import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { requireSupabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'

// Administrator-only URLs are fetched with a bearer header, never a token in
// an <img> URL. The authenticated route redirects to a 60-second Storage URL.
// Public images retain native lazy loading; no reader login/configuration is needed.
export function GalleryImage({ src, onError, onUnavailable, ...props }: ImgHTMLAttributes<HTMLImageElement> & { onUnavailable?: () => void }) {
  const { session, isAdmin } = useAuth()
  const authorizedUserId = isAdmin ? session?.user.id : undefined
  const unavailable = useRef(onUnavailable)
  useEffect(() => { unavailable.current = onUnavailable }, [onUnavailable])
  const [resolved, setResolved] = useState<{ source: string; url: string; userId: string }>()
  const privateImage = Boolean(src?.startsWith('/api/admin/gallery/images/'))
  useEffect(() => {
    if (!privateImage || !src) return
    setResolved(undefined)
    if (!authorizedUserId) { unavailable.current?.(); return }
    const controller = new AbortController()
    let url: string | undefined
    void (async () => {
      try {
        const session = await requireSupabase().auth.getSession()
        const token = session.data.session?.access_token
        if (!token || session.data.session?.user.id !== authorizedUserId) throw new Error('Authentication required')
        const response = await fetch(src, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('Image unavailable')
        const blob = await response.blob()
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setResolved({ source: src, url, userId: authorizedUserId })
      } catch {
        // Notify opt-in UI; existing private consumers still fail closed.
        if (!controller.signal.aborted) unavailable.current?.()
      }
    })()
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [privateImage, src, authorizedUserId])
  return <img {...props} src={privateImage ? (resolved && resolved.source === src && resolved.userId === authorizedUserId ? resolved.url : undefined) : src} onError={onError} />
}
