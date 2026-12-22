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
