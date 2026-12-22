import {captureQueue,restoreQueue,inspectQueue} from '../server/snapshot.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {drainInbound} from '../server/drain.ts'
import {commitInbound,type Inbound} from '../server/fake-hook.ts'

test('restore retains opt-outs, pending jobs and duplicate identities and recovers an abandoned lease',async()=>{
 const source=new PGlite()
 const tenant=randomUUID()
 const opt:Inbound={event:randomUUID(),phone:randomUUID(),contact:randomUUID(),body:'STOP',kind:'opt_out',occurredAt:'2025-03-01T08:00:00Z'}
 const text:Inbound={...opt,event:randomUUID(),kind:'text',body:'Synthetic'}
 const queued:Inbound={...text,event:randomUUID(),contact:randomUUID()}
 let snapshot:Awaited<ReturnType<typeof captureQueue>>
 let lease:{job:string,token:string}
 try{
   await source.exec('create role anon;create role authenticated;create table tenants(id uuid primary key)')
   await source.exec(readFileSync('supabase/migrations/008_fake_ingest.sql','utf8'))
   await source.query('insert into tenants values($1)',[tenant])
   await source.query('insert into crm_fake.numbers(tenant_id,phone) values($1,$2)',[tenant,opt.phone])
   assert.equal(await commitInbound(source,opt),'created')
   assert.equal((await drainInbound(source)).processed,1)
   assert.equal(await commitInbound(source,text),'created')
   lease=(await source.query<typeof lease>('select * from crm_fake.claim_next()')).rows[0]
   await source.query("update crm_fake.jobs set leased_until=now()+interval '1 hour' where inbound_id=$1",[lease.job])
   assert.equal(await commitInbound(source,queued),'created')
   snapshot=await captureQueue(source)
 }finally{await source.close()}
 await assert.rejects(restoreQueue({...snapshot,dump:snapshot.dump.slice(1)}),/Damaged/)
 await assert.rejects(restoreQueue({...snapshot,counts:{...snapshot.counts,jobs:0}}),/Unexpected synthetic queue counts/)
 const restored=await restoreQueue(snapshot)
 try{
   for(const message of [opt,text,queued])assert.equal(await commitInbound(restored,message),'duplicate')
   const first=await drainInbound(restored)
   assert.equal(first.processed,1)
   assert.equal(first.pending,1)
   await restored.query("update crm_fake.jobs set leased_until=now()-interval '1 second' where inbound_id=$1",[lease.job])
   const second=await drainInbound(restored)
   assert.equal(second.processed,1)
   assert.equal(second.messages,3)
   assert.equal(second.pending,0)
   assert.equal(second.failed,0)
   assert.deepEqual((await restored.query('select crm_fake.finish($1,$2,$3) ok',[tenant,lease.job,lease.token])).rows,[{ok:false}])
   assert.deepEqual((await restored.query('select opted_out from crm_fake.threads where contact=$1',[opt.contact])).rows,[{opted_out:true}])
   assert.equal((await drainInbound(restored)).processed,0)
   await restored.exec('begin; delete from crm_fake.queue_lanes')
   await assert.rejects(inspectQueue(restored),/Inconsistent/)
   await restored.exec('rollback')
   await restored.exec('update crm_fake.threads set opted_out=false')
   await assert.rejects(inspectQueue(restored),/Inconsistent/)
   await restored.exec('set role authenticated')
   await assert.rejects(restored.exec('select * from crm_fake.messages'),{code:'42501'})
 }finally{await restored.close()}
})