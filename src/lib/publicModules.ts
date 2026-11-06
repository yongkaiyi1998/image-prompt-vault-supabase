import { fetchPublicModule, type ModulePage, type ModuleDetail, type ModuleTaxonomy, type ModuleImages } from './publicModuleApi'

// Vite replaces DEV with false in production; no error-driven mock fallback.
export const moduleMockMode = import.meta.env.DEV && import.meta.env.VITE_MODULE_MOCK_MODE === 'true'
async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (moduleMockMode) {
    const { mockModuleRequest } = await import('../mocks/modules')
    return mockModuleRequest(path) as T
  }
  return fetchPublicModule<T>(path, signal)
}
export const publicModules = {
  list: (params: URLSearchParams, signal?: AbortSignal) => request<ModulePage>(`?${params}`, signal),
  taxonomy: (signal?: AbortSignal) => request<{ data: ModuleTaxonomy }>('/taxonomy', signal),
  detail: (id: string, signal?: AbortSignal) => request<ModuleDetail>(`/${encodeURIComponent(id)}`, signal),
  images: (id: string, signal?: AbortSignal) => request<ModuleImages>(`/${encodeURIComponent(id)}?images_only=true`, signal),
}
