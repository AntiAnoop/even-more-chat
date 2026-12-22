import {PGlite} from '@electric-sql/pglite'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

test('dispatch once, crash recovery, late settlement and last-minute opt-out',async()=>{
 const db=new PGlite()
 const [w,b,t,p,c,key]=Array.from({length:6},()=>randomUUID())
 const queue=async(id:string,msg='Reply',tenant=w)=>(await db.query<{v:string}>(
   'select crm_fake.queue_reply($1,$2,$3,$4) v',[tenant,t,id,msg])).rows[0].v
 try{
   await db.exec('create role anon;create role authenticated;create table tenants(id uuid primary key)')
   for(const name of ['008_fake_ingest','009_fake_worker','012_capacity','013_intents','014_dispatch']){
     await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
   }
   await db.query('insert into tenants values($1),($2)',[w,b])
   await db.query('insert into crm_fake.numbers values($1,$2,true)',[w,p])
   await db.query("insert into crm_fake.threads values($1,$2,$3,$4,now()-interval '24 hours',false)",[w,t,p,c])
   await db.exec("insert into crm_fake.capacity_policy values('outbound',now(),3,3)")
   await db.exec('update crm_fake.threads set last_inbound=now()')
   const begin=async(id:string)=>(await db.query<{v:string|null}>('select crm_fake.begin_attempt($1,$2) v',[w,id])).rows[0].v
   const finish=async(token:string,result:string)=>(await db.query<{v:string}>('select crm_fake.finish_attempt($1,$2,$3,$4) v',[w,key,token,result])).rows[0].v
   assert.equal(await queue(key),'queued')
   const token=await begin(key)
   assert.ok(token)
   assert.equal(await begin(key),null)
   assert.equal(await finish(randomUUID(),'sent'),'stale')
   await db.exec("update crm_fake.outbound_intents set started_at=now()-interval '6 minutes'")
   assert.deepEqual((await db.query('select crm_fake.hold_stale_attempts() n')).rows,[{n:1}])
   assert.equal(await begin(key),null)
   assert.equal(await queue(key),'unknown')
   assert.equal(await finish(token,'sent'),'sent')
   assert.equal(await finish(token,'sent'),'sent')
   assert.equal(await finish(token,'cancelled'),'conflict')
   const blocked=randomUUID()
   assert.equal(await queue(blocked),'queued')
   await db.query("select crm_fake.ingest($1,gen_random_uuid(),$2,'opt_out','Stop',now())",[p,c])
   assert.equal(await begin(blocked),null)
   assert.equal(await queue(blocked),'cancelled')
   assert.deepEqual((await db.query('select committed,reserved from crm_fake.quota_windows where tenant_id is null')).rows,[{committed:1,reserved:0}])
 }finally{await db.close()}
})
