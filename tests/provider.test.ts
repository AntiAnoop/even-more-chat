import {simulateReply,reconcileReplies} from '../server/fake-provider.ts'
import {PGlite} from '@electric-sql/pglite'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

test('synthetic provider reconciles receipts without replaying ambiguous sends',async()=>{
 let db=new PGlite()
 const [w,b,t,p,c,key]=Array.from({length:6},()=>randomUUID())
 const queue=async(id:string,msg='Reply',tenant=w)=>(await db.query<{v:string}>(
   'select crm_fake.queue_reply($1,$2,$3,$4) v',[tenant,t,id,msg])).rows[0].v
 try{
   await db.exec('create role anon;create role authenticated;create table tenants(id uuid primary key)')
   for(const name of ['008_fake_ingest','009_fake_worker','012_capacity','013_intents','014_dispatch','015_receipts']){
     await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
   }
   await db.query('insert into tenants values($1),($2)',[w,b])
   await db.query('insert into crm_fake.numbers values($1,$2,true)',[w,p])
   await db.query("insert into crm_fake.threads values($1,$2,$3,$4,now()-interval '24 hours',false)",[w,t,p,c])
   await db.exec("insert into crm_fake.capacity_policy values('outbound',now(),3,3)")
   await db.exec('update crm_fake.threads set last_inbound=now()')
   const timeout=randomUUID(),reject=randomUUID()
   for(const id of [key,timeout,reject])assert.equal(await queue(id),'queued')
   assert.equal(await simulateReply(db,w,key,'lost_ack'),'unknown')
   assert.equal(await simulateReply(db,w,key,'accept'),'skipped')
   assert.equal(await simulateReply(db,w,timeout,'timeout'),'unknown')
   assert.equal(await simulateReply(db,w,reject,'reject'),'cancelled')
   // Simulate process loss before any reconciliation can run.
   const dump=await db.dumpDataDir()
   await db.close()
   db=new PGlite({loadDataDir:dump})
   assert.equal(await simulateReply(db,w,key,'accept'),'skipped')
   assert.equal(await reconcileReplies(db),1)
   assert.equal(await reconcileReplies(db),0)
   assert.equal(await queue(key),'sent')
   assert.equal(await queue(timeout),'unknown')
   assert.equal(await simulateReply(db,w,timeout,'accept'),'skipped')
   assert.equal((await db.query('select * from crm_fake.receipts')).rows.length,2)
   assert.deepEqual((await db.query('select committed,reserved from crm_fake.quota_windows where tenant_id is null')).rows,[{committed:1,reserved:1}])
 }finally{await db.close()}
})
