import { LoaderCircle } from 'lucide-react'

export function Loading({ label = '正在載入' }: { label?: string }) {
  return <div role="status" aria-live="polite" className="status-loading grid min-h-64 place-items-center"><div className="flex items-center gap-3 text-sm text-stone-600"><LoaderCircle aria-hidden="true" className="animate-spin" size={18} />{label}</div></div>
}

export function PromptGridSkeleton() {
  return <div role="status" aria-label="正在載入靈感" className="grid grid-cols-1 items-start gap-7 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
    {Array.from({ length: 12 }, (_, index) => <div key={index} aria-hidden="true" className="gallery-skeleton-card min-w-0 overflow-hidden">
      <div className="gallery-skeleton-image animate-pulse" style={{ aspectRatio: [3 / 4, 3 / 2, 1][index % 3] }} />
      <div className="space-y-3 p-5"><div className="h-6 w-4/5 animate-pulse rounded bg-stone-200" /><div className="h-4 w-2/3 animate-pulse rounded bg-stone-100" /></div>
    </div>)}
  </div>
}

export function ErrorMessage({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div role="alert" className="status-error mx-auto max-w-xl p-5 text-center text-sm">
    <p className="break-words">{message}</p>
    {onRetry && <button type="button" className="btn-secondary mt-4" onClick={onRetry}>重新載入</button>}
  </div>
}
