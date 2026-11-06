import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { StorageClient } from '@supabase/storage-js'
const require = createRequire(import.meta.url)
function load(path, deps = {}) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const m = { exports: {} }; new Function('require', 'module', 'exports', code)(name => deps[name] ?? require(name), m, m.exports); return m.exports
}
const model = load('../src/lib/galleryThumbnailModel.ts')
const api = load('../src/lib/moduleThumbnailMaintenance.ts', { './galleryThumbnailModel': model, './galleryThumbnails': { browserThumbnailCodec: null } })
const moduleId = '11111111-1111-4111-8111-111111111111'
function fixture(n = 1) {
  const images = Array.from({ length: n }, (_, i) => {
    const id = '22222222-2222-4222-8222-' + String(i + 1).padStart(12, '0')
    return { id, module_id: moduleId, storage_bucket: i % 2 ? 'module-images' : 'module-images-private', storage_path: moduleId + '/' + id + '/original', thumbnail_path: moduleId + '/' + id + '/thumbnail' }
  })
  const dimensions = new Map(), objects = new Map(), calls = [], backups = [], reads = [], writes = []
  const blob = (width, height, type = 'image/webp', text = 'RIFF1234WEBP') => { const b = new Blob([text + width + 'x' + height], { type }); dimensions.set(b, { width, height }); return b }
  for (const image of images) { objects.set(image.storage_path, blob(2400, 1200, 'image/jpeg', 'ORIGINAL')); objects.set(image.thumbnail_path, blob(320, 160)) }
  let allowed = true, loggedIn = true, mode = 'normal', encodeFails = false
  const codec = { dimensions: async b => { if (!dimensions.has(b)) throw Error('corrupt'); return dimensions.get(b) }, encode: async (b, size) => { assert.ok([...images].some(i => objects.get(i.storage_path) === b)); if (encodeFails) throw Error('private path or token must not leak'); calls.push('encode'); return blob(size.width, size.height) } }
  const client = {
    auth: { getUser: async () => ({ data: { user: loggedIn ? {} : null }, error: null }) },
    rpc: async name => { assert.equal(name, 'is_admin'); return { data: allowed, error: null } },
    from: table => { assert.equal(table, 'module_images'); let id; return { select() { return this }, order() { return this }, range: async (from, to) => ({ data: images.slice(from, to + 1), count: images.length, error: null }), eq(_, value) { id = value; return this }, single: async () => ({ data: images.find(i => i.id === id), error: null }) } },
    storage: { from: bucket => { assert.ok(['module-images', 'module-images-private'].includes(bucket)); return {
      download: async (path, options, parameters) => { reads.push({ path, options, parameters }); calls.push('read'); return { data: objects.get(path) ?? null, error: objects.has(path) ? null : { statusCode: '404' } } },
      update: async (path, body, options) => { calls.push('write'); writes.push(path); assert.ok(images.some(i => i.thumbnail_path === path)); assert.deepEqual(options, { contentType: 'image/webp', cacheControl: '0', upsert: false }); if (mode === 'deny') return { error: {} }; objects.set(path, body); if (mode === 'lost') throw Error('sensitive server response'); return { data: { path }, error: null } },
      upload: () => assert.fail('No inserts'), remove: () => assert.fail('No deletes'),
    } } },
  }
  const backup = async record => { calls.push('backup'); backups.push(record); return record.previous }
  return { client, codec, images, objects, calls, backups, reads, writes, backup, blob, deny: () => { allowed = false }, logout: () => { loggedIn = false }, mode: value => { mode = value }, encodeFailure: () => { encodeFails = true } }
}
const plan = f => api.planModuleThumbnails(f.client, {}, f.codec)
const apply = (f, p, ids = p.results.filter(r => r.status === 'replace').map(r => r.image.id), backup = f.backup) => api.applyModuleThumbnailPlan(f.client, p, ids, backup, f.codec)

