import test from 'node:test'
import assert from 'node:assert/strict'
import {compare} from '../src/core/compare.ts'
const frame=(r,alpha=255)=>({width:2,height:2,data:Uint8ClampedArray.from(r.flatMap(v=>[v,0,0,alpha]))})
const base=frame([0,0,0,0])
test('mask contains only changes outside the requested area',()=>{
  const result=compare(base,frame([1,2,3,4]),{x:1,y:0,width:1,height:2})
  assert.deepEqual(result,{inside:2,outside:2,ignored:0,mask:Uint8Array.from([1,0,1,0])})
})
test('ignore deltas up to and including tolerance',()=>{
  assert.equal(compare(base,frame([4,5,6,7]),undefined,5).outside,2)
  assert.equal(compare(base,base).outside,0)
})
test('transparent RGB is ignored but opacity changes matter',()=>{
  const clear=frame([0,0,0,0],0)
  assert.equal(compare(clear,frame([255,0,1,2],0)).outside,0)
  assert.equal(compare(clear,base).outside,4)
})
test('reject invalid buffer, dimension, region and tolerance',()=>{
  for(const after of [frame([0]),{...base,width:1,height:4}]) assert.throws(()=>compare(base,after),RangeError)
  for(const x of [-1,1.5,2]) assert.throws(()=>compare(base,base,{x,y:0,width:1,height:1}),RangeError)
  assert.throws(()=>compare(base,base,undefined,-1),RangeError)
})
