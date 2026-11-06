import { useRef, useState, useEffect, useCallback } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate, type Location } from 'react-router-dom'
import { GalleryPresentationContext, type GallerySequence } from '../contexts/galleryPresentation'
import { playDetailSound } from '../lib/detailSound'
import { captureGalleryImage, type GallerySnapshot } from '../lib/galleryMotion'
import { readGalleryReturn, type GalleryReturn } from '../lib/galleryNavigation'
import { HomePage } from '../pages/HomePage'
import { PromptDetailPage } from '../pages/PromptDetailPage'
import { ModulesPage } from '../pages/ModulesPage'
import { ModuleBuilderPage } from '../pages/ModuleBuilderPage'
import { AdminGuard } from '../pages/admin/AdminGuard'
import { AdminPage } from '../pages/admin/AdminPage'
import { LoginPage } from '../pages/admin/LoginPage'
import { PromptEditorPage } from '../pages/admin/PromptEditorPage'
import { TaxonomyPage } from '../pages/admin/TaxonomyPage'
import { ModuleListPage } from '../pages/admin/ModuleListPage'
import { ModuleEditorPage } from '../pages/admin/ModuleEditorPage'
import { Layout } from './Layout'
import { GalleryDetailDialog } from './GalleryDetailDialog'

// A refresh loses Gallery background context, but mobile still uses the shared dialog.
// It is navigation metadata, never authorization or a persisted content cache.
const presentationSession = crypto.randomUUID()
export function GalleryRoutes() {
  const location = useLocation(), navigate = useNavigate()
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 767px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width: 767px)')
    const update = () => setMobile(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const state = location.state
  const modalLocation = /^\/prompts\/[^/]+$/.test(location.pathname) && state?.gallerySession === presentationSession && state?.galleryBackground?.pathname === '/' && typeof state.galleryBackground.search === 'string' && readGalleryReturn(state) ? location : null
  const detailOpen = Boolean(modalLocation)
  const wasOpen = useRef(false), openingFromCard = useRef(false)
  useEffect(() => {
    if (detailOpen && !wasOpen.current && !openingFromCard.current) playDetailSound('open')
    wasOpen.current = detailOpen; openingFromCard.current = false
  }, [detailOpen])
  const [retained, setRetained] = useState<Location | null>(modalLocation)
  const [returned, setReturned] = useState(0)
  const [returnState, setReturnState] = useState<GalleryReturn>()
  const snapshot = useRef<GallerySnapshot>()
  const [sequence, setSequence] = useState<GallerySequence>()
  const publishFeed = useCallback((feed: GallerySequence) => setSequence(feed), [])
  useEffect(() => { if (modalLocation) setRetained(modalLocation) }, [modalLocation])
  const shown = modalLocation ?? retained
  const complete = () => {
    if (modalLocation) return
    setReturnState(shown ? readGalleryReturn(shown.state) : undefined)
    snapshot.current = undefined
    setRetained(null)
    setReturned(value => value + 1)
  }
  return <GalleryPresentationContext.Provider value={{
    active: Boolean(shown), returned, returnState, sequence, publishFeed,
    browse: id => {
      const saved = shown ? readGalleryReturn(shown.state) : undefined
      if (!modalLocation || !saved || !sequence?.ids.includes(id)) return
      snapshot.current = captureGalleryImage(id)
      const galleryReturn = { ...saved, pages: sequence.pages, anchorId: id, anchorOffset: Math.min(160, innerHeight * .18) }
      navigate('/prompts/' + id, { replace: true, state: { ...shown!.state, galleryReturn } })
    },
    open: (id, saved) => {
      openingFromCard.current = true
      playDetailSound('open')
      snapshot.current = captureGalleryImage(id)
      navigate('/prompts/' + id, { state: { galleryReturn: saved, galleryBackground: { pathname: '/', search: saved.search ? '?' + saved.search : '', state: { galleryReturn: saved } }, gallerySession: presentationSession } })
    },
  }}>
    {mobile && !shown && /^\/prompts\/[^/]+$/.test(location.pathname) ? <Routes>
      <Route path="prompts/:id" element={<GalleryDetailDialog open mobile contextual={false} onClose={() => navigate('/', { replace: true })} onExited={() => undefined} />} />
    </Routes> : <Routes location={shown ? shown.state.galleryBackground : location}>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="modules" element={<ModulesPage />} />
        <Route path="modules/builder" element={<ModuleBuilderPage />} />
        <Route path="prompts/:id" element={<PromptDetailPage />} />
        <Route path="admin/login" element={<LoginPage />} />
        <Route element={<AdminGuard />}>
          <Route path="admin" element={<AdminPage />} />
          <Route path="admin/modules" element={<ModuleListPage />} />
          <Route path="admin/modules/new" element={<ModuleEditorPage />} />
          <Route path="admin/modules/:id/edit" element={<ModuleEditorPage />} />
          <Route path="admin/prompts/new" element={<PromptEditorPage />} />
          <Route path="admin/prompts/:id/edit" element={<PromptEditorPage />} />
          <Route path="admin/taxonomy" element={<TaxonomyPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>}
    {shown && <Routes location={shown}><Route path="prompts/:id" element={<GalleryDetailDialog open={Boolean(modalLocation)} mobile={mobile} snapshot={snapshot.current} onClose={() => navigate(-1)} onExited={complete} />} /></Routes>}
  </GalleryPresentationContext.Provider>
}
