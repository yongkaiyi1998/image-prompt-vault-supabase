/// <reference types="node" />

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

type TaxonomyTable = 'categories' | 'tags'
type TaxonomyItem = { id: string; name: string; slug: string }

const PAGE_SIZE = 500
const cacheHeaders = {
  'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
  'X-Content-Type-Options': 'nosniff',
}

async function readTaxonomy(client: SupabaseClient, table: TaxonomyTable): Promise<TaxonomyItem[]> {
  const items: TaxonomyItem[] = []

  // Paginate: Supabase projects can limit the number of rows returned per request.
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await client
      .from(table)
      .select('id, name, slug')
      .order('name')
      .order('id')
      .range(offset, offset + PAGE_SIZE - 1)

    if (error) throw error
    const page = (data ?? []) as TaxonomyItem[]
    items.push(...page)
    if (page.length < PAGE_SIZE) return items
  }
}

// Public read-only Vercel Function. Uses the same publishable/anon key as the site,
// so Supabase RLS still applies; never use a service-role key here.
export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return Response.json({ error: 'Method not allowed' }, {
        status: 405,
        headers: { Allow: 'GET', 'Cache-Control': 'no-store' },
      })
    }

    const url = process.env.VITE_SUPABASE_URL?.trim()
    const anonKey = process.env.VITE_SUPABASE_ANON_KEY?.trim()
    if (!url || !anonKey) {
      return Response.json({ error: 'Service unavailable' }, {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      })
    }

    try {
      const client = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const [categories, tags] = await Promise.all([
        readTaxonomy(client, 'categories'),
        readTaxonomy(client, 'tags'),
      ])
      return Response.json({ version: 1, categories, tags }, { headers: cacheHeaders })
    } catch (error) {
      console.error('Unable to load public taxonomy', error)
      return Response.json({ error: 'Unable to load taxonomy' }, {
        status: 502,
        headers: { 'Cache-Control': 'no-store' },
      })
    }
  },
}
