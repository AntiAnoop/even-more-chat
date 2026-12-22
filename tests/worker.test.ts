import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

type Claim={workspace:string,job:string,token:string}
test('opt-out priority, lease theft prevention, crash recovery, rollback and late text',async()=>{
 const db=new PGlite()
 const workspace=randomUUID(),phone=randomUUID(),contact=randomUUID()
 const claim=async()=> (await db.query<Claim>('select * from crm_fake.claim_next()')).rows[0]
 const finish=async(c:Claim)=>(await db.query<{ok:boolean}>('select crm_fake.finish($1,$2,$3) ok',[c.workspace,c.job,c.token])).rows[0].ok
 try{
   await db.exec(`create role anon;create role authenticated;create table tenants(id uuid primary key);
   ${readFileSync('supabase/migrations/008_fake_ingest.sql','utf8')}
   ${readFileSync('supabase/migrations/009_fake_worker.sql','utf8')}
   insert into tenants values ('${workspace}');
   insert into crm_fake.numbers(tenant_id,phone) values ('${workspace}','${phone}');
   select crm_fake.ingest('${phone}',gen_random_uuid(),'${contact}','text','Test','2025-01-01Z');
   select crm_fake.ingest('${phone}',gen_random_uuid(),'${contact}','opt_out','STOP','2025-01-03Z');`)
   const first=await claim()
   assert.deepEqual((await db.query('select kind from crm_fake.inbound where id=$1',[first.job])).rows,[{kind:'opt_out'}])
   assert.equal(await finish({...first,workspace:randomUUID()}),false)
   const late=await claim()
   assert.notEqual(late.job,first.job)
   assert.equal(await claim(),undefined)
   await db.query("update crm_fake.jobs set leased_until=now()-interval '1 second' where inbound_id=$1",[first.job])
   assert.equal(await finish(first),false)
   const recovered=await claim()
   assert.equal(recovered.job,first.job)
   assert.notEqual(recovered.token,first.token)
   assert.equal(await finish(first),false)
   await db.exec('alter table crm_fake.messages add constraint synthetic_fault check(false) not valid')
   await assert.rejects(finish(recovered),{code:'23514'})
   assert.deepEqual((await db.query('select id from crm_fake.threads')).rows,[])
   await db.exec('alter table crm_fake.messages drop constraint synthetic_fault')
   assert.equal(await finish(recovered),true)
   assert.equal(await finish(recovered),false)
   assert.equal(await finish(late),true)
   assert.deepEqual((await db.query("select opted_out,last_inbound='2025-01-03Z'::timestamptz as latest from crm_fake.threads")).rows,[{opted_out:true,latest:true}])
   assert.equal((await db.query('select * from crm_fake.messages')).rows.length,2)
   assert.equal(await claim(),undefined)
   await db.exec('set role authenticated')
   await assert.rejects(claim(),{code:'42501'})
 }finally{await db.close()}
})