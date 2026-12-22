import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'

test('100 requests against ten units, duplicate reservations and ambiguous outcomes',async()=>{
 const db=new PGlite()
 const w=randomUUID(),b=randomUUID()
 const ids=Array.from({length:100},()=>randomUUID())
 const reserve=async(id:string,workspace:string=w,n=1)=>(await db.query<{v:string}>("select crm_fake.reserve($1,'outbound',$2,$3) v",[workspace,id,n])).rows[0].v
 const resolve=async(id:string,state:string)=>(await db.query<{v:string}>("select crm_fake.resolve_capacity($1,'outbound',$2,$3) v",[w,id,state])).rows[0].v
 try{
   await db.exec('create role anon;create role authenticated;create schema crm_fake;create table tenants(id uuid primary key)')
   await db.exec(readFileSync('supabase/migrations/012_capacity.sql','utf8'))
   await db.query('insert into tenants values($1),($2)',[w,b])
   assert.equal(await reserve(ids[0]),'disabled')
   await db.exec("insert into crm_fake.capacity_policy values('outbound',now(),12,10)")
   const results=await Promise.all(ids.map(id=>reserve(id)))
   assert.equal(results.filter(x=>x==='reserved').length,10)
   assert.equal(results.filter(x=>x==='tenant_limit').length,90)
   const [first,second]=ids.filter((_,i)=>results[i]==='reserved')
   assert.equal(await reserve(first),'reserved')
   assert.equal(await reserve(first,w,2),'conflict')
   assert.equal(await resolve(first,'unknown'),'unknown')
   assert.equal(await reserve(first),'unknown')
   assert.equal(await reserve(randomUUID()),'tenant_limit')
   assert.equal(await reserve(first,b,2),'reserved')
   assert.equal(await reserve(randomUUID(),b),'global_limit')
   assert.equal(await resolve(first,'settled'),'settled')
   assert.equal(await resolve(first,'settled'),'settled')
   assert.equal(await resolve(first,'released'),'conflict')
   assert.equal(await resolve(second,'released'),'released')
   assert.equal(await resolve(second,'released'),'released')
   assert.equal(await reserve(second),'released')
   assert.deepEqual((await db.query('select committed,reserved from crm_fake.quota_windows where tenant_id is null')).rows,[{committed:1,reserved:10}])
   await db.exec('begin isolation level repeatable read')
   await assert.rejects(reserve(randomUUID()),/capacity_requires_read_committed/)
   await db.exec('rollback')
   await db.exec('set role authenticated')
   await assert.rejects(reserve(randomUUID()),{code:'42501'})
 }finally{await db.close()}
})