test('dry run inventories only Module refs, plans first five, and never writes or backs up', async () => {
  const f = fixture(7), before = [...f.objects]; const p = await plan(f)
  assert.equal(p.totalDiscovered, 7); assert.equal(p.results.length, 5); assert.equal(p.pendingIds.length, 2)
  assert.ok(p.results.every(r => r.status === 'replace')); assert.deepEqual(p.results[0].targetSize, { width: 960, height: 480 })
  assert.deepEqual([...f.objects], before); assert.ok(!f.calls.includes('write')); assert.equal(f.backups.length, 0)
})
test('authenticated Admin required before inventory or Storage, for both plan and apply', async () => {
  for (const deny of ['deny', 'logout']) { const f = fixture(); const p = await plan(f); f.calls.length = 0; f[deny](); await assert.rejects(plan(f), /Admin/); await assert.rejects(apply(f, p), /Admin/); assert.equal(f.calls.length, 0) }
})
test('missing, corrupt and inaccessible originals are safely skipped; thumbnail bytes retained', async () => {
  for (const corrupt of [false, true]) { const f = fixture(), image = f.images[0], previous = f.objects.get(image.thumbnail_path); if (corrupt) f.objects.set(image.storage_path, new Blob(['bad'])); else f.objects.delete(image.storage_path); const p = await plan(f); assert.equal(p.results[0].status, 'skipped'); assert.match(p.results[0].reason, /Original/); assert.equal(f.objects.get(image.thumbnail_path), previous); assert.ok(!f.calls.includes('write')) }
})
test('foreign, orphan and null thumbnail references cannot be written; missing thumbnail is retained', async () => {
  for (const kind of ['foreign', 'orphan', 'null', 'missing']) { const f = fixture(); if (kind === 'foreign') f.images[0].storage_bucket = 'prompt-images-private'; if (kind === 'orphan') f.images[0].thumbnail_path = moduleId + '/foreign'; if (kind === 'null') f.images[0].thumbnail_path = null; if (kind === 'missing') f.objects.delete(f.images[0].thumbnail_path); const p = await plan(f); assert.equal(p.results[0].status, 'skipped'); await assert.rejects(apply(f, p, [f.images[0].id]), /candidates/); assert.ok(!f.calls.includes('write')) }
})
test('verified backup precedes thumbnail-only replacement; originals and associations unchanged; rerun skips', async () => {
  const f = fixture(2), originals = f.images.map(i => f.objects.get(i.storage_path)), rows = structuredClone(f.images), p = await plan(f)
  const result = await apply(f, p); assert.ok(result.every(r => r.status === 'replaced')); assert.deepEqual(f.images, rows)
  f.images.forEach((image, i) => assert.equal(f.objects.get(image.storage_path), originals[i]))
  assert.equal(f.backups.length, 2); assert.ok(f.calls.indexOf('backup') < f.calls.indexOf('write'))
  assert.ok((await plan(f)).results.every(r => r.status === 'skipped')); assert.ok((await apply(f, p)).every(r => r.status === 'skipped')); assert.equal(f.calls.filter(c => c === 'write').length, 2)
})
test('backup failure and readback mismatch prevent replacement', async () => {
  for (const backup of [async () => { throw Error('disk full') }, async () => new Blob(['bad'])]) { const f = fixture(), p = await plan(f); const result = await apply(f, p, undefined, backup); assert.equal(result[0].status, 'failed'); assert.ok(!f.calls.includes('write')) }
})
test('reference, original and thumbnail drift require a new dry run', async () => {
  for (const kind of ['reference', 'original', 'thumbnail']) { const f = fixture(), p = await plan(f); if (kind === 'reference') f.images[0].storage_bucket = 'module-images'; if (kind === 'original') f.objects.set(f.images[0].storage_path, f.blob(3000, 1200, 'image/jpeg')); if (kind === 'thumbnail') f.objects.set(f.images[0].thumbnail_path, f.blob(300, 150)); const r = await apply(f, p); assert.equal(r[0].status, 'failed'); assert.ok(!f.calls.includes('write')) }
})
test('uncertain write stops batch; explicit inspection skips confirmed success and safely retries remainder', async () => {
  const f = fixture(3), p = await plan(f); f.mode('lost'); const first = await apply(f, p)
  assert.deepEqual(first.map(r => r.status), ['unconfirmed', 'not-attempted', 'not-attempted']); assert.doesNotMatch(JSON.stringify(first), /sensitive/)
  f.mode('normal'); const next = await plan(f); assert.deepEqual(next.results.map(r => r.status), ['skipped', 'replace', 'replace']); assert.ok((await apply(f, next)).every(r => r.status === 'replaced'))
})
test('denied writes do not change bytes or trigger automatic retries', async () => {
  const f = fixture(2), p = await plan(f), before = [...f.objects]; f.mode('deny'); const r = await apply(f, p)
  assert.deepEqual(r.map(v => v.status), ['unconfirmed', 'not-attempted']); assert.equal(f.calls.filter(c => c === 'write').length, 1); assert.deepEqual([...f.objects], before)
})
test('bounded explicit selection, no upscaling, mixed ratios and already-valid thumbnails', async () => {
  const f = fixture(4)
  for (const [i, w, h] of [[0, 2400, 1200], [1, 1200, 2400], [2, 400, 400], [3, 120, 80]]) f.objects.set(f.images[i].storage_path, f.blob(w, h, 'image/jpeg'))
  f.objects.set(f.images[3].thumbnail_path, f.blob(120, 80))
  const p = await plan(f); assert.deepEqual(p.results.map(r => r.targetSize), [{ width: 960, height: 480 }, { width: 480, height: 960 }, { width: 400, height: 400 }, { width: 120, height: 80 }]); assert.equal(p.results[3].status, 'skipped')
  await assert.rejects(api.planModuleThumbnails(f.client, { limit: 26 }, f.codec), /limit/); await assert.rejects(apply(f, p, []), /distinct/); await assert.rejects(apply(f, p, [p.results[0].image.id, p.results[0].image.id]), /distinct/)
})
test('encoder failure is sanitized and cannot mutate current thumbnail', async () => {
  const f = fixture(); f.encodeFailure(); const p = await plan(f); assert.equal(p.results[0].status, 'failed'); assert.doesNotMatch(JSON.stringify(p), /private path or token/); assert.ok(!f.calls.includes('write'))
})

