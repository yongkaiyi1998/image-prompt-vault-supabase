export interface Category {
  id: string
  name: string
  slug: string
  created_at: string
}

export interface Tag {
  id: string
  name: string
  slug: string
  created_at: string
}

export interface PromptImage {
  id: string
  prompt_id: string
  storage_path: string
  storage_bucket: 'prompt-images' | 'prompt-images-private'
  alt_text: string | null
  position: number
  created_at: string
  public_url?: string
}

export interface Prompt {
  revision: number
  id: string
  title: string
  content: string
  description: string | null
  category_id: string | null
  is_published: boolean
  created_at: string
  updated_at: string
  category: Category | null
  images: PromptImage[]
  tags: Tag[]
}

export interface PromptInput {
  title: string
  content: string
  description: string
  category_id: string | null
  is_published: boolean
  tag_ids: string[]
}
