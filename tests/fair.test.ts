import {PGlite} from '@electric-sql/pglite'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

test('five tenants take turns despite one backlog, with opt-outs preempting text',async()=>{
 const db=new PGlite()
 const tenants=Array.from({length:5},()=>({id:randomUUID(),phone:randomUUID()}))
 const enqueue=async(phone:string,n:number,kind='text')=>db.query(
   "select crm_fake.ingest($1,gen_random_uuid(),gen_random_uuid(),$2,'Test',now()) from generate_series(1,$3::integer)",[phone,kind,n])
 const claim=async()=>{
   const {rows}=await db.query<{workspace:string,job:string,token:string}>('select * from crm_fake.claim_next()')
   assert.equal(rows.length,1)
   const {workspace,job,token}=rows[0]
   const result=await db.query('select kind,crm_fake.finish($1,$2,$3) as ok from crm_fake.inbound where tenant_id=$1 and id=$2',[workspace,job,token])
   assert.equal((result.rows[0] as {ok:boolean}).ok,true)
   return {workspace,kind:(result.rows[0] as {kind:string}).kind}
 }
 try{
   await db.exec('create role anon;create role authenticated;create table tenants(id uuid primary key)')
   for(const name of ['008_fake_ingest','009_fake_worker','010_worker_retry']){
     await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
   }
   for(const t of tenants){
     await db.query('insert into tenants values($1)',[t.id])
     await db.query('insert into crm_fake.numbers(tenant_id,phone) values($1,$2)',[t.id,t.phone])
   }
   await enqueue(tenants[0].phone,100)
   await db.exec(readFileSync('supabase/migrations/011_fair_queue.sql','utf8'))
   for(const t of tenants.slice(1))await enqueue(t.phone,2)
   const order=[]
   for(let round=0;round<2;round++){
     const turn=[]
     for(let i=0;i<5;i++){
       if(i===2){
         await enqueue(tenants[0].phone,1,'opt_out')
         assert.deepEqual(await claim(),{workspace:tenants[0].id,kind:'opt_out'})
       }
       const next=await claim()
       assert.equal(next.kind,'text')
       turn.push(next.workspace)
     }
     assert.deepEqual(new Set(turn),new Set(tenants.map(t=>t.id)))
     order.push(turn)
   }
   assert.deepEqual(order[0],order[1])
   assert.equal((await claim()).workspace,tenants[0].id)
   // A delayed job cannot hold a turn, but becomes eligible after its delay.
   const peer=tenants[1]
   await enqueue(peer.phone,1)
   await db.query("update crm_fake.jobs set retry_at=now()+interval '1 hour' where tenant_id=$1 and finished_at is null",[peer.id])
   assert.equal((await claim()).workspace,tenants[0].id)
   await db.query("update crm_fake.jobs set retry_at=now()-interval '1 second' where tenant_id=$1 and finished_at is null",[peer.id])
   assert.equal((await claim()).workspace,peer.id)
   // An already leased opt-out cannot be stolen or prevent ordinary progress.
   await enqueue(peer.phone,1,'opt_out')
   const held=await db.query<{workspace:string,job:string,token:string}>('select * from crm_fake.claim_next()')
   assert.equal(held.rows[0].workspace,peer.id)
   assert.equal((await claim()).workspace,tenants[0].id)
   await db.query("update crm_fake.jobs set leased_until=now()-interval '1 second' where inbound_id=$1",[held.rows[0].job])
   assert.deepEqual(await claim(),{workspace:peer.id,kind:'opt_out'})
   const stale=await db.query('select crm_fake.finish($1,$2,$3) as ok',[peer.id,held.rows[0].job,held.rows[0].token])
   assert.deepEqual(stale.rows,[{ok:false}])
   await db.exec('set role authenticated')
   await assert.rejects(db.exec('select * from crm_fake.queue_lanes'),{code:'42501'})
 }finally{await db.close()}
})