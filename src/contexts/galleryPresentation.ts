import { createContext, useContext } from 'react'
import type { GalleryReturn } from '../lib/galleryNavigation'

export interface GallerySequence {
  ids: string[]
  search: string
  pages: number
  total: number
  hasMore: boolean
  loading: boolean
  error: string
  loadMore: () => void
}
interface Presentation {
  open: (id: string, saved: GalleryReturn) => void
  browse: (id: string) => void
  publishFeed: (feed: GallerySequence) => void
  sequence?: GallerySequence
  active: boolean
  returned: number
  returnState?: GalleryReturn
}
export const GalleryPresentationContext = createContext<Presentation>({ open: () => undefined, browse: () => undefined, publishFeed: () => undefined, active: false, returned: 0 })
export const useGalleryPresentation = () => useContext(GalleryPresentationContext)