test('inventory spans pages, rejects inconsistent counts, and explicit IDs bound conversion', async () => {
  const f = fixture(105), selected = [f.images[104].id]; const p = await api.planModuleThumbnails(f.client, { ids: selected }, f.codec)
  assert.equal(p.totalDiscovered, 105); assert.equal(p.results.length, 1); assert.equal(p.pendingIds.length, 104)
  const from = f.client.from; f.client.from = table => { const query = from(table), range = query.range; query.range = async (a, b) => { const page = await range(a, b); if (a) page.count++; return page }; return query }
  await assert.rejects(plan(f), /Inventory changed/); assert.ok(!f.calls.includes('write'))
})
test('thumbnail drift during backup blocks write; stale post-write readback stops the next image', async () => {
  const f = fixture(), p = await plan(f); const result = await apply(f, p, undefined, async record => { f.objects.set(f.images[0].thumbnail_path, f.blob(100, 100)); return record.previous })
  assert.equal(result[0].status, 'failed'); assert.ok(!f.calls.includes('write'))
  const g = fixture(2), q = await plan(g), old = g.objects.get(g.images[0].thumbnail_path), from = g.client.storage.from
  g.client.storage.from = bucket => { const storage = from(bucket), download = storage.download; storage.download = async (...args) => g.calls.includes('write') && args[0] === g.images[0].thumbnail_path ? { data: old, error: null } : download(...args); return storage }
  const stopped = await apply(g, q); assert.deepEqual(stopped.map(r => r.status), ['unconfirmed', 'not-attempted']); assert.equal(g.calls.filter(c => c === 'write').length, 1)
})

// Read-only confirmation may repeat once for the known old hash. Writes never repeat.
test('one stale read then expected bytes confirms replacement with exactly one write', async () => {
  const f = fixture(), p = await plan(f), old = f.objects.get(f.images[0].thumbnail_path), from = f.client.storage.from, probes = []
  f.client.storage.from = bucket => { const storage = from(bucket), download = storage.download; storage.download = async (...args) => {
    if (f.calls.includes('write') && args[0] === f.images[0].thumbnail_path) { probes.push(args); if (probes.length === 1) return { data: old, error: null } }
    return download(...args)
  }; return storage }
  assert.equal((await apply(f, p))[0].status, 'replaced'); assert.equal(probes.length, 2); assert.equal(f.writes.length, 1)
  assert.notEqual(probes[0][1].cacheNonce, probes[1][1].cacheNonce)
  for (const [, options, parameters] of probes) { assert.ok(options.cacheNonce); assert.equal(parameters.cache, 'no-store'); assert.ok(parameters.signal instanceof AbortSignal) }
})
test('two stale reads remain unconfirmed, stop the batch and never repeat a write', async () => {
  const f = fixture(2), p = await plan(f), old = f.objects.get(f.images[0].thumbnail_path), from = f.client.storage.from; let probes = 0
  f.client.storage.from = bucket => { const storage = from(bucket), download = storage.download; storage.download = async (...args) => {
    if (f.calls.includes('write') && args[0] === f.images[0].thumbnail_path) { probes++; return { data: old, error: null } }
    return download(...args)
  }; return storage }
  const result = await apply(f, p); assert.deepEqual(result.map(r => r.status), ['unconfirmed', 'not-attempted']); assert.equal(probes, 2); assert.equal(f.writes.length, 1)
})
test('unknown bytes stop immediately, both before write and during confirmation', async () => {
  const f = fixture(2), p = await plan(f); f.objects.set(f.images[0].thumbnail_path, f.blob(960, 480, 'image/webp', 'RIFF1234WEBPforeign'))
  assert.deepEqual((await apply(f, p)).map(r => r.status), ['failed', 'not-attempted']); assert.equal(f.writes.length, 0)
  const g = fixture(2), q = await plan(g), from = g.client.storage.from; let probes = 0
  g.client.storage.from = bucket => { const storage = from(bucket), download = storage.download; storage.download = async (...args) => {
    if (g.writes.length && args[0] === g.images[0].thumbnail_path) { probes++; return { data: g.blob(960, 480, 'image/webp', 'RIFF1234WEBPunknown'), error: null } }
    return download(...args)
  }; return storage }
  const result = await apply(g, q); assert.deepEqual(result.map(r => r.status), ['unconfirmed', 'not-attempted']); assert.equal(probes, 1); assert.equal(g.writes.length, 1)
})
test('missing original and backup mismatch stop all subsequent images without writes', async () => {
  for (const kind of ['missing', 'backup']) { const f = fixture(2), p = await plan(f); if (kind === 'missing') f.objects.delete(f.images[0].storage_path)
    const result = await apply(f, p, undefined, kind === 'backup' ? async () => new Blob(['bad']) : f.backup)
    assert.deepEqual(result.map(r => r.status), ['failed', 'not-attempted']); assert.equal(f.writes.length, 0)
  }
})
test('post-write original or reference drift prevents success and further writes', async () => {
  for (const kind of ['original', 'reference']) { const f = fixture(2), p = await plan(f), from = f.client.storage.from
    f.client.storage.from = bucket => { const storage = from(bucket), update = storage.update; storage.update = async (...args) => { const result = await update(...args); if (kind === 'original') f.objects.set(f.images[0].storage_path, f.blob(3000, 1500, 'image/jpeg')); else f.images[0].storage_bucket = 'module-images'; return result }; return storage }
    assert.deepEqual((await apply(f, p)).map(r => r.status), ['unconfirmed', 'not-attempted']); assert.equal(f.writes.length, 1)
  }
})
test('all maintenance byte reads request unique cache nonces, no-store and finite abort signals', async () => {
  const f = fixture(), p = await plan(f); await apply(f, p)
  assert.equal(new Set(f.reads.map(r => r.options.cacheNonce)).size, f.reads.length)
  for (const r of f.reads) { assert.ok(r.options.cacheNonce); assert.equal(r.parameters.cache, 'no-store'); assert.ok(r.parameters.signal instanceof AbortSignal) }
})
test('strict final-three scope preserves both completed objects and never writes an ID twice', async () => {
  const f = fixture(5), ids = ['00000000-0000-4000-8000-000000000104', '00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000103']
  f.images.forEach((image, n) => { const original = f.objects.get(image.storage_path), thumbnail = f.objects.get(image.thumbnail_path); f.objects.delete(image.storage_path); f.objects.delete(image.thumbnail_path); image.id = ids[n]; image.storage_path = moduleId + '/' + image.id + '/original'; image.thumbnail_path = moduleId + '/' + image.id + '/thumbnail'; f.objects.set(image.storage_path, original); f.objects.set(image.thumbnail_path, n < 2 ? f.blob(960, 480) : thumbnail) })
  const completed = f.images.slice(0, 2).map(i => f.objects.get(i.thumbnail_path))
  const p = await api.planModuleThumbnails(f.client, { ids: ids.slice(2) }, f.codec)
  assert.equal(p.results.length, 3); assert.ok(f.reads.every(r => !f.images.slice(0, 2).some(i => [i.storage_path, i.thumbnail_path].includes(r.path))))
  assert.ok((await apply(f, p, ids.slice(2))).every(r => r.status === 'replaced')); assert.deepEqual(f.writes, f.images.slice(2).map(i => i.thumbnail_path))
  const again = await api.planModuleThumbnails(f.client, { ids: ids.slice(2) }, f.codec); assert.ok(again.results.every(r => r.status === 'skipped')); assert.equal(f.writes.length, 3)
  f.images.slice(0, 2).forEach((image, n) => assert.equal(f.objects.get(image.thumbnail_path), completed[n]))
})
test('installed Storage SDK sends authenticated GET nonce/no-store and PUT cacheControl=0 without signing', async () => {
  const f = fixture(), requests = []
  const fetcher = async (url, options) => {
    const u = new URL(url), path = u.pathname.split('/object/' + f.images[0].storage_bucket + '/')[1]; assert.ok(path); requests.push({ method: options.method, nonce: u.searchParams.get('cacheNonce'), cache: options.cache })
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer synthetic-owner')
    if (options.method === 'GET') { assert.ok(u.searchParams.get('cacheNonce')); assert.equal(options.cache, 'no-store'); assert.ok(options.signal instanceof AbortSignal); return new Response(f.objects.get(path), { headers: { 'Content-Type': f.objects.get(path).type, 'Cache-Control': 'max-age=0', 'Age': '0', 'CF-Cache-Status': 'MISS' } }) }
    assert.equal(options.method, 'PUT'); assert.equal(path, f.images[0].thumbnail_path); assert.equal(options.body.get('cacheControl'), '0')
    const blob = [...options.body.values()].find(value => value instanceof Blob); assert.equal(blob.type, 'image/webp'); f.objects.set(path, blob)
    return Response.json({ Id: 'synthetic', Key: f.images[0].storage_bucket + '/' + path })
  }
  f.client.storage = new StorageClient('https://module-sdk.invalid/storage/v1', { Authorization: 'Bearer synthetic-owner' }, fetcher)
  const codec = { dimensions: async b => { const m = /(\d+)x(\d+)$/.exec(await b.text()); assert.ok(m); return { width: Number(m[1]), height: Number(m[2]) } }, encode: async (_, size) => new Blob(['RIFF1234WEBP' + size.width + 'x' + size.height], { type: 'image/webp' }) }
  const p = await api.planModuleThumbnails(f.client, {}, codec)
  assert.equal((await api.applyModuleThumbnailPlan(f.client, p, [f.images[0].id], f.backup, codec))[0].status, 'replaced')
  assert.equal(requests.filter(r => r.method === 'PUT').length, 1); assert.equal(new Set(requests.filter(r => r.method === 'GET').map(r => r.nonce)).size, requests.filter(r => r.method === 'GET').length)
})

