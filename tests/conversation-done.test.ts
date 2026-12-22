import test from 'node:test'
import assert from 'node:assert/strict'
import {demoDatabase,people} from '../server/demo.ts'

type Row={thread_id:string,last_inbound:string,done:boolean}
test('done conversations reopen on a new message, and unread messages are never marked done',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner,manager,agent,analyst}=people
 const get=(who=owner,name='Sana Example')=>call<Row>(who,"(select to_jsonb(i) from demo_inbox($1) i where lead_name=$2)",[w,name])
 const mark=(who:string,row:Row,done=true)=>call(who,'finish_conversation($1,$2,$3,$4)',[w,row.thread_id,row.last_inbound,done])
 const waiting=async()=>(await call<{unanswered:number}>(owner,'workspace_report($1,30)',[w])).unanswered
 const message=async(kind:string,when:string)=>{
   await db.query(`select crm_fake.ingest(h.phone,gen_random_uuid(),h.contact,$1,'More',${when}) from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name='Sana Example'`,[kind])
   await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()')
 }
 try{
 const row=await get(),before=await waiting();assert.equal(row.done,false)
 await assert.rejects(mark(analyst,row),{code:'42501'})
 await mark(agent,row);await mark(manager,row)
 assert.equal((await get()).done,true);assert.equal(await waiting(),before-1)
 // Open conversations come first, even when the done one is newer.
 const order=await call<boolean[]>(owner,'(select array_agg(done) from demo_inbox($1))',[w]);assert.equal(order.at(-1),true)
 await mark(agent,row,false);assert.equal((await get()).done,false);await mark(agent,row)
 // A late message that is older than the latest one still reopens it.
 await message('text',"now()-interval '1 day'");assert.equal((await get()).done,false)
 const seen=await get();await message('text','now()')
 await assert.rejects(mark(agent,seen),{code:'P0001'});assert.equal((await get()).done,false)
 // An agent who loses the lead can no longer change its conversation.
 const lead=(await db.query<{id:string,version:number}>("select id,version from public.leads where name='Sana Example'")).rows[0]
 await call(owner,'assign_lead($1,$2,$3,null)',[w,lead.id,lead.version])
 await assert.rejects(mark(agent,await get()),{code:'42501'})
 }finally{await db.close()}
})
