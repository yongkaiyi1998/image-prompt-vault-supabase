import { requireSupabase } from './supabase'
import type { Category, Prompt, PromptImage, Tag } from '../types'

interface RawPrompt {
  id: string
  title: string
  content: string
  description: string | null
  category_id: string | null
  is_published: boolean
  created_at: string
  updated_at: string
  revision: number
  category: Category | Category[] | null
  prompt_images: PromptImage[] | null
  prompt_tags: Array<{ tag: Tag | Tag[] | null }> | null
}

const promptSelect = `
  id, title, content, description, category_id, is_published, created_at, updated_at, revision,
  category:categories(id, name, slug, created_at),
  prompt_images(id, prompt_id, storage_path, storage_bucket, alt_text, position, created_at),
  prompt_tags(tag:tags(id, name, slug, created_at))
`

function first<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value
}

async function normalizePrompt(raw: RawPrompt): Promise<Prompt> {
  const images = [...(raw.prompt_images ?? [])].sort((a, b) => a.position - b.position).map(image => ({
    ...image, public_url: raw.is_published ? '/api/gallery/images/' + image.id : '/api/admin/gallery/images/' + image.id,
  }))
  const tags = (raw.prompt_tags ?? []).map((item) => first(item.tag)).filter((tag): tag is Tag => Boolean(tag))
  return { ...raw, category: first(raw.category), images, tags }
}

export interface PromptSearchOptions {
  includePrivate?: boolean
  search?: string
  categoryId?: string
  tagIds?: string[]
  visibility?: 'all' | 'published' | 'private'
  sort?: 'newest' | 'oldest' | 'title'
  page?: number
  pageSize?: number
}

export interface PromptPage {
  prompts: Prompt[]
  total: number
}

// Quote text inside PostgREST's OR expression so punctuation cannot change its filters.
function searchPattern(value: string): string {
  const escaped = value.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[%_*]/g, '\\$&')
  return `"*${escaped}*"`
}

export async function getPromptsPage({
  includePrivate = false,
  search = '',
  categoryId = '',
  tagIds = [],
  visibility = 'all',
  sort = 'newest',
  page = 1,
  pageSize = 12,
}: PromptSearchOptions = {}): Promise<PromptPage> {
  const uniqueTags = [...new Set(tagIds)]
  // One inner-join alias per tag implements AND without downloading all prompts.
  const tagFilters = uniqueTags.map((_, index) => `tag_match_${index}:prompt_tags!inner(tag_id)`).join(',')
  const tagSearch = includePrivate && search.trim() ? ',tag_text:prompt_tags(tags!inner(name))' : ''
  let request = requireSupabase().from('prompts')
    .select(`${promptSelect}${tagFilters ? `,${tagFilters}` : ''}${tagSearch}`, { count: 'exact' })

  if (!includePrivate || visibility === 'published') request = request.eq('is_published', true)
  else if (visibility === 'private') request = request.eq('is_published', false)
  if (categoryId) request = request.eq('category_id', categoryId)
  for (let index = 0; index < uniqueTags.length; index += 1) {
    request = request.eq(`tag_match_${index}.tag_id`, uniqueTags[index])
  }
  if (search.trim()) {
    const pattern = searchPattern(search)
    if (includePrivate) request = request.filter('tag_text.tags.name', 'ilike', pattern)
    request = request.or(`title.ilike.${pattern},description.ilike.${pattern},content.ilike.${pattern}${includePrivate ? ',tag_text.not.is.null' : ''}`)
  }
  if (sort === 'title') request = request.order('title', { ascending: true }).order('id')
  else request = request.order('created_at', { ascending: sort === 'oldest' }).order('id')

  const safePage = Math.max(1, Math.floor(page))
  const safeSize = Math.max(1, Math.min(50, Math.floor(pageSize)))
  const from = (safePage - 1) * safeSize
  const { data, error, count } = await request.range(from, from + safeSize - 1)
  if (error) throw error
  return {
    prompts: await Promise.all(((data ?? []) as unknown as RawPrompt[]).map(normalizePrompt)),
    total: count ?? 0,
  }
}

export async function getPrompt(id: string): Promise<Prompt> {
  const { data, error } = await requireSupabase().from('prompts').select(promptSelect).eq('id', id).single()
  if (error) throw error
  return await normalizePrompt(data as unknown as RawPrompt)
}

export async function getTaxonomy(): Promise<{ categories: Category[]; tags: Tag[] }> {
  const client = requireSupabase()
  const [categoriesResult, tagsResult] = await Promise.all([
    client.from('categories').select('*').order('name'),
    client.from('tags').select('*').order('name'),
  ])
  if (categoriesResult.error) throw categoriesResult.error
  if (tagsResult.error) throw tagsResult.error
  return { categories: categoriesResult.data ?? [], tags: tagsResult.data ?? [] }
}
