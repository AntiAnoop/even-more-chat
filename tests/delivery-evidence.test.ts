import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {reviewDeliveryEvidence as review} from '../server/recovery.ts'

test('restore matches each delivery by workspace, kind and item, never enabling dispatch',()=>{
 const tenant=randomUUID(),item=randomUUID(),attempt=randomUUID()
 const row={tenant,item,kind:'reply',state:'queued',attempt:null}
 const accepted={tenant,item,kind:'reply',attempt,outcome:'accepted'}
 const campaign={...row,kind:'campaign',state:'pending'}
 const refused={...accepted,kind:'campaign',attempt:randomUUID(),outcome:'rejected'}
 const report=review([row,campaign],[accepted,accepted,refused])
 assert.equal(report.requiresHold,true)
 assert.deepEqual(report.decisions.map(x=>x.decision),['confirm_sent','confirm_rejected'])
 assert.deepEqual(review([row,campaign],[refused,{...accepted,item:item.toUpperCase()}]),report)
 for(const other of [{tenant:randomUUID()},{kind:'campaign'},{item:randomUUID()}]){
   const missing=review([row],[{...accepted,...other}])
   assert.equal(missing.decisions[0].decision,'hold_missing')
   assert.equal(missing.unmatched,1)
 }
 for(const other of [{outcome:'rejected'},{attempt:randomUUID()},{item:randomUUID()}]){
   assert.equal(review([row],[accepted,{...accepted,...other}]).decisions[0].decision,'hold_conflict')
 }
 for(const state of ['sending','unknown']){
   const started={...row,state,attempt}
   assert.equal(review([started],[accepted]).decisions[0].decision,'confirm_sent')
   assert.equal(review([started],[]).decisions[0].decision,'hold_missing')
   assert.equal(review([started],[{...accepted,attempt:randomUUID()}]).decisions[0].decision,'hold_conflict')
 }
 assert.throws(()=>review([row,row],[]),/Duplicate/)
 for(const invalid of [{attempt},{state:'pending'},{state:'sending'},{state:'sent'},{body:'private'}]){
   assert.throws(()=>review([{...row,...invalid}],[]))
 }
 assert.throws(()=>review([row],[{...accepted,outcome:'timeout'}]))
 assert.equal(review([],[]).requiresHold,true)
})
