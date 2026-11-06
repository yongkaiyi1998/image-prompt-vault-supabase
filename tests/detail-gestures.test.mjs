import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
const require=createRequire(import.meta.url)
function load(file){const module={exports:{}};new Function('require','module','exports',ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(require,module,module.exports);return module.exports}
const {detailGestureIntent:intent}=load('../src/lib/useDetailGestures.ts')
const {galleryThumbnailUrl}=load('../src/lib/galleryImageUrl.ts')
test('horizontal touch directions navigate Prompts and a deliberate downward drag dismisses',()=>{
 assert.equal(intent('image',-120,8,500),'next')
 assert.equal(intent('image',120,-8,500),'previous')
 assert.equal(intent('toolbar',8,120,500),'dismiss')
})
test('tiny taps, short slow drags, diagonals, upward toolbar motion and invalid durations do nothing',()=>{
 for(const args of [['image',3,2,50],['image',50,3,600],['image',80,70,100],['image',5,160,300],['toolbar',2,-160,200],['toolbar',5,50,600],['toolbar',130,10,100],['image',100,0,0]])assert.equal(intent(...args),undefined,args.join(','))
})
test('bounded quick gestures need substantial distance; a long deliberate drag remains valid',()=>{
 assert.equal(intent('image',-40,2,60),'next')
 assert.equal(intent('image',-39,2,10),undefined)
 assert.equal(intent('toolbar',0,64,80),'dismiss')
 assert.equal(intent('toolbar',0,63,10),undefined)
 assert.equal(intent('toolbar',0,100,1600),'dismiss')
})
test('thumbnail URLs retain the public/Admin authorization route and query, never rewrite arbitrary Storage URLs',()=>{
 assert.equal(galleryThumbnailUrl('/api/gallery/images/test'),'/api/gallery/images/test?variant=thumbnail')
 assert.equal(galleryThumbnailUrl('/api/admin/gallery/images/test?retry=2'),'/api/admin/gallery/images/test?retry=2&variant=thumbnail')
 assert.equal(galleryThumbnailUrl('/api/gallery/images/test?variant=original'),'/api/gallery/images/test?variant=thumbnail')
 for(const url of [undefined,'blob:synthetic','data:image/png,synthetic','https://example.invalid/storage/v1/object/sign/example?token=synthetic','/api/modules/test'])assert.equal(galleryThumbnailUrl(url),undefined)
})
