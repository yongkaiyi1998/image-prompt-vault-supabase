import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
function load(path){const m={exports:{}};new Function('module','exports',ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(m,m.exports);return m.exports}
const theme=load('../src/lib/theme.ts'),motion=load('../src/lib/galleryMotion.ts')
test('first-paint theme bootstrap allowlists all four themes and survives blocked/corrupt storage',()=>{
 const source=readFileSync(new URL('../index.html',import.meta.url),'utf8').match(/<script>([\s\S]*?)<\/script>/)[1]
 for(const value of [...theme.THEMES.map(t=>t.id),'invalid',null]){
  const document={documentElement:{dataset:{}}};vm.runInNewContext(source,{document,localStorage:{getItem:key=>{assert.equal(key,theme.THEME_KEY);return value}}});assert.equal(document.documentElement.dataset.theme,theme.validTheme(value))
 }
 const document={documentElement:{dataset:{}}};vm.runInNewContext(source,{document,localStorage:{getItem(){throw Error('blocked')}}});assert.equal(document.documentElement.dataset.theme,'editorial')
})
test('contain geometry preserves portrait, landscape and square proportions inside a measured stage',()=>{
 for(const ratio of [.3,.66,1,1.5,4]){
  const bounds={left:20,top:80,width:800,height:600},r=motion.containRect(bounds,ratio)
  assert.ok(r.width<=bounds.width&&r.height<=bounds.height);assert.ok(Math.abs(r.width/r.height-ratio)<.00001)
  assert.ok(r.left>=bounds.left&&r.top>=bounds.top)
  assert.equal(r.left+r.width/2,bounds.left+bounds.width/2);assert.equal(r.top+r.height/2,bounds.top+bounds.height/2)
 }
})
