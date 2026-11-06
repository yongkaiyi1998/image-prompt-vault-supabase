import { MODULE_TYPES, UUID, type ModuleRecord } from '../lib/moduleModel'
import { PublicModuleError } from '../lib/publicModuleApi'

const date = '2026-10-22T00:00:00.000Z'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tags = ['東方幻想', '電影感', '自然光'].map((name, i) => ({ id: uuid(100 + i), name, slug: `module-tag-${i}`, created_at: date }))
const names = ['山林旅人', '夜行劍客', '風中的長袍', '回望的瞬間', '霧中山城', '水墨與顆粒', '留白構圖', '午後柔光', '細節與質感']
const types = ['Character', 'Character', ...MODULE_TYPES.slice(1)]
function art(index: number, image: number) {
  const colors = ['#2f6f64', '#745b4d', '#d94b35', '#756a86']
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750" viewBox="0 0 600 750"><rect width="600" height="750" fill="#eee8da"/><circle cx="420" cy="200" r="100" fill="${colors[(index + image) % 4]}" opacity=".65"/><path d="M0 620 170 280 350 580 480 390 600 620V750H0Z" fill="${colors[index % 4]}" opacity=".8"/><path d="M0 690 260 470 600 680V750H0Z" fill="#1f1d19" opacity=".4"/><text x="35" y="70" font-family="serif" font-size="24" fill="#1f1d19">MODULE STUDY · ${index + 1}.${image + 1}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
// 27 published fixtures provide pagination and repeated types; no Gallery taxonomy.
export const mockModules: ModuleRecord[] = Array.from({ length: 27 }, (_, i) => ({
  id: uuid(i + 1), name: `${names[i % names.length]}${i >= 9 ? ` · ${Math.floor(i / 9) + 1}` : ''}`,
  description: '可自由組合的原創中文提示詞元件，保留細節、節奏與想像空間。',
  module_type: types[i % types.length], is_published: true,
  content: `  ${names[i % names.length]}\n\n保留原始中文與空白。\n光影柔和，細節清晰。  ${i === 0 ? '\n\n' + '山嵐緩緩流動，衣料隨風展開。\n'.repeat(45) : ''}`,
  created_at: new Date(Date.parse(date) - i * 86400000).toISOString(), updated_at: date,
  module_tag_links: tags.filter((_, t) => (i + t) % 2 === 0).map(tag => ({ tag })),
  module_images: i === 8 ? [] : Array.from({ length: i === 0 ? 5 : 1 }, (_, j) => ({
    id: uuid(1000 + i * 5 + j), storage_bucket: 'module-images' as const,
    storage_path: `${uuid(i + 1)}/${uuid(1000 + i * 5 + j)}/original`, thumbnail_path: null,
    alt_text: `${names[i % names.length]}，參考構圖 ${j + 1}`, position: j, url: art(i, j), thumbnail_url: art(i, j),
  })),
}))
export function mockModuleRequest(path: string) {
  const url = new URL(`/api/modules${path}`, 'http://mock.local')
  const expiry = { image_urls_expire_at: new Date(Date.now() + 60000).toISOString() }
  if (url.pathname === '/api/modules/taxonomy') return { data: { types: MODULE_TYPES, tags } }
  if (url.pathname !== '/api/modules') {
    const record = mockModules.find(row => row.id === url.pathname.split('/').pop())
    if (!record) throw new PublicModuleError('Module not found', 404)
    return { data: url.searchParams.get('images_only') === 'true' ? { id: record.id, module_images: record.module_images } : record, ...expiry }
  }
  const p = url.searchParams, query = (p.get('q') ?? '').trim().toLocaleLowerCase()
  const integer = (key: string, fallback: number, max: number) => {
    const raw = p.get(key)
    if (raw === null) return fallback
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > max) throw new PublicModuleError('Invalid pagination', 400)
    return Number(raw)
  }
  const page = integer('page', 1, 100000), size = integer('page_size', 12, 50)
  if ((p.get('q') ?? '').length > 200 || (p.get('type') && !MODULE_TYPES.some(type => type === p.get('type'))) ||
      (p.get('sort') && !['newest', 'oldest', 'name'].includes(p.get('sort')!)) ||
      p.getAll('tag').length > 30 || p.getAll('tag').some(id => !UUID.test(id))) throw new PublicModuleError('Invalid module filters', 400)
  const filtered = mockModules.filter(row => (!p.get('type') || row.module_type === p.get('type')) &&
    (!query || `${row.name} ${row.description} ${row.content}`.toLocaleLowerCase().includes(query)) &&
    p.getAll('tag').every(id => row.module_tag_links.some(link => link.tag.id === id)))
  const sort = p.get('sort') ?? 'newest'
  filtered.sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'oldest' ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at)) || a.id.localeCompare(b.id))
  return { data: filtered.slice((page - 1) * size, page * size).map(record => Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'content'))), pagination: { page, page_size: size, total: filtered.length }, ...expiry }
}
