/// <reference types="node" />
import { createClient } from '@supabase/supabase-js'
import { galleryThumbnailPath } from '../src/lib/galleryThumbnailModel.js'

type Config = { url?: string; key?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const headers = { 'Cache-Control': 'private, no-store', 'CDN-Cache-Control': 'no-store', 'Vercel-CDN-Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
class ImageError extends Error { constructor(public status: number) { super('Gallery image unavailable') } }

// Same GET routes; sign a DB-authorized stored reference with the caller's RLS.
// No reader account, server login, elevated key, byte proxy or public-URL fallback.
export function createGalleryImageHandler(config: () => Config, makeClient: typeof createClient = createClient) {
  return async (request: Request): Promise<Response> => {
    try {
      const route = new URL(request.url).pathname.match(/^\/api\/(admin\/)?gallery\/images\/([^/]+)$/)
      if (!route || !UUID.test(route[2])) throw new ImageError(404)
      if (request.method !== 'GET') return Response.json({ error: 'Method not allowed' }, { status: 405, headers: { ...headers, Allow: 'GET' } })
      const { url, key } = config()
      if (!url || !key) throw new ImageError(503)
      const admin = Boolean(route[1]), authorization = admin ? request.headers.get('authorization') : null
      if (admin && !authorization?.match(/^Bearer \S+$/i)) throw new ImageError(401)
      const client = makeClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, ...(authorization ? { global: { headers: { Authorization: authorization } } } : {}) })
      if (admin) {
        const user = await client.auth.getUser(authorization!.slice(7))
        if (user.error || !user.data.user) throw new ImageError(401)
        const permission = await client.rpc('is_admin')
        if (permission.error || permission.data !== true) throw new ImageError(403)
      }
      const image = await client.from('prompt_images').select('storage_bucket,storage_path').eq('id', route[2]).maybeSingle()
      if (image.error) throw new ImageError(502)
      if (!image.data) throw new ImageError(404)
      if (!['prompt-images', 'prompt-images-private'].includes(image.data.storage_bucket)) throw new ImageError(502)
      const storage = client.storage.from(image.data.storage_bucket)
      let signed: Awaited<ReturnType<typeof storage.createSignedUrl>> | undefined
      if (new URL(request.url).searchParams.get('variant') === 'thumbnail') {
        // Parent authorization above is mandatory. A missing/denied thumbnail
        // can only fall back to this same caller's authorized original reference.
        try { signed = await storage.createSignedUrl(galleryThumbnailPath(route[2]), 60) } catch { /* use authorized original */ }
        if (signed?.error || !signed?.data?.signedUrl) signed = undefined
      }
      signed ??= await storage.createSignedUrl(image.data.storage_path, 60)
      if (signed.error || !signed.data?.signedUrl) throw new ImageError(502)
      // A redirect preserves native public <img> and authenticated fetch->blob
      // contracts. Never include the administrator bearer in the redirect URL.
      const location = new URL(signed.data.signedUrl), base = new URL(url)
      if (location.protocol !== 'https:' || location.origin !== base.origin || !location.pathname.startsWith('/storage/v1/object/sign/')) throw new ImageError(502)
      return new Response(null, { status: 307, headers: { ...headers, Location: location.href } })
    } catch (error) {
      return Response.json({ error: 'Gallery image unavailable' }, { status: error instanceof ImageError ? error.status : 502, headers })
    }
  }
}
export const handleGalleryImage = createGalleryImageHandler(() => ({ url: process.env.VITE_SUPABASE_URL, key: process.env.VITE_SUPABASE_ANON_KEY }))
