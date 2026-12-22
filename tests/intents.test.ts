import {PGlite} from '@electric-sql/pglite'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

test('reply keys, tenant isolation, expired windows and unprocessed opt-outs',async()=>{
 const db=new PGlite()
 const [w,b,t,p,c,key]=Array.from({length:6},()=>randomUUID())
 const queue=async(id:string,msg='Reply',tenant=w)=>(await db.query<{v:string}>(
   'select crm_fake.queue_reply($1,$2,$3,$4) v',[tenant,t,id,msg])).rows[0].v
 try{
   await db.exec('create role anon;create role authenticated;create table tenants(id uuid primary key)')
   for(const name of ['008_fake_ingest','009_fake_worker','012_capacity','013_intents']){
     await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
   }
   await db.query('insert into tenants values($1),($2)',[w,b])
   await db.query('insert into crm_fake.numbers values($1,$2,true)',[w,p])
   await db.query("insert into crm_fake.threads values($1,$2,$3,$4,now()-interval '24 hours',false)",[w,t,p,c])
   await db.exec("insert into crm_fake.capacity_policy values('outbound',now(),3,3)")
   assert.equal(await queue(key),'blocked')
   await db.exec('update crm_fake.threads set last_inbound=now()')
   assert.equal(await queue(key,'Reply',b),'blocked')
   await db.exec('update crm_fake.numbers set enabled=false')
   assert.equal(await queue(key),'blocked')
   await db.exec('update crm_fake.numbers set enabled=true')
   await assert.rejects(queue(key,'  '),{code:'22023'})
   // Force a failure after reservation and verify both window writes roll back.
   await db.exec("alter table crm_fake.outbound_intents add constraint simulate_failure check(body<>'Fail')")
   await assert.rejects(queue(key,'Fail'),{code:'23514'})
   assert.equal((await db.query('select * from crm_fake.quota_windows')).rows.length,0)
   assert.equal((await db.query('select * from crm_fake.reservations')).rows.length,0)
   assert.equal(await queue(key),'queued')
   assert.equal(await queue(key),'queued')
   assert.equal(await queue(key,'Changed'),'conflict')
   await db.query("select crm_fake.ingest($1,gen_random_uuid(),$2,'opt_out','Stop',now())",[p,c])
   assert.equal(await queue(randomUUID()),'blocked')
   assert.deepEqual((await db.query('select reserved from crm_fake.quota_windows where tenant_id is null')).rows,[{reserved:1}])
   assert.equal((await db.query("select * from crm_fake.outbound_intents where state='queued'")).rows.length,1)
   await db.exec('set role authenticated')
   await assert.rejects(queue(key),{code:'42501'})
 }finally{await db.close()}
})
