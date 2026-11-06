import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const require = createRequire(import.meta.url)
function load(path, dependencies = {}, env = { DEV: false, VITE_MODULE_MOCK_MODE: 'true' }) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('import.meta.env', JSON.stringify(env))
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', output)(name => dependencies[name] ?? require(name), module, module.exports)
  return module.exports
}
const model = load('../src/lib/moduleModel.ts')
const state = load('../src/lib/builderState.ts', { './moduleModel': model })
const api = load('../src/lib/publicModuleApi.ts')
const mocks = load('../src/mocks/modules.ts', { '../lib/moduleModel': model, '../lib/publicModuleApi': api })
const { mockModules, mockModuleRequest } = mocks
const originalFetch = globalThis.fetch
after(() => { globalThis.fetch = originalFetch })

test('selection restoration accepts unique UUIDs only and tolerates corrupt/blocked storage input', () => {
  const id = mockModules[0].id
  assert.deepEqual(state.restoreSelection(JSON.stringify([id, id, null, {}, 'bad'])), [{ id }])
  for (const input of [null, '{', '{}', '"string"']) assert.deepEqual(state.restoreSelection(input), [])
})
test('session serialization stores only IDs and order, never original content or edits', () => {
  const entries = mockModules.slice(0, 2).map(module => ({ id: module.id, module, edited: 'secret edit' }))
  assert.deepEqual(JSON.parse(state.selectionJSON(entries)), entries.map(entry => entry.id))
  assert.equal(state.selectionJSON(entries).includes('secret'), false)
  assert.deepEqual(state.restoreSelection(state.selectionJSON(entries)), entries.map(({ id }) => ({ id })))
})
test('same-type selection, individual reorder and removal preserve faithful assembled output', () => {
  const entries = mockModules.slice(0, 2).map(module => ({ id: module.id, module }))
  assert.deepEqual(state.repeatedTypes(entries), ['Character'])
  const moved = state.moveEntry(entries, entries[1].id, -1)
  assert.equal(moved[0].id, entries[1].id)
  assert.equal(state.assemblePrompt(moved), entries[1].module.content + '\n\n---\n\n' + entries[0].module.content)
  assert.equal(entries[0].id, mockModules[0].id)
  assert.equal(state.assemblePrompt(moved.filter(entry => entry.id !== entries[0].id)), entries[1].module.content)
  assert.equal(state.moveEntry(entries, 'missing', 1), entries)
  assert.equal(state.moveEntry(entries, entries[0].id, -1), entries)
})
test('temporary edits preserve Chinese, whitespace, blank lines and empty text without changing originals', () => {
  const module = mockModules[0], original = module.content
  for (const edited of ['  中文\n\n原文\t  ', '']) {
    assert.equal(state.assemblePrompt([{ id: module.id, module, edited }]), edited)
    assert.equal(module.content, original)
  }
})
test('unavailable records never enter assembled output', () => {
  const module = mockModules[0]
  assert.equal(state.assemblePrompt([{ id: module.id, module, missing: true }, { id: 'other', error: 'deleted' }]), '')
})

test('source revalidation adopts latest unedited content without changing selection identity or assembly separators', () => {
  const modules = mockModules.slice(0, 2), entries = modules.map(module => ({ id: module.id, module }))
  const fresh = { ...modules[0], content: '  新原文\n\n精確換行  ' }
  const next = entries.map(entry => entry.id === fresh.id ? state.revalidateEntry(entry, fresh) : entry)
  assert.deepEqual(next.map(entry => entry.id), entries.map(entry => entry.id))
  assert.equal(state.assemblePrompt(next), fresh.content + '\n\n---\n\n' + modules[1].content)
  assert.equal(next[0].edited, undefined)
  assert.equal(next[0].sourceChanged, false)
  assert.notEqual(entries[0].module.content, fresh.content)
})

test('source changes preserve exact temporary drafts, including empty text, and retain a notice across refreshes', () => {
  const module = mockModules[0], fresh = { ...module, content: '較新的來源' }
  for (const edited of ['  中文\n\n暫時草稿\t ', '']) {
    const entry = { id: module.id, module, edited }
    const next = state.revalidateEntry(entry, fresh)
    assert.equal(next.edited, edited)
    assert.equal(state.assemblePrompt([next]), edited)
    assert.equal(next.sourceChanged, true)
    assert.equal(state.revalidateEntry(next, { ...fresh }).sourceChanged, true)
    assert.equal(entry.module.content, module.content)
  }
})

test('equivalent original edits adopt new source, while source matching a draft needs no discard notice', () => {
  const module = mockModules[0], fresh = { ...module, content: '新原文' }
  const equivalent = state.revalidateEntry({ id: module.id, module, edited: module.content }, fresh)
  assert.equal(equivalent.edited, undefined)
  assert.equal(state.assemblePrompt([equivalent]), fresh.content)
  const matched = state.revalidateEntry({ id: module.id, module, edited: fresh.content, sourceChanged: true }, fresh)
  assert.equal(matched.edited, fresh.content)
  assert.equal(matched.sourceChanged, false)
})

