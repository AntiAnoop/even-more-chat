import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {dispatchReplies,simulateReply} from '../server/fake-provider.ts'
import {simulatorRound} from '../server/automation.ts'

type Item={id:string,body:string,state:string|null,progress:string|null}
const {owner,manager,agent,analyst}=people
test('delivery reports only move forward and prove an unconfirmed reply',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
 const {rows:[{id:thread}]}=await db.query<{id:string}>("select h.id from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name='Mira Example'")
 const reply=async(body:string)=>{const id=randomUUID();assert.equal(await call(agent,'demo_reply($1,$2,$3,$4)',[w,thread,id,body]),'queued');return id}
 const report=async(id:string,result:string,token?:string)=>{const a=token??(await db.query<{attempt:string}>('select attempt from crm_fake.outbound_intents where id=$1',[id])).rows[0].attempt
   return (await db.query<{v:string}>("select crm_fake.record_progress('message',$1,$2,$3,$4,now()) v",[w,id,a,result])).rows[0].v}
 const seen=async(id:string)=>{const i=(await call<{items:Item[]}>(agent,'demo_thread($1,$2)',[w,thread])).items.find(x=>x.id===id)!;return [i.state,i.progress]}
 const one=await reply('First');assert.equal(await report(one,'read',randomUUID()),'stale');await dispatchReplies(db);assert.deepEqual(await seen(one),['sent',null])
 assert.equal(await report(one,'read',randomUUID()),'stale');assert.deepEqual(await seen(one),['sent',null])
 // Read can arrive without delivered, and late ones never move it back.
 assert.equal(await report(one,'read'),'read');for(const late of ['delivered','failed','read'])assert.equal(await report(one,late),'kept');assert.deepEqual(await seen(one),['sent','read'])
 const two=await reply('Second');assert.equal(await simulateReply(db,w,two,'timeout'),'unknown');assert.equal(await report(two,'delivered'),'delivered');assert.deepEqual(await seen(two),['sent','delivered'])
 const held=async()=>(await db.query<{n:number}>("select count(*)::int n from crm_fake.reservations where tenant_id=$1 and state in ('reserved','unknown')",[w])).rows[0].n
 assert.equal(await held(),0)
 const three=await reply('/reject');await dispatchReplies(db);assert.equal(await report(three,'delivered'),'conflict')
 // The simulator walks a message through each step, and the chat list agrees.
 const four=await reply('/unread'),five=await reply('/fail'),six=await reply('Last')
 for(let i=0;i<8;i++)await simulatorRound(db)
 assert.deepEqual([await seen(four),await seen(five),await seen(six)],[['sent','delivered'],['sent','failed'],['sent','read']])
 const row=(await db.query<{v:unknown}>("select set_config('app.uid',(select id::text from auth.users where email=$1),false) v",[agent])).rows.length&&(await db.query<{progress:string}>('select progress from public.demo_inbox($1) where thread_id=$2',[w,thread])).rows[0]
 assert.deepEqual(row,{progress:'read'})
 await assert.rejects(call(agent,"crm_fake.record_progress('message',$1,$2,$2,'read',now())",[w,one]),{code:'42501'})
 }finally{await db.close()}
})
test('only the owner settles unconfirmed campaign messages, and nothing is sent',async()=>{
 const {db,call,ids,workspace:w}=await demoDatabase()
 try{
 const lead=randomUUID();await call(owner,"capture_lead($1,$2,'Uma Example','+919811119999',null,null)",[w,lead])
 const template=(await db.query<{id:string}>("insert into public.templates(tenant_id,id,name,language,category,body,state,created_by) values($1,gen_random_uuid(),'open_day','en','marketing','Hello','approved',$2) returning id",[w,ids[owner]])).rows[0].id
 const campaign=(await db.query<{id:string}>("insert into public.campaigns(tenant_id,id,name,template_id,state,scheduled_at,created_by) values($1,gen_random_uuid(),'Open day',$2,'running',now(),$3) returning id",[w,template,ids[owner]])).rows[0].id
 const held=async(phone:string)=>{const id=randomUUID(),attempt=randomUUID();await db.query("select crm_fake.reserve($1,'outbound',$2,1)",[w,id]);await db.query("insert into crm_fake.recipients(tenant_id,id,campaign_id,lead_id,phone,body,position,state,attempt,started_at) values($1,$2,$3,$4,$5,'Hello',1,'sending',$6,now())",[w,id,campaign,lead,phone,attempt])
   await db.query("select crm_fake.finish_recipient($1,$2,$3,'unknown')",[w,id,attempt]);return id}
 const a=await held('+919811119999'),b=await held('+919811129999')
 assert.deepEqual((await call<{id:string,person:string,source:string}[]>(owner,'list_unconfirmed($1)',[w])).map(x=>[x.person,x.source]),[['Uma Example','Open day'],['Uma Example','Open day']])
 for(const who of [manager,agent,analyst]){await assert.rejects(call(who,'list_unconfirmed($1)',[w]),{code:'42501'});await assert.rejects(call(who,"settle_unconfirmed($1,'campaign',$2,true)",[w,a]),{code:'42501'})}
 await call(owner,"settle_unconfirmed($1,'campaign',$2,true)",[w,a]);await call(owner,"settle_unconfirmed($1,'campaign',$2,true)",[w,a]);await assert.rejects(call(owner,"settle_unconfirmed($1,'campaign',$2,false)",[w,a]),{code:'P0001'})
 await call(owner,"settle_unconfirmed($1,'campaign',$2,false)",[w,b]);await assert.rejects(call(owner,"settle_unconfirmed($1,'campaign',$2,true)",[w,randomUUID()]),{code:'42501'})
 assert.deepEqual((await db.query('select state from crm_fake.recipients order by phone')).rows,[{state:'sent'},{state:'rejected'}])
 assert.deepEqual((await db.query("select state from crm_fake.reservations where event_id=any($1) order by state",[[a,b]])).rows,[{state:'released'},{state:'settled'}])
 assert.deepEqual(await call(owner,'list_unconfirmed($1)',[w]),[])
 }finally{await db.close()}
})
test('a chat holds at most 500 team notes',async()=>{
 const {db,call,ids,workspace:w}=await demoDatabase()
 try{
 const {rows:[{id:thread}]}=await db.query<{id:string}>("select h.id from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name='Mira Example'")
 await db.query("insert into crm_fake.thread_notes(tenant_id,id,thread_id,author,body) select $1,gen_random_uuid(),$2,$3,'Note' from generate_series(1,499)",[w,thread,ids[owner]])
 const add=(id:string)=>call(owner,"add_conversation_note($1,$2,$3,'Another')",[w,thread,id]),last=randomUUID()
 await add(last);await add(last);await assert.rejects(add(randomUUID()),{code:'54000'})
 }finally{await db.close()}
})
