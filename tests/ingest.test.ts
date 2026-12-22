import {PGlite} from '@electric-sql/pglite'
import {randomUUID,createHmac,randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {receiveFake,commitInbound,type Inbound,maxBytes} from '../server/fake-hook.ts'

test('signed inbound replay, conflict, opt-out priority, isolation and rollback',async()=>{
 const db=new PGlite()
 try{
 const [tenant,phone,other,second]=Array.from({length:4},()=>randomUUID())
 await db.exec(`create role anon;create role authenticated;create table tenants(id uuid primary key);
 ${readFileSync('supabase/migrations/008_fake_ingest.sql','utf8')}
 insert into tenants values ('${tenant}'),('${other}');
 insert into crm_fake.numbers(tenant_id,phone) values ('${tenant}','${phone}'),('${other}','${second}');`)
 const key=randomBytes(32)
 const event:Inbound={event:randomUUID(),phone,contact:randomUUID(),kind:'text',body:'Test',occurredAt:'2026-01-01T00:00:00Z'}
 const sign=(b:Buffer)=>'sha256='+createHmac('sha256',key).update(b).digest('hex')
 const send=(e:object)=>{
   const b=Buffer.from(JSON.stringify(e))
   return receiveFake(b,sign(b),key,m=>commitInbound(db,m))
 }
 const noCommit=async()=>{throw Error('unexpected commit')}
 assert.equal(await receiveFake(Buffer.alloc(maxBytes+1),undefined,key,noCommit),413)
 assert.equal(await receiveFake(Buffer.from('bad'),sign(Buffer.from('other')),key,noCommit),401)
 assert.equal(await send({...event,tenant_id:other}),422)
 assert.equal(await send({...event,phone:randomUUID()}),404)
 assert.deepEqual(await Promise.all(Array.from({length:10},()=>send(event))),Array(10).fill(200))
 assert.equal(await send({...event,body:'Changed'}),409)
 assert.equal(await send({...event,phone:second,kind:'opt_out'}),200)
 assert.deepEqual((await db.query('select tenant_id,priority from crm_fake.jobs order by priority')).rows,
   [{tenant_id:other,priority:0},{tenant_id:tenant,priority:1}])
 await db.exec('alter table crm_fake.jobs add constraint test_failure check (false) not valid')
 const next={...event,event:randomUUID()}
 assert.equal(await send(next),503)
 assert.equal((await db.query('select id from crm_fake.inbound')).rows.length,2)
 await db.exec('alter table crm_fake.jobs drop constraint test_failure')
 assert.equal(await send(next),200)
 await db.exec('set role authenticated')
 await assert.rejects(db.exec('select * from crm_fake.inbound'),{code:'42501'})
 }finally{await db.close()}
})