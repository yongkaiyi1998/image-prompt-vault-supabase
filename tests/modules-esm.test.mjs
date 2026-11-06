import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import ts from 'typescript'

test('all Module Functions emit and execute as native Node ESM', () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  // Keep output under node_modules so bare package imports resolve normally.
  const output = mkdtempSync(join(root, 'node_modules', '.module-api-esm-'))
  const entries = [
    ['api/modules.ts', '/api/modules'],
    ['api/modules/[id].ts', '/api/modules/11111111-1111-4111-8111-111111111111'],
    ['api/modules/taxonomy.ts', '/api/modules/taxonomy'],
    ['api/admin/modules.ts', '/api/admin/modules'],
    ['api/admin/modules/[id].ts', '/api/admin/modules/11111111-1111-4111-8111-111111111111'],
  ]
  try {
    const program = ts.createProgram(entries.map(([entry]) => join(root, entry)), {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      rootDir: root,
      outDir: output,
      skipLibCheck: true,
      noEmitOnError: true,
      types: ['node'],
    })
    const result = program.emit()
    const diagnostics = [...ts.getPreEmitDiagnostics(program), ...result.diagnostics]
    assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: name => name,
      getCurrentDirectory: () => root,
      getNewLine: () => '\n',
    }))
    assert.equal(result.emitSkipped, false)
    writeFileSync(join(output, 'package.json'), JSON.stringify({ type: 'module' }))
    // No require stubs, import rewrites or inherited credentials in this process.
    const script = '(' + (async function verify(entries) {
      const assert = (await import('node:assert/strict')).default
      let requests = 0
      globalThis.fetch = async (input) => {
        const url = new URL(input)
        assert.equal(url.origin, 'https://module-tests.invalid')
        assert.ok(['/rest/v1/modules', '/rest/v1/module_tags'].includes(url.pathname))
        requests++
        return new Response('[]', { headers: {
          'Content-Type': 'application/json', 'Content-Range': '*/0',
        } })
      }
      for (const [entry, path] of entries) {
        const { default: handler } = await import('./' + entry.slice(0, -3) + '.js')
        assert.equal(typeof handler.fetch, 'function')
        const response = await handler.fetch(new Request('https://app.test' + path))
        const expected = path.startsWith('/api/admin/') ? 401
          : entry === 'api/modules/[id].ts' ? 404 : 200
        assert.equal(response.status, expected, entry)
        assert.ok(response.headers.get('content-type').startsWith('application/json'))
        assert.match(response.headers.get('cache-control'), /no-store/)
        const body = await response.json()
        if (entry === 'api/modules.ts') {
          assert.deepEqual(body.data, [])
          assert.equal(body.pagination.total, 0)
        }
        if (entry === 'api/modules/taxonomy.ts') assert.equal(body.data.types.length, 8)
      }
      assert.equal(requests, 3)
    }).toString() + ')(' + JSON.stringify(entries) + ')'
    const child = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      cwd: output,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        VITE_SUPABASE_URL: 'https://module-tests.invalid',
        VITE_SUPABASE_ANON_KEY: 'test-anon-key',
      },
    })
    assert.ifError(child.error)
    assert.equal(child.status, 0, child.stderr || child.stdout)
  } finally {
    assert.equal(dirname(output), join(root, 'node_modules'))
    rmSync(output, { recursive: true, force: true })
  }
})