test('a reference change during backup prevents any write', async () => {
  const f = fixture(2), p = await plan(f)
  const result = await apply(f, p, undefined, async record => { f.images[0].storage_bucket = 'module-images'; return record.previous })
  assert.deepEqual(result.map(r => r.status), ['failed', 'not-attempted']); assert.equal(f.writes.length, 0)
})
test('read refusal or wrong MIME during confirmation never retries or marks success', async () => {
  for (const kind of ['refusal', 'mime']) { const f = fixture(2), p = await plan(f), from = f.client.storage.from; let probes = 0
    f.client.storage.from = bucket => { const storage = from(bucket), download = storage.download; storage.download = async (...args) => {
      if (f.writes.length && args[0] === f.images[0].thumbnail_path) { probes++; if (kind === 'refusal') return { data: null, error: { statusCode: '403' } }; return { data: new Blob([await f.objects.get(args[0]).arrayBuffer()], { type: 'application/octet-stream' }), error: null } }
      return download(...args)
    }; return storage }
    assert.deepEqual((await apply(f, p)).map(r => r.status), ['unconfirmed', 'not-attempted']); assert.equal(probes, 1); assert.equal(f.writes.length, 1)
  }
})

// Execute the documented owner blocks against in-memory files/Storage. No browser
// storage, real files, environment configuration or network endpoints are accessed.
async function ownerProcedureFixture(lost = false) {
  const f = fixture(5), ids = ['00000000-0000-4000-8000-000000000104', '00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000103']
  f.images.forEach((image, n) => { const original = f.objects.get(image.storage_path), thumb = f.objects.get(image.thumbnail_path); f.objects.delete(image.storage_path); f.objects.delete(image.thumbnail_path); image.id = ids[n]; image.storage_path = moduleId + '/' + image.id + '/original'; image.thumbnail_path = moduleId + '/' + image.id + '/thumbnail'; f.objects.set(image.storage_path, original); f.objects.set(image.thumbnail_path, thumb) })
  const initial = await plan(f), four = new Map(), first = new Map()
  for (let n = 0; n < 5; n++) { const check = initial.results[n], metadata = new Blob([JSON.stringify({ ...check, backupMime: 'image/webp' })]); if (n === 0) { first.set('before.blob', f.objects.get(check.image.thumbnail_path)); first.set('metadata.json', metadata) } else { four.set(check.image.id + '.blob', f.objects.get(check.image.thumbnail_path)); four.set(check.image.id + '.json', metadata) } }
  for (let n = 0; n < 2; n++) f.objects.set(f.images[n].thumbnail_path, f.blob(960, 480))
  const completed = f.images.slice(0, 2).map(i => f.objects.get(i.thumbnail_path))
  const folder = objects => ({ name: 'synthetic-private-folder', getFileHandle: async (name, options) => { assert.equal(options, undefined); if (!objects.has(name)) throw Error('Missing backup'); return { getFile: async () => objects.get(name), createWritable: () => assert.fail('Backup files are read-only') } } })
  const blocks = [...readFileSync(new URL('./fixtures/module-thumbnail-owner-procedure.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').split('## Final three:')[1].matchAll(/~~~js\n([\s\S]*?)\n~~~/g)].map(m => m[1])
  assert.equal(blocks.length, 7)
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor, copies = []
  const deps = { helper: { planModuleThumbnails: (client, options) => api.planModuleThumbnails(client, options, f.codec), applyModuleThumbnailPlan: (client, p, selected, backup) => api.applyModuleThumbnailPlan(client, p, selected, backup, f.codec) }, client: f.client }
  let selectedFolder = four
  const run = async (index, state) => {
    const code = blocks[index].replace('var final3 = {', 'state.final3 = {').replace("await import('/src/lib/moduleThumbnailMaintenance.ts?readback=v2')", 'deps.helper').replace("(await import('/src/lib/supabase.ts')).requireSupabase()", 'deps.client')
    const fn = new AsyncFunction('state', 'deps', 'window', 'console', 'copy', 'with (state) { ' + code + '\n }')
    await fn(state, deps, { showDirectoryPicker: async options => { assert.equal(options.mode, 'read'); return folder(selectedFolder) } }, { table() {}, log() {} }, text => copies.push(JSON.parse(text)))
  }
  if (lost) f.mode('lost')
  return { f, ids, initial, four, first, completed, run, copies, selectFirst: () => { selectedFolder = first } }
}
test('owner final-three procedure restores disk backups, writes only those IDs and audits all five', async () => {
  const o = await ownerProcedureFixture(), state = {}
  await o.run(0, state); await o.run(1, state); await o.run(2, state)
  assert.equal(o.f.writes.length, 0); assert.equal(state.final3.ready, true); assert.equal(state.final3.backups.size, 3)
  await o.run(3, state); assert.ok(state.final3.outcomes.every(r => r.status === 'replaced' && r.verified)); assert.equal(o.f.writes.length, 3)
  assert.deepEqual(o.f.writes, o.f.images.slice(2).map(i => i.thumbnail_path)); o.f.images.slice(0, 2).forEach((i, n) => assert.equal(o.f.objects.get(i.thumbnail_path), o.completed[n]))
  o.selectFirst(); await o.run(6, state); assert.equal(o.copies.at(-1).length, 5); assert.ok(o.copies.at(-1).every(r => r.verified)); assert.equal(o.f.writes.length, 3)
})
test('owner uncertainty halts remaining writes; new Console state can inspect disk backups without resuming', async () => {
  const o = await ownerProcedureFixture(true), state = {}
  await o.run(0, state); await o.run(1, state); await o.run(2, state); await o.run(3, state)
  assert.deepEqual(state.final3.outcomes.map(r => r.status), ['unconfirmed', 'not-attempted', 'not-attempted']); assert.equal(state.final3.outcomes[0].verified, true); assert.equal(o.f.writes.length, 1)
  const recovered = {}; await o.run(0, recovered); await o.run(1, recovered); await o.run(5, recovered)
  const audit = await recovered.final3.audit(recovered.final3.remaining); assert.equal(audit[0].verified, true); assert.ok(audit.slice(1).every(r => r.oldHashMatched && !r.verified))
  await assert.rejects(o.run(2, recovered), /not the expected old state/); await assert.rejects(o.run(3, recovered), /Not ready/); assert.equal(o.f.writes.length, 1)
})
test('owner corrupt backup or changed archived target hash prevents all writes', async () => {
  for (const kind of ['bytes', 'hash']) { const o = await ownerProcedureFixture(), state = {}, id = o.ids[2]
    if (kind === 'bytes') o.four.set(id + '.blob', new Blob(['bad']))
    else { const record = JSON.parse(await o.four.get(id + '.json').text()); record.targetHash = '0'.repeat(64); o.four.set(id + '.json', new Blob([JSON.stringify(record)])) }
    if (kind === 'bytes') await assert.rejects(o.run(0, state), /invalid backup/)
    else { await o.run(0, state); await o.run(1, state); await assert.rejects(o.run(2, state), /not the expected old state/) }
    assert.equal(o.f.writes.length, 0); assert.equal(state.final3.ready, false)
  }
})
