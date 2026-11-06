import { ChevronLeft, ChevronRight } from 'lucide-react'

interface Props {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
}

export function PromptPagination({ page, pageSize, total, onPageChange }: Props) {
  const pages = Math.ceil(total / pageSize)
  if (pages <= 1) return null
  return <nav aria-label="提示詞分頁" className="mt-10 flex flex-wrap items-center justify-center gap-4">
    <button className="btn-secondary min-h-11" disabled={page <= 1} onClick={() => onPageChange(page - 1)}><ChevronLeft size={16} />上一頁</button>
    <span className="text-sm text-stone-600">第 {page} / {pages} 頁</span>
    <button className="btn-secondary min-h-11" disabled={page >= pages} onClick={() => onPageChange(page + 1)}>下一頁<ChevronRight size={16} /></button>
  </nav>
}
