import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

type Row={thread_id:string,lead_id:string,unread:number,preview:string,mine:boolean,state:string|null}
test('unread counts belong to one person, and the list shows the latest message from either side',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,agent,analyst}=people
 const get=(who:string)=>call<Row>(who,"(select to_jsonb(i) from demo_inbox($1) i where lead_name='Mira Example')",[w])
 const message=async(body:string,when='now()')=>{
   await db.query(`select crm_fake.ingest(h.phone,gen_random_uuid(),h.contact,'text',$1,${when}) from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name='Mira Example'`,[body])
   await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()')
 }
 try{
 const first=await get(agent);assert.ok(first.unread>0);assert.ok(first.lead_id);assert.equal(first.mine,false)
 await call(agent,'mark_seen($1,$2)',[w,first.thread_id])
 assert.equal((await get(agent)).unread,0);assert.equal((await get(owner)).unread,first.unread)
 // A message that arrives late is still new to the reader.
 await message('New question');await message('Late one',"now()-interval '3 hours'")
 const next=await get(agent);assert.equal(next.unread,2);assert.equal(next.preview,'New question')
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,first.thread_id,randomUUID(),'Our answer'])
 const mine=await get(agent);assert.deepEqual([mine.preview,mine.mine,mine.state],['Our answer',true,'queued'])
 await assert.rejects(call(analyst,'mark_seen($1,$2)',[w,first.thread_id]),{code:'42501'})
 await assert.rejects(call(agent,'mark_seen($1,$2)',[randomUUID(),first.thread_id]),{code:'42501'})
 // Losing the lead ends access to its conversation.
 const lead=(await db.query<{id:string,version:number}>("select id,version from public.leads where name='Mira Example'")).rows[0]
 await call(owner,'assign_lead($1,$2,$3,null)',[w,lead.id,lead.version])
 await assert.rejects(call(agent,'mark_seen($1,$2)',[w,first.thread_id]),{code:'42501'})
 }finally{await db.close()}
})
type List={any:boolean,unread:number,more:boolean,chats:Row[],chosen:Row|null,found:string|null}
test('every conversation can be reached by paging and search, only within your own scope',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,agent,analyst}=people
 const list=(who:string,show='open',words='',amount=50,chosen:string|null=null,person:string|null=null)=>call<List>(who,'chat_list($1,$2,$3,$4,$5,$6)',[w,show,words,amount,chosen,person])
 try{
 const all=await list(owner),old=await call<Row[]>(owner,"(select jsonb_agg(to_jsonb(i) order by last_at desc,thread_id) from demo_inbox($1) i where not done)",[w])
 assert.deepEqual(all.chats,old);assert.equal(all.more,false)
 const mira=all.chats.find(c=>c.preview.includes('BBA'))!,last=all.chats.at(-1)!
 const two=await list(owner,'open','',2,last.thread_id,last.lead_id)
 assert.deepEqual([two.chats.length,two.more,two.chosen!.thread_id,two.found],[2,true,last.thread_id,last.thread_id])
 // Older messages are searched too, not only the preview. Wildcards are plain characters.
 await call(owner,'demo_reply($1,$2,$3,$4)',[w,mira.thread_id,randomUUID(),'Hostel costs 100% extra'])
 await call(owner,'demo_reply($1,$2,$3,$4)',[w,mira.thread_id,randomUUID(),'Bye'])
 for(const words of ['MIRA','hostel','100% e'])assert.deepEqual((await list(owner,'open',words)).chats.map(c=>c.thread_id),[mira.thread_id],words)
 assert.equal((await list(owner,'open','h_stel')).chats.length,0)
 await db.query("update public.leads set phone='+919800000077' where id=$1",[mira.lead_id]);assert.deepEqual((await list(owner,'open','98000 00077')).chats.map(c=>c.thread_id),[mira.thread_id])
 // Unread and done.
 assert.equal((await list(owner,'unread')).chats.length,all.unread);await call(owner,'mark_seen($1,$2)',[w,mira.thread_id]);assert.equal((await list(owner)).unread,all.unread-1)
 const seen=(await call<{last_inbound:string}>(owner,'(select to_jsonb(i) from demo_inbox($1) i where thread_id=$2)',[w,mira.thread_id])).last_inbound
 await call(owner,'finish_conversation($1,$2,$3,true)',[w,mira.thread_id,seen]);assert.deepEqual((await list(owner,'done')).chats.map(c=>c.thread_id),[mira.thread_id]);assert.ok(!(await list(owner)).chats.some(c=>c.thread_id===mira.thread_id))
 // An agent finds nothing outside their own leads, by any route.
 const other=(await db.query<{id:string,version:number}>('select id,version from public.leads where id=$1',[mira.lead_id])).rows[0];await call(owner,'assign_lead($1,$2,$3,null)',[w,other.id,other.version])
 const hidden=await list(agent,'done','hostel',50,mira.thread_id,mira.lead_id);assert.deepEqual([hidden.chats,hidden.chosen,hidden.found],[[],null,null])
 await assert.rejects(list(analyst),{code:'42501'});await assert.rejects(call(owner,"chat_list($1,'open','',50,null,null)",[randomUUID()]),{code:'42501'})
 for(const bad of [['x','',50],['open','',501],['open','a'.repeat(101),50]] as [string,string,number][])await assert.rejects(list(owner,...bad),{code:'22023'})
 }finally{await db.close()}
})