test('successful revalidation clears unavailable/error state without losing a retained draft', () => {
  const module = mockModules[0]
  const recovered = state.revalidateEntry({ id: module.id, edited: '', missing: true, error: 'unavailable' }, module)
  assert.equal(recovered.missing, false)
  assert.equal(recovered.error, undefined)
  assert.equal(recovered.edited, '')
  assert.equal(JSON.stringify(JSON.parse(state.selectionJSON([recovered]))), JSON.stringify([module.id]))
})
test('public query uses exact contract, repeated AND tags, and excludes admin/Gallery parameters', () => {
  const params = api.moduleQuery(new URLSearchParams('q=山&type=Character&tag=a&tag=b&sort=name&page=2&visibility=private&category=x'))
  assert.deepEqual(Object.fromEntries(params), { q: '山', type: 'Character', tag: 'b', sort: 'name', page: '2', page_size: '12' })
  assert.deepEqual(params.getAll('tag'), ['a', 'b'])
})
test('mock list pagination, search, type/tag AND filtering and sorts match the public contract', () => {
  const get = query => mockModuleRequest('?' + new URLSearchParams(query))
  assert.equal(get({}).pagination.total, 27)
  assert.equal(get({}).data.length, 12)
  assert.equal(get({ page: '3' }).data.length, 3)
  assert.equal(get({}).data.some(row => 'content' in row), false)
  assert.equal(get({ q: 'NO SUCH MODULE' }).pagination.total, 0)
  assert.ok(get({ q: '原始中文', type: 'Character' }).data.every(row => row.module_type === 'Character'))
  const tags = mockModuleRequest('/taxonomy').data.tags
  const both = mockModuleRequest(`?tag=${tags[0].id}&tag=${tags[2].id}`)
  assert.ok(both.data.length > 0)
  assert.ok(both.data.every(row => [tags[0].id, tags[2].id].every(id => row.module_tag_links.some(link => link.tag.id === id))))
  assert.equal(mockModuleRequest(`?tag=${tags[0].id}&tag=${tags[1].id}`).pagination.total, 0)
  assert.ok(get({ sort: 'oldest' }).data[0].created_at < get({ sort: 'newest' }).data[0].created_at)
  const names = get({ sort: 'name' }).data.map(row => row.name)
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)))
})
test('fixtures cover eight types, repeated types, five images, no images, long content and independent tags', () => {
  assert.deepEqual(new Set(mockModules.map(row => row.module_type)), new Set(model.MODULE_TYPES))
  assert.equal(mockModules[0].module_images.length, 5)
  assert.ok(mockModules.some(row => row.module_images.length === 0))
  assert.ok(mockModules[0].content.length > 500)
  assert.equal(mockModuleRequest('/' + mockModules[0].id).data.content, mockModules[0].content)
  assert.equal('content' in mockModuleRequest('/' + mockModules[0].id + '?images_only=true').data, false)
  assert.throws(() => mockModuleRequest('/missing'), error => error.status === 404)
})
test('public fetch never supplies admin credentials and propagates API, JSON and network failures', async () => {
  let requested
  globalThis.fetch = async (...args) => { requested = args; return Response.json({ data: [] }) }
  await api.fetchPublicModule('?page=1')
  assert.equal(requested[0], '/api/modules?page=1')
  assert.equal(requested[1].credentials, 'omit')
  assert.equal(requested[1].cache, 'no-store')
  assert.equal(requested[1].headers, undefined)
  globalThis.fetch = async () => Response.json({ error: { message: 'gone' } }, { status: 404 })
  await assert.rejects(api.fetchPublicModule('/id'), error => error.status === 404)
  globalThis.fetch = async () => new Response('<html>')
  await assert.rejects(api.fetchPublicModule(''), /JSON/)
  globalThis.fetch = async () => { throw new Error('offline') }
  await assert.rejects(api.fetchPublicModule(''), /offline/)
})
test('production and default development modes always call real API and never fall back after failure', async () => {
  for (const env of [{ DEV: false, VITE_MODULE_MOCK_MODE: 'true' }, { DEV: true }, { DEV: true, VITE_MODULE_MOCK_MODE: 'false' }]) {
    let requests = 0
    const client = load('../src/lib/publicModules.ts', { './publicModuleApi': { fetchPublicModule: async () => { requests++; throw new Error('real API offline') } } }, env)
    assert.equal(client.moduleMockMode, false)
    await assert.rejects(client.publicModules.list(new URLSearchParams()), /real API offline/)
    assert.equal(requests, 1)
  }
})
test('production output excludes mock fixture implementation even with mock flag enabled during build', { skip: !existsSync(new URL('../dist/assets/', import.meta.url)) && 'Run npm run build first' }, () => {
  const assets = readdirSync(new URL('../dist/assets/', import.meta.url)).filter(name => name.endsWith('.js'))
  const code = assets.map(name => readFileSync(new URL('../dist/assets/' + name, import.meta.url), 'utf8')).join('\n')
  assert.equal(code.includes('MODULE STUDY'), false)
  assert.equal(code.includes('mockModuleRequest'), false)
})
