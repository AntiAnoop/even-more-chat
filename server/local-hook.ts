import {demoReply} from './reply-demo.ts'
import {drainInbound} from './drain.ts'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync,mkdirSync} from 'node:fs'
import {createHmac,randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {hookServer} from './hook-http.ts'
import {commitInbound} from './fake-hook.ts'

const tenant='10000000-0000-4000-8000-000000000001'
const phone='10000000-0000-4000-8000-000000000002'
const key=randomBytes(32)
let db:PGlite|undefined
const server=hookServer(key,async m=>{
 if(!db)throw Error('Not ready')
 return commitInbound(db,m)
})
// Bind first to prevent two local processes opening the same data directory.
server.listen(4782,'127.0.0.1')
await once(server,'listening')
try{
 mkdirSync('local-data',{recursive:true})
 db=new PGlite('local-data/fake-messages')
 const exists=await db.query<{relation:string|null}>("select to_regclass('crm_fake.inbound') as relation")
 if(!exists.rows[0].relation){
   const migration=readFileSync('supabase/migrations/008_fake_ingest.sql','utf8')
   await db.exec(`begin; create role anon; create role authenticated;
     create table public.tenants(id uuid primary key);
     ${migration}
     insert into public.tenants values ('${tenant}');
     insert into crm_fake.numbers(tenant_id,phone) values ('${tenant}','${phone}');
     commit;`)
 }
 if(process.argv.includes('--reply')){
   await drainInbound(db)
   console.log('Synthetic reply',await demoReply(db,tenant))
 }else if(process.argv.includes('--drain')){
   console.log('Synthetic inbound batch',await drainInbound(db))
 }else{
 const raw=Buffer.from(JSON.stringify({phone,event:randomUUID(),contact:randomUUID(),kind:'text',body:'Synthetic enquiry',occurredAt:new Date().toISOString()}))
 const signature='sha256='+createHmac('sha256',key).update(raw).digest('hex')
 for(let i=0;i<10;i++){
   const response=await fetch('http://127.0.0.1:4782/v1/fake/inbound',{method:'POST',headers:{'Content-Type':'application/json','X-Fake-Signature':signature},body:raw,redirect:'error'})
   if(!response.ok)throw Error('Synthetic ingestion failed')
   await response.text()
 }
 const counts=await db.query('select (select count(*) from crm_fake.inbound) as events,count(*) as jobs from crm_fake.jobs')
 console.log('Synthetic loopback fixture replayed ten times. Cumulative database counts',counts.rows[0])
 }
}finally{
 server.close()
 await once(server,'close')
 await db?.close()
 key.fill(0)
}