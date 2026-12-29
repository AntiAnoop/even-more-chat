import test from 'node:test'
import assert from 'node:assert/strict'
import {simulateVolume,scenarios,volumes} from '../shared/volume.ts'

test('all fifteen offline scenarios partition recipients without double counting',()=>{
 for(const total of volumes)for(const scenario of scenarios){
   const counts=simulateVolume(total,scenario)
   assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),total)
   assert.equal(counts.blocked,total/20)
   assert.equal(counts.read,total*(scenario==='Typical day'?70:scenario==='Slow delivery'?20:0)/100)
   if(scenario==='Provider outage'){
     assert.equal(counts.unknown,total/20)
     assert.equal(counts.queued,total*9/10)
   }
 }
 for(const n of [-1,0,Infinity,NaN,1000001])assert.throws(()=>simulateVolume(n,'Typical day'),RangeError)
})

test('outages hold uncertain outcomes and slow delivery leaves more awaiting confirmation',()=>{
 assert.deepEqual(simulateVolume(100,'Provider outage'),{blocked:5,queued:90,unknown:5,failed:0,sent:0,delivered:0,read:0})
 assert.deepEqual(simulateVolume(100,'Slow delivery'),{blocked:5,queued:0,unknown:0,failed:2,sent:50,delivered:23,read:20})
})
