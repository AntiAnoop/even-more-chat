import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {offerList} from '../shared/offer.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,manager,agent,analyst}=people,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'},day=(n:number)=>addDays(dayIn('Asia/Kolkata'),n)
async function using(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<void>){const d=await setup();try{await work(d)}finally{await d.db.close()}}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'offers',shown}])]);await show(true)
 const thread=(await db.query<{id:string}>("select t.id from crm_fake.threads t join public.leads l on l.id=t.lead_id where l.name='Mira Example' and t.tenant_id=$1",[w])).rows[0].id
 const save=(who:string,id:string,o:{expected?:number|null,title?:string,details?:string,from?:string|null,to?:string|null,project?:string|null}={})=>call(who,'save_offer($1,$2,$3,$4,$5,$6,$7,$8)',[w,id,o.expected??null,o.title??'New Year offer',o.details??'Free kitchen ₹0\nनया साल 🎉',o.from===undefined?day(0):o.from,o.to===undefined?day(5):o.to,o.project??null])
 const list=async(who=owner)=>offerList.parse(await call(who,'list_offers($1)',[w])).offers,send=(who:string,offer:string,request=randomUUID())=>call<string>(who,'send_offer($1,$2,$3,$4)',[w,thread,request,offer])
 return {...d,w,thread,save,list,send,show}
}
test('an offer is sent only between its days, once for each request',()=>using(async({db,w,save,list,send,call,show})=>{
 const live=randomUUID(),soon=randomUUID(),request=randomUUID();await save(manager,live);await save(manager,live);await save(owner,soon,{title:'Later',from:day(1)});assert.deepEqual((await list(agent)).map(o=>o.state),['live','soon'])
 for(let i=0;i<2;i++)assert.equal(await send(agent,live,request),'queued');const sent=(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows;assert.equal(sent.length,1);assert.match(sent[0].body,/^New Year offer\nFree kitchen ₹0\nनया साल 🎉\nLast date: \d+ \w+ \d{4}$/)
 await assert.rejects(send(agent,soon),stale)
 // Its last day passes. The same tap repeated still gives the old answer, a new one is refused.
 await db.query("update crm_fake.offers set starts_on='2026-01-01',ends_on=$2 where id=$1",[live,day(-1)]);assert.equal((await list()).find(o=>o.id===live)!.state,'over');await assert.rejects(send(agent,live),stale);assert.equal(await send(agent,live,request),'queued')
 await db.query('update crm_fake.offers set ends_on=$2 where id=$1',[live,day(0)]);assert.equal(await send(agent,live),'queued')
 await call(owner,'stop_offer($1,$2,0)',[w,live]);await assert.rejects(send(agent,live),stale)
 // Used again with new dates, then removed for good. A hidden section sends nothing.
 await save(owner,live,{expected:1});assert.equal(await send(agent,live),'queued');await show(false);await assert.rejects(send(agent,live),stale);await assert.rejects(save(owner,randomUUID()),{code:'SC001'});await show(true)
 await call(owner,'stop_offer($1,$2,2)',[w,live]);await call(owner,'stop_offer($1,$2,3)',[w,live]);assert.deepEqual((await list()).map(o=>o.id),[soon])
}))
test('only owners and managers write offers, others in the team read, and strangers see nothing',()=>using(async({w,save,list,send,call})=>{
 const id=randomUUID();await save(owner,id);for(const who of [agent,analyst,applicants.sunrise]){await assert.rejects(save(who,randomUUID()),denied);await assert.rejects(call(who,'stop_offer($1,$2,0)',[w,id]),denied)}
 for(const who of [analyst,applicants.sunrise]){await assert.rejects(list(who),denied);await assert.rejects(send(who,id),denied)}assert.equal((await list(agent)).length,1)
 await save(owner,id,{expected:0,title:'Changed'});await assert.rejects(save(manager,id,{expected:0}),stale);await assert.rejects(save(manager,id),stale);await assert.rejects(call(manager,'stop_offer($1,$2,0)',[w,id]),stale)
}))
test('wrong words and dates are refused, and a removed project leaves the offer',()=>using(async({db,w,save,list,call})=>{
 for(const wrong of [{title:' '},{title:'x'.repeat(81)},{title:'a\nb'},{details:'x'.repeat(601)},{details:'a\u0007b'},{from:null},{to:null},{from:day(3),to:day(2)},{from:day(-9),to:day(-1)},{to:'2101-01-01'}])await assert.rejects(save(owner,randomUUID(),wrong),bad,JSON.stringify(wrong))
 await assert.rejects(save(owner,randomUUID(),{project:randomUUID()}),stale)
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'properties',shown:true},{key:'offers',shown:true}])])
 const project=randomUUID(),id=randomUUID();await call(owner,"save_project($1,$2,null,'Green Park',null,null,null,null,null)",[w,project]);await save(owner,id,{project});assert.equal((await list())[0].project_name,'Green Park')
 await call(owner,'remove_item($1,$2,0)',[w,project]);assert.equal((await list())[0].project,null);assert.equal((await call<{offers:number}>(owner,'section_use($1)',[w])).offers,1);assert.equal((await db.query('select 1 from crm_fake.offers')).rows.length,1)
}))
