import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const {owner}=people
type Row={id:string,version:number,step:string}
async function setup(lang='en'){
 const d=await demoDatabase(),{db,call,workspace:w}=d,section=randomUUID(),cost={id:randomUUID(),label:'Cost',kind:'money',options:[]},day={id:randomUUID(),label:'Ready on',kind:'date',options:[]},steps=['New','Repairing','Ready'].map((name,i)=>({id:randomUUID(),name,done:i===2}))
 const lead=async(name:string)=>(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0].id,mira=await lead('Mira Example'),arjun=await lead('Arjun Example')
 await call(owner,"save_own_section($1,$2,null,'Repairs','note',$3,$4,false)",[w,section,JSON.stringify([cost,day]),JSON.stringify(steps)])
 for(const [i,id] of [mira,arjun].entries()){await db.query('update public.leads set phone=$1 where id=$2',['+91981111333'+i,id]);await call(owner,"record_consent($1,$2,$3,true,'Practice form')",[w,id,randomUUID()])}
 const t=randomUUID(),part=(p:string)=>({from:'order',part:p});await call(owner,"save_template($1,$2,null,'step_note',$3,'utility',$4,$5)",[w,t,lang,'{{entry}} is now {{step}} in {{section}}: {{cost}}, {{day}}.',JSON.stringify({entry:'Mixer',step:'Ready',section:'Repairs',cost:'one',day:'today'})]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 const send={id:'t',type:'template',template:t,mapping:{entry:part('entry'),step:part('step'),section:part('section'),cost:part(cost.id),day:part(day.id)}}
 const flow=async(status?:string,first:object[]=[],step:object=send,where=section)=>{const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Own',JSON.stringify({trigger:{type:'own',section:where,status},steps:[...first,step]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id])}
 const put=(record:string,expected:number|null,step:number,who:string|null=mira,details:object={[cost.id]:1499.5,[day.id]:'2027-01-05'})=>call(owner,'save_record($1,$2,$3,$4,$5,$6,$7,$8)',[w,section,record,expected,who,'Mixer',steps[step].id,JSON.stringify(details)])
 const work=()=>runAutomations(db)
 const sent=async()=>(await db.query<{body:string,state:string,lead_id:string}>('select body,state,lead_id from crm_fake.outbound_intents where run_id is not null order by created_at,id')).rows
 return {...d,w,section,steps,cost,day,mira,arjun,send,flow,put,work,sent}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>,lang='en')=>{const d=await setup(lang);try{await work(d)}finally{await d.db.close()}}
test('reaching a step sends the customer its news, with the fields of the entry',()=>using(async({flow,steps,put,work,sent})=>{
 await flow(steps[2].id);const a=randomUUID();await put(a,null,0);await work();assert.equal((await sent()).length,0)
 await put(a,0,2);await work();assert.deepEqual((await sent()).map(s=>s.body),['Mixer is now Ready in Repairs: ₹1,499.50, 5 January 2027.'])
 // Saved again without a new step, and an entry without a customer: no news.
 await put(a,1,2);await put(randomUUID(),null,2,null);await work();assert.equal((await sent()).length,1)
 // Without a value for part of the message nothing is sent.
 await put(randomUUID(),null,2,undefined,{});await work();assert.equal((await sent()).length,1)
}))
test('an entry that moved on, changed customer or was deleted sends no old news',()=>using(async({flow,put,work,sent,call,w,db,arjun})=>{
 await flow(undefined,[{id:'w',type:'wait',minutes:60}])
 const later=async()=>{await db.query("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'");await work()},moved=randomUUID(),given=randomUUID(),gone=randomUUID()
 for(const id of [moved,given,gone])await put(id,null,0);await work();assert.equal((await db.query("select 1 from crm_fake.runs where state='waiting'")).rows.length>0,true)
 await put(moved,0,1);await put(given,0,0,arjun);await call(owner,'delete_record($1,$2,0)',[w,gone]);assert.equal((await db.query("select 1 from crm_fake.runs where state in ('ready','waiting','asking')")).rows.length,0)
 await work();await later();const all=await sent();assert.ok(all.every(s=>!/New/.test(s.body)||s.lead_id===arjun),JSON.stringify(all));assert.ok(all.some(s=>/Repairing/.test(s.body)))
}))
test('only a real section, step and field can be used',()=>using(async({flow,steps,send,cost,call,w,section})=>{
 await assert.rejects(flow(undefined,[],send,randomUUID()),{code:'22023'});await assert.rejects(flow(randomUUID()),{code:'22023'})
 await assert.rejects(flow(steps[0].id,[],{...send,mapping:{...send.mapping,cost:{from:'order',part:randomUUID()}}}),{code:'22023'});await assert.rejects(flow(steps[0].id,[],{...send,mapping:{...send.mapping,cost:{from:'order',part:'upi'}}}),{code:'22023'})
 await flow(steps[0].id);const other=randomUUID();await call(owner,"save_own_section($1,$2,null,'Other','note','[]','[]',false)",[w,other]);await assert.rejects(flow(undefined,[],send,other),{code:'22023'});assert.ok(cost&&section)
}))
test('a Hindi template gets Hindi days',()=>using(async({flow,put,work,sent})=>{
 await flow();await put(randomUUID(),null,0);await work();assert.match((await sent())[0].body,/5 जनवरी 2027/)
},'hi'))
test('a private section starts nothing written by an agent, and hiding a section stops its news',()=>using(async({flow,put,work,sent,call,db,w,section,steps,cost,day,send})=>{
 const lock=async(on:boolean,version:number)=>call(owner,"save_own_section($1,$2,$3,'Repairs','note',$4,$5,$6)",[w,section,version,JSON.stringify([cost,day]),JSON.stringify(steps),on])
 const who=Object.fromEntries((await db.query<{role:string,user_id:string}>('select role,user_id from public.memberships where tenant_id=$1 and active',[w])).rows.map(m=>[m.role,m.user_id]))
 await flow();await db.query('update public.workflows set created_by=$1 where tenant_id=$2',[who.agent,w]);await db.query('update public.leads set assigned=$1 where tenant_id=$2',[who.agent,w])
 await lock(true,0);await put(randomUUID(),null,0);await work();assert.equal((await sent()).length,0);assert.equal((await db.query('select 1 from crm_fake.runs')).rows.length,0)
 await db.query('update public.workflows set created_by=$1 where tenant_id=$2',[who.owner,w]);await put(randomUUID(),null,1);await work();assert.equal((await sent()).length,1)
 await flow(steps[2].id,[{id:'w',type:'wait',minutes:60}],send);await db.query("update public.workflows set enabled=false where tenant_id=$1 and name='Own' and id not in (select id from public.workflows order by created_at desc limit 1)",[w])
 await put(randomUUID(),null,2);await work();const version=(await db.query<{version:number}>('select version from crm_fake.custom_sections where id=$1',[section])).rows[0].version;await call(owner,'show_own_section($1,$2,$3,false)',[w,section,version])
 await db.query("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'");await work();assert.equal((await sent()).length,1)
}))
