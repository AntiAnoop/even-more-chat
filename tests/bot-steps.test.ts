import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const flow=(trigger:object,...steps:object[])=>({trigger,steps})
async function setup(){
 const d=await demoDatabase(),{call,workspace:w}=d,{owner}=people
 const save=async(graph:object,who:string=owner)=>{const id=randomUUID();await call(who,'save_workflow($1,$2,null,$3,$4)',[w,id,'Flow',JSON.stringify(graph)]);return id}
 const start=async(graph:object,who:string=owner)=>{const id=await save(graph,who);await call(who,'publish_workflow($1,$2,0)',[w,id]);return id}
 const add=async(name:string,agent:string|null=null)=>{const id=randomUUID();await call(owner,'capture_lead($1,$2,$3,null,null,$4)',[w,id,name,agent]);return id}
 const lead=async(id:string)=>(await d.db.query<{assigned:string|null,tags:string[],version:number}>('select assigned,tags,version from public.leads where id=$1',[id])).rows[0]
 const config=()=>call<{version:number,fields:{id:string,label:string}[]}>(owner,'crm_config($1)',[w])
 return {...d,w,save,start,add,lead,config,...people}
}
test('an automation shares leads out, only for owners and only to active agents',async()=>{
 const {db,ids,save,start,add,lead,call,w,owner,manager,agent}=await setup(),invalid={code:'22023'}
 try{
 const give=(agent:string,free=true)=>({id:'a',type:'assign',agent,free})
 await assert.rejects(save(flow({type:'created'},give('least')),manager),{code:'42501'})
 for(const bad of [give(ids[manager]),give(ids[owner]),give(randomUUID()),give('anyone'),{id:'a',type:'assign',agent:'least'}])await assert.rejects(save(flow({type:'created'},bad)),invalid)
 // A second agent with nothing to do gets the next lead; one who already has it keeps it.
 const other=randomUUID();await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'second@demo.test',now())",[other])
 await db.query("select set_config('app.uid',$1,false)",[ids[owner]])
 await db.query("insert into public.memberships(tenant_id,user_id,role,team,active) select $1,$2,'agent',team,true from public.memberships where tenant_id=$1 and user_id=$3",[w,other,ids[agent]]);await db.query("select set_config('app.uid','',false)")
 await start(flow({type:'created'},give('least')))
 const free=await add('Free lead'),taken=await add('Taken lead',ids[agent]);await runAutomations(db)
 assert.equal((await lead(free)).assigned,other);assert.equal((await lead(taken)).assigned,ids[agent])
 // History names the owner of the automation, and nothing is left behind for the next change.
 const {rows}=await db.query<{actor:string,to_member:string}>("select actor,to_member from public.access_history where subject=$1 and event='lead assigned'",[free])
 assert.deepEqual(rows,[{actor:ids[owner],to_member:other}])
 // An agent who left gets nothing.
 await call(owner,'remove_agent($1,$2,false)',[w,other]);const next=await add('Next lead');await runAutomations(db)
 assert.equal((await lead(next)).assigned,ids[agent])
 }finally{await db.close()}
})
test('a check reads the lead’s own field, the same in a test and for real',async()=>{
 const {db,save,start,add,lead,config,call,w,owner,agent,ids}=await setup(),invalid={code:'22023'}
 try{
 await call(owner,'save_fields($1,$2,$3)',[w,(await config()).version,JSON.stringify([...(await config()).fields,{label:'Course',kind:'text',options:[]}])])
 const field=(await config()).fields.find(f=>f.label==='Course')!.id
 const check=(value:string,f=field)=>flow({type:'tag',tag:'Ready'},{id:'c',type:'condition',test:'field',field:f,value,yes:'next',no:'end'},{id:'t',type:'tag',tag:'matched'})
 for(const bad of [check('x',randomUUID()),check('x'.repeat(201)),flow({type:'tag'},{id:'t',type:'tag',tag:'x'}),flow({type:'tag',tag:' '},{id:'t',type:'tag',tag:'x'})])await assert.rejects(save(bad),invalid)
 const path=async(value:string,sample:object)=>(await call<{trace:unknown[]}>(owner,'simulate_workflow($1,$2,null,$3,11,$4,$5)',[w,JSON.stringify(check(value)),[],[],JSON.stringify(sample)])).trace.length
 assert.equal(await path('mba',{[field]:' MBA '}),2);assert.equal(await path('mba',{[field]:'BBA'}),1);assert.equal(await path('',{[field]:'BBA'}),2);assert.equal(await path('',{}),1)
 await start(check('MBA'))
 const edit=async(id:string,course:string,tags:string[])=>call(owner,'update_lead($1,$2,$3,$4,null,null,$5,$6)',[w,id,(await lead(id)).version,'Someone',tags,JSON.stringify(course?{[field]:course}:{})])
 const yes=await add('Yes',ids[agent]),no=await add('No',ids[agent])
 await edit(yes,'mba',['ready']);await edit(no,'BBA',['ready']);await runAutomations(db)
 assert.deepEqual((await lead(yes)).tags,['ready','matched']);assert.deepEqual((await lead(no)).tags,['ready'])
 const runs=async()=>(await db.query<{n:number}>('select count(*)::integer as n from crm_fake.runs')).rows[0].n
 // Saving again with the same tag, or another tag, starts nothing. Nor does a tag an automation adds.
 const before=await runs();await edit(yes,'mba',['ready','matched','other']);await runAutomations(db);assert.equal(await runs(),before)
 }finally{await db.close()}
})
