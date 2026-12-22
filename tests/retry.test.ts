import {PGlite} from '@electric-sql/pglite'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

test('only a valid lease can renew or retry and five failures end automatic processing',async()=>{
 const db=new PGlite()
 const workspace=randomUUID(),phone=randomUUID()
 const claim=async()=> (await db.query<{job:string,token:string}>('select * from crm_fake.claim_next()')).rows[0]
 const apply=async(fn:'renew'|'fail_job',job:string,token:string)=>(await db.query<{ok:boolean}>(`select crm_fake.${fn}($1,$2,$3) ok`,[workspace,job,token])).rows[0].ok
 const enqueue=()=>db.query("select crm_fake.ingest($1,gen_random_uuid(),gen_random_uuid(),'text','Test',now())",[phone])
 try{
   await db.exec('create role anon;create role authenticated;create table tenants(id uuid primary key)')
   for(const file of ['008_fake_ingest','009_fake_worker','010_worker_retry']){
     await db.exec(readFileSync('supabase/migrations/'+file+'.sql','utf8'))
   }
   await db.exec(`insert into tenants values ('${workspace}');insert into crm_fake.numbers(tenant_id,phone) values ('${workspace}','${phone}')`)
   await enqueue()
   for(let i=1;i<=5;i++){
     const {job,token}=await claim()
     assert.equal(await apply('renew',job,randomUUID()),false)
     assert.equal(await apply('renew',job,token),true)
     assert.equal(await apply('fail_job',job,token),true)
     assert.equal(await apply('fail_job',job,token),false)
     assert.equal(await claim(),undefined)
     await db.exec("update crm_fake.jobs set retry_at=now()-interval '1 second'")
   }
   assert.equal(await claim(),undefined)
   await enqueue()
   const last=await claim()
   await db.query("update crm_fake.jobs set attempts=5,leased_until=now()-interval '1 second' where inbound_id=$1",[last.job])
   assert.equal(await apply('renew',last.job,last.token),false)
   assert.equal(await claim(),undefined)
   assert.deepEqual((await db.query('select failure,attempts from crm_fake.jobs where failed_at is not null order by failure')).rows,
     [{failure:'lease_expired',attempts:5},{failure:'processing_error',attempts:5}])
   await enqueue()
   assert.ok(await claim())
 }finally{await db.close()}
})
test('worker isolates a processing error and reports quarantined opt-outs',async()=>{
 const db=new PGlite()
 try{
   const workspace=randomUUID(),phone=randomUUID()
   await db.exec('create role anon;create role authenticated;create table tenants(id uuid primary key)')
   await db.exec(readFileSync('supabase/migrations/008_fake_ingest.sql','utf8'))
   const {drainInbound}=await import('../server/drain.ts')
   await drainInbound(db)
   await db.query('insert into tenants values ($1)',[workspace])
   await db.query('insert into crm_fake.numbers(tenant_id,phone) values ($1,$2)',[workspace,phone])
   for(const kind of ['opt_out','text'])await db.query("select crm_fake.ingest($1,gen_random_uuid(),gen_random_uuid(),$2,'Test',now())",[phone,kind])
   await db.exec("update crm_fake.jobs set attempts=4 where priority=0;alter table crm_fake.threads add constraint synthetic_failure check(not opted_out)")
   const result=await drainInbound(db)
   assert.equal(result.processed,1)
   assert.equal(result.errors,1)
   assert.equal(Number(result.failed_opt_outs),1)
   assert.equal(Number(result.pending),0)
 }finally{await db.close()}
})
