export const MODULE_TYPES = ['Character', 'Outfit', 'Pose', 'Scene', 'Style', 'Composition', 'Lighting', 'Other'] as const
const MODULE_TYPE_LABELS: Record<typeof MODULE_TYPES[number], string> = {
 Character: '角色', Outfit: '服裝', Pose: '姿勢', Scene: '場景',
 Style: '風格', Composition: '構圖', Lighting: '光線', Other: '其他',
}
export function moduleTypeLabel(type: string) {
 return MODULE_TYPES.includes(type as typeof MODULE_TYPES[number]) ? MODULE_TYPE_LABELS[type as typeof MODULE_TYPES[number]] : type
}
export interface ModuleImage {
 id: string; storage_bucket: 'module-images' | 'module-images-private'; storage_path: string
 thumbnail_path: string | null; alt_text: string; position?: number; url?: string; thumbnail_url?: string
}
export interface ModuleRecord {
 id: string; name: string; description: string; module_type: string; content?: string
 is_published: boolean; created_at: string; updated_at: string
 module_images: ModuleImage[]
 module_tag_links: { tag: { id: string; name: string; slug: string; created_at: string } }[]
}
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function validateModule(input: unknown) {
 if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected a module object')
 const v = input as Record<string, unknown>
 for (const [key, max] of [['name',120],['description',500],['content',100000]] as const) {
  if (typeof v[key] !== 'string' || (v[key] as string).length > max || (key !== 'description' && !(v[key] as string).trim())) throw new Error(`Invalid ${key}`)
 }
 if (!MODULE_TYPES.includes(v.module_type as typeof MODULE_TYPES[number]) || typeof v.is_published !== 'boolean') throw new Error('Invalid type or visibility')
 if (!Array.isArray(v.tag_ids) || v.tag_ids.length > 30 || !v.tag_ids.every(x => typeof x === 'string' && UUID.test(x))) throw new Error('Invalid tag IDs')
 if (!Array.isArray(v.new_tags) || v.new_tags.length > 30 || !v.new_tags.every(x => typeof x === 'string' && x.trim().length > 0 && x.length <= 40)) throw new Error('Invalid new tags')
 if (!Array.isArray(v.images) || v.images.length > 5) throw new Error('At most five images are allowed')
 return v
}
