import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const module={exports:{}}
const source=ts.transpileModule(readFileSync(new URL('../src/lib/galleryNavigation.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
new Function('module','exports',source)(module,module.exports)
const {readGalleryReturn}=module.exports

test('Gallery return metadata preserves repeated URL filters/depth/scroll without caching prompt content',()=>{
 const saved={search:'category=editorial&q=光&tag=warm&tag=quiet',pages:3,scrollY:2400}
 const restored=readGalleryReturn({galleryReturn:{...saved,prompts:[{content:'synthetic private text'}],imageUrl:'synthetic-url'}})
 assert.deepEqual(restored,saved)
 assert.deepEqual(new URLSearchParams(restored.search).getAll('tag'),['warm','quiet'])
 assert.doesNotMatch(JSON.stringify(restored),/content|private|imageUrl|synthetic/)
})

test('malformed Gallery return state cannot request an invalid batch count or scroll position',()=>{
 for(const state of [null,{},'bad',{galleryReturn:null},{galleryReturn:[]},...[
  {pages:0},{pages:-1},{pages:1.5},{pages:Infinity},{pages:Number.MAX_SAFE_INTEGER+1},
  {scrollY:-1},{scrollY:NaN},{scrollY:Infinity},{search:null},
 ].map(patch=>({galleryReturn:{search:'',pages:1,scrollY:0,...patch}}))])assert.equal(readGalleryReturn(state),undefined)
})

test('Gallery return accepts only finite anchor metadata and keeps legacy pixel snapshots compatible',()=>{
  const saved={search:'',pages:2,scrollY:1200,anchorId:'30000000-0000-4000-8000-000000000019',anchorOffset:-25}
  assert.deepEqual(readGalleryReturn({galleryReturn:saved}),saved)
  for(const patch of [{anchorId:'invalid'},{anchorOffset:NaN},{anchorOffset:Infinity}]) {
    assert.deepEqual(readGalleryReturn({galleryReturn:{...saved,...patch}}),{search:'',pages:2,scrollY:1200})
  }
})
