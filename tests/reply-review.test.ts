import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {dispatchReplies} from '../server/fake-provider.ts'

type Page={items:{id:string,at:string,state:string|null}[],more:boolean,can_settle:boolean}
const {owner,manager,agent,analyst}=people
test('older messages load page by page without gaps or repeats',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
 const thread=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w])
 // Many share one timestamp, so the ID has to break ties.
 await db.query(`with added as (insert into crm_fake.inbound(tenant_id,phone,external_id,contact,kind,body,occurred_at)
   select h.tenant_id,h.phone,gen_random_uuid(),h.contact,'text','Old '||n,now()-make_interval(hours=>1+n/40) from crm_fake.threads h,generate_series(1,120) n where h.id=$1 returning tenant_id,id)
   insert into crm_fake.messages(tenant_id,thread_id,inbound_id) select tenant_id,$1,id from added`,[thread])
 const all:string[]=[];let page=await call<Page>(agent,'demo_thread($1,$2)',[w,thread]);const sizes=[page.items.length]
 all.unshift(...page.items.map(i=>i.id))
 while(page.more){
   page=await call<Page>(agent,'demo_thread($1,$2,$3,$4)',[w,thread,page.items[0].at,page.items[0].id])
   sizes.push(page.items.length);all.unshift(...page.items.map(i=>i.id))
 }
 assert.deepEqual(sizes,[50,50,21]);assert.equal(new Set(all).size,121)
 await assert.rejects(call(analyst,'demo_thread($1,$2,now(),$3)',[w,thread,randomUUID()]),{code:'42501'})
 await assert.rejects(call(agent,'demo_thread($1,$2,now(),null)',[w,thread]),{code:'22023'})
 }finally{await db.close()}
})
test('an unconfirmed reply is settled once, by an owner or manager, without sending again',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
 const find=(name:string)=>call<string>(owner,'(select thread_id from demo_inbox($1) where lead_name=$2)',[w,name])
 const mira=await find('Mira Example'),arjun=await find('Arjun Example')
 const one=randomUUID(),two=randomUUID(),sent=randomUUID(),lost=randomUUID()
 const settle=(who:string,reply:string,yes:boolean|null,thread=mira)=>call(who,'settle_reply($1,$2,$3,$4)',[w,thread,reply,yes])
 const state=async(id:string)=>(await db.query<{state:string}>('select state from crm_fake.outbound_intents where id=$1',[id])).rows[0].state
 const units=async()=>(await db.query<{r:number,c:number}>("select sum(reserved)::int r,sum(committed)::int c from crm_fake.quota_windows where resource='outbound' and tenant_id=$1",[w])).rows[0]
 for(const [id,body] of [[one,'/timeout'],[two,'/timeout'],[sent,'Hello']]){await call(agent,'demo_reply($1,$2,$3,$4)',[w,mira,id,body]);await dispatchReplies(db as never)}
 assert.deepEqual(await Promise.all([one,two,sent].map(state)),['unknown','unknown','sent']);assert.deepEqual(await units(),{r:2,c:1})
 assert.equal((await call<Page>(agent,'demo_thread($1,$2)',[w,mira])).can_settle,false);assert.equal((await call<Page>(manager,'demo_thread($1,$2)',[w,mira])).can_settle,true)
 for(const who of [agent,analyst])await assert.rejects(settle(who,one,true),{code:'42501'})
 await assert.rejects(settle(owner,one,true,arjun),{code:'42501'});await assert.rejects(settle(owner,one,null),{code:'22023'})
 await assert.rejects(settle(owner,sent,false),{code:'P0001'})
 await settle(manager,one,true);await settle(manager,one,true);await settle(owner,two,false)
 await assert.rejects(settle(owner,one,false),{code:'P0001'})
 // Sent counts towards the limit, not sent gives the unit back, and nothing goes out again.
 assert.deepEqual(await units(),{r:0,c:2});assert.deepEqual((await dispatchReplies(db as never)).outcomes,{})
 assert.deepEqual(await Promise.all([one,two].map(state)),['sent','cancelled'])
 assert.equal((await db.query("select 1 from public.access_history where event like 'unconfirmed reply%'")).rows.length,2)
 // When the provider has already answered, its result decides.
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,mira,lost,'/lost']);await dispatchReplies(db as never)
 await assert.rejects(settle(owner,lost,false),{code:'P0001'});await dispatchReplies(db as never);assert.equal(await state(lost),'sent')
 }finally{await db.close()}
})
