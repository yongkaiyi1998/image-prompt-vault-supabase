import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import ts from 'typescript'
test('Gallery Functions emit and execute as native Node ESM without import rewrites',()=>{
 const root=fileURLToPath(new URL('../',import.meta.url)),output=mkdtempSync(join(root,'node_modules','.gallery-esm-'))
 const entries=['api/gallery/images/[id].ts','api/admin/gallery/images/[id].ts']
 try {
  const program=ts.createProgram(entries.map(e=>join(root,e)),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.NodeNext,moduleResolution:ts.ModuleResolutionKind.NodeNext,rootDir:root,outDir:output,skipLibCheck:true,noEmitOnError:true,types:['node']})
  const emitted=program.emit(),diagnostics=[...ts.getPreEmitDiagnostics(program),...emitted.diagnostics]
  assert.equal(diagnostics.length,0,ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCanonicalFileName:n=>n,getCurrentDirectory:()=>root,getNewLine:()=> '\n'}))
  assert.equal(emitted.emitSkipped,false);writeFileSync(join(output,'package.json'),'{"type":"module"}')
  const script=`const assert=(await import('node:assert/strict')).default;
  globalThis.fetch=()=>{throw Error('Network forbidden')};
  for(const entry of ${JSON.stringify(entries)}){
   const handler=(await import('./'+entry.replace(/\\.ts$/,'.js'))).default;
   const path=entry.includes('/admin/')?'/api/admin/gallery/images/':'/api/gallery/images/';
   const response=await handler.fetch(new Request('https://app.invalid'+path+'22222222-2222-4222-8222-222222222222'));
   assert.equal(response.status,503);assert.match(response.headers.get('cache-control'),/no-store/);
  }`
  const child=spawnSync(process.execPath,['--input-type=module','--eval',script],{cwd:output,encoding:'utf8',timeout:30000,env:{}})
  assert.ifError(child.error);assert.equal(child.status,0,child.stderr||child.stdout)
 } finally {rmSync(output,{recursive:true,force:true})}
})
