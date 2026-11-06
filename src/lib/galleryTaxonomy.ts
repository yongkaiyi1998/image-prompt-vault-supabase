import type { SupabaseClient } from '@supabase/supabase-js'
import { slugifyTag } from './tagSelection'

export async function mutateGalleryTaxonomy(client: SupabaseClient, table: 'categories' | 'tags', action: 'add' | 'delete', name: string, id: string = crypto.randomUUID()) {
  try {
    const response = await client.rpc('mutate_gallery_taxonomy', { p_action: action, p_table: table, p_id: id, p_name: name.trim(), p_slug: slugifyTag(name) })
    if (!response || response.error) throw response?.error ?? new Error('Missing acknowledgement')
  } catch {
    throw new Error('分類或標籤操作未確認；請重新載入核對後再操作。未自動重試。')
  }
}
