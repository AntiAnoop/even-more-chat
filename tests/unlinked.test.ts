import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'

type Exported={conversation_notes:{text:string}[],files:{name:string,size:number}[],thread_id:string,opted_out:boolean,messages:{direction:string,text:string}[]}
test('unlinked export is audited, paginated and owner-only across workspaces',async()=>{
 const {db,call,workspace:w,ids}=await demoDatabase()
 const {owner,agent,manager,analyst}=people
 const page=(who:string,workspace:string,after:string|null=null)=>call<Exported[]>(who,'export_unlinked_chats($1,$2)',[workspace,after])
 try{
   const other=await call<string>(owner,'create_workspace($1)',['Second practice'])
   const line=randomUUID()
   await db.query('insert into crm_fake.numbers(tenant_id,phone) values($1,$2)',[other,line])
   await db.query("select crm_fake.ingest($1,gen_random_uuid(),gen_random_uuid(),'text','Private example',now()) from generate_series(1,21)",[line])
   await simulatorRound(db)
   for(const who of [agent,manager,analyst]){
     await assert.rejects(page(who,w),{code:'42501'})
     await assert.rejects(page(who,other,randomUUID()),{code:'42501'})
   }
   assert.deepEqual(await page(owner,w),[])
   const first=await page(owner,other)
   assert.equal(first.length,20)
   const last=await page(owner,other,first[19].thread_id)
   assert.equal(last.length,1)
   const all=first.concat(last)
   assert.equal(new Set(all.map(r=>r.thread_id)).size,21)
   assert.ok(all.every(r=>r.messages.length===1&&r.messages[0].text==='Private example'))
   assert.deepEqual(await page(owner,other,last[0].thread_id),[])
   const log=await db.query<{n:number}>("select count(*) as n from public.access_history where tenant_id=$1 and event='unlinked chats exported'",[other])
   assert.equal(log.rows[0].n,1)
   assert.equal(await call(owner,'demo_reply($1,$2,$3,$4)',[other,first[0].thread_id,randomUUID(),'Example response']),'queued')
   await db.query("select crm_fake.ingest(phone,gen_random_uuid(),contact,'opt_out','STOP',now()) from crm_fake.threads where tenant_id=$1 and id=$2",[other,first[0].thread_id])
   const args=[other,first[0].thread_id,ids[owner]]
   await db.query("insert into crm_fake.thread_notes(tenant_id,id,thread_id,author,body) values($1,gen_random_uuid(),$2,$3,'Team only'),($1,gen_random_uuid(),$2,$3,null)",args)
   await db.query("insert into crm_fake.chat_files(tenant_id,id,thread_id,type,name,bytes) values($1,gen_random_uuid(),$2,'application/pdf','Practice.pdf',decode('010203','hex'))",args.slice(0,2))
   const refreshed=(await page(owner,other))[0]
   assert.equal(refreshed.opted_out,true)
   assert.deepEqual(refreshed.conversation_notes.map(n=>n.text),['Team only'])
   assert.equal(refreshed.files[0].name,'Practice.pdf')
   assert.equal(refreshed.files[0].size,3)
   assert.equal('bytes' in refreshed.files[0],false)
   assert.equal(JSON.stringify(refreshed).includes(ids[owner]),false)
   await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal','aal1')$$")
   await assert.rejects(page(owner,other),{code:'42501'})
   assert.ok(refreshed.messages.some(m=>m.direction==='out'&&m.text==='Example response'))
 }finally{await db.close()}
})
