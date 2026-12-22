import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {config} from '../shared/crm.ts'

const denied={code:'42501'},bad={code:'22023'},stale={code:'P0001'}
async function setup(){
 const d=await demoDatabase(),{call,workspace:w,db}=d
 const lead=async(name:string)=>(await db.query<{id:string,version:number,tags:string[]}>('select id,version,tags from public.leads where name=$1',[name])).rows[0]
 const thread=async(name:string)=>(await db.query<{id:string}>('select h.id from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name=$1',[name])).rows[0].id
 const settings=async(who=people.owner,id=w)=>config.parse(await call(who,'crm_config($1)',[id]))
 const fill=async(name:string,details:Record<string,unknown>,tags:string[]=[])=>{const l=await lead(name);await call(people.owner,'update_lead($1,$2,$3,$4,$5,$6,$7,$8)',[w,l.id,l.version,name,null,null,tags,JSON.stringify(details)])}
 return {...d,...people,w,lead,thread,settings,fill}
}
test('stages have colours, and older apps do not remove them',async()=>{
 const {db,call,w,owner,agent,settings}=await setup()
 try{
 const before=await settings(),painted=before.stages.map((s,i)=>i?s:{...s,color:'purple'})
 await call(owner,'save_pipeline($1,$2,$3,null)',[w,before.version,JSON.stringify(painted)]);let now=await settings()
 assert.deepEqual(now.stages.map(s=>s.color),['purple',null,null,null])
 await call(owner,'save_pipeline($1,$2,$3,null)',[w,now.version,JSON.stringify(now.stages.map(({id,name,outcome})=>({id,name,outcome})))]);now=await settings();assert.equal(now.stages[0].color,'purple')
 assert.equal((await call<{color:string}[]>(agent,'lead_board($1,null)',[w]))[0].color,'purple')
 await call(owner,'save_pipeline($1,$2,$3,null)',[w,now.version,JSON.stringify(now.stages.map(s=>({...s,color:null})))]);now=await settings();assert.equal(now.stages[0].color,null)
 await assert.rejects(call(owner,'save_pipeline($1,$2,$3,null)',[w,now.version,JSON.stringify(now.stages.map(s=>({...s,color:'url(x)'})))]),{code:'23514'})
 }finally{await db.close()}
})
test('a workspace starts with the stages and time zone of its business',async()=>{
 const {db,call,owner,settings}=await setup()
 try{
 const stages=[{name:'Enquiry',outcome:'open',color:'blue'},{name:'Visited',outcome:'won',color:null}],start=(name:string,list:unknown,zone:string)=>call<string>(owner,'start_workspace($1,$2,$3)',[name,JSON.stringify(list),zone])
 const id=await start('Clinic',stages,'Asia/Dubai');assert.deepEqual((await settings(owner,id)).stages.map(s=>[s.name,s.outcome,s.color]),[['Enquiry','open','blue'],['Visited','won',null]])
 assert.equal((await call<{time_zone:string}>(owner,'workspace_settings($1)',[id])).time_zone,'Asia/Dubai')
 const count=async()=>(await db.query('select from public.tenants')).rows.length,n=await count()
 await assert.rejects(start('Bad',[],'Asia/Dubai'),bad);await assert.rejects(start('Bad',stages,'Mars/Base'),bad);await assert.rejects(start('Bad',[stages[0],stages[0]],'Asia/Dubai'),{code:'23505'})
 await assert.rejects(start('Bad',[{name:'A',outcome:'maybe'}],'Asia/Dubai'),{code:'23514'});assert.equal(await count(),n)
 }finally{await db.close()}
})
test('search reads custom fields, within the leads a person can open',async()=>{
 const {db,call,w,owner,agent,analyst,settings,fill,lead}=await setup()
 try{
 await call(owner,'save_fields($1,$2,$3)',[w,(await settings()).version,JSON.stringify([{label:'Course',kind:'select',options:['BBA','MBA']},{label:'Paid',kind:'checkbox',options:[]}])])
 const [course,paid]=(await settings()).fields;await fill('Mira Example',{[course.id]:'MBA',[paid.id]:true})
 const find=async(who:string,text:string)=>(await call<{name:string}[]>(who,"(select coalesce(jsonb_agg(f),'[]') from find_leads($1,$2,null,0) f)",[w,text])).map(l=>l.name)
 assert.deepEqual(await find(owner,'mba'),['Mira Example']);assert.deepEqual(await find(agent,'MBA'),['Mira Example']);assert.deepEqual(await find(owner,'true'),[]);assert.deepEqual(await find(people.operator,'mba'),[])
 assert.equal((await call<{total:number}[]>(owner,"lead_board($1,'mba')",[w])).reduce((n,s)=>n+s.total,0),1)
 const m=await lead('Mira Example');await call(owner,'assign_lead($1,$2,$3,null)',[w,m.id,m.version]);assert.deepEqual(await find(agent,'mba'),[]);void analyst
 }finally{await db.close()}
})
test('tags can be changed from a chat by the people who may edit the lead',async()=>{
 const {db,call,w,owner,agent,analyst,thread,lead}=await setup()
 try{
 const chat=await thread('Mira Example'),tag=(who:string,word:string,put=true,id=chat)=>call(who,'tag_chat($1,$2,$3,$4)',[w,id,word,put]),tags=(who:string)=>call<{tags:string[],known:string[]}>(who,'chat_tags($1,$2)',[w,chat])
 await tag(agent,' Hot ');await tag(agent,'hot');assert.deepEqual((await tags(agent)).tags,['hot']);assert.deepEqual((await tags(owner)).known,['hot'])
 assert.equal((await db.query("select from public.lead_activity where body='Tag added: hot'")).rows.length,1)
 const {chats}=await call<{chats:{thread_id:string}[]}>(agent,"chat_list($1,'open','hot',50,null,null)",[w]);assert.deepEqual(chats.map(c=>c.thread_id),[chat])
 for(const word of ['','  ','a,b','a\nb','x'.repeat(31)])await assert.rejects(tag(agent,word),bad)
 await assert.rejects(tag(analyst,'x'),denied);await assert.rejects(tags(analyst),denied);await assert.rejects(tag(people.operator,'x'),denied);await assert.rejects(tag(owner,'x',true,randomUUID()),denied)
 for(let i=1;i<20;i++)await tag(owner,'t'+i);await assert.rejects(tag(owner,'one more'),bad)
 await tag(owner,'hot',false);assert.ok(!(await tags(owner)).tags.includes('hot'))
 const m=await lead('Mira Example');await call(owner,'assign_lead($1,$2,$3,null)',[w,m.id,m.version]);await assert.rejects(tag(agent,'x'),denied);await assert.rejects(tags(agent),denied)
 await db.query('update crm_fake.threads set lead_id=null where id=$1',[chat]);assert.equal(await tags(owner),null);await assert.rejects(tag(owner,'x'),denied)
 }finally{await db.close()}
})
test('a campaign can ask for one custom field',async()=>{
 const {db,call,w,owner,settings,fill}=await setup()
 try{
 await call(owner,'save_fields($1,$2,$3)',[w,(await settings()).version,JSON.stringify([{label:'City',kind:'text',options:[]}])]);const city=(await settings()).fields[0].id
 await fill('Mira Example',{[city]:' Pune '});await fill('Arjun Example',{[city]:'Delhi'})
 const template=randomUUID();await call(owner,"save_template($1,$2,null,'hello','en','marketing','Hello','{}')",[w,template]);await call(owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 const id=randomUUID(),save=(expected:number|null,field:string|null,value:string|null,campaign=id)=>call(owner,"save_campaign($1,$2,$3,'News',$4,null,null,'{}',$5,$6)",[w,campaign,expected,template,field,value])
 const people=async()=>Object.values((await call<{excluded:Record<string,number>}>(owner,'preview_campaign($1,$2)',[w,id])).excluded).reduce((a,b)=>a+b,0)
 await save(null,city,'pune');await save(null,city,'pune');await assert.rejects(save(null,city,'delhi'),stale);assert.equal(await people(),1)
 await save(0,city,'');assert.equal(await people(),2);await save(1,null,null);assert.ok(await people()>2)
 await assert.rejects(save(null,randomUUID(),'x',randomUUID()),bad);await assert.rejects(save(null,city,'x'.repeat(201),randomUUID()),bad);await assert.rejects(call(people_agent(),"save_campaign($1,$2,null,'N',$3,null,null,'{}',null,null)",[w,randomUUID(),template]),denied)
 }finally{await db.close()}
})
const people_agent=()=>people.agent
test('an automation starts once when a follow-up is due, never from its own follow-ups',async()=>{
 const {db,call,w,owner,agent,lead}=await setup()
 try{
 const m=await lead('Mira Example'),flow=randomUUID(),graph={trigger:{type:'due'},steps:[{id:'s1',type:'tag',tag:'called'},{id:'s2',type:'task',title:'Again',days:0}]}
 const add=async(title:string,due:string)=>{const id=randomUUID();await call(agent,'add_task($1,$2,$3,$4,$5)',[w,m.id,id,title,new Date(Date.now()+864e5)]);await db.query(`update public.tasks set due_at=clock_timestamp()+$2::interval where id=$1`,[id,due]);return id}
 const runs=async()=>(await db.query('select from crm_fake.runs')).rows.length
 await add('Old','-1 hour')
 await call(owner,"save_workflow($1,$2,null,'Due',$3)",[w,flow,JSON.stringify(graph)]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await add('Later','2 hours');await runAutomations(db);assert.equal(await runs(),0)
 const done=await add('Done','0 seconds');await call(agent,'finish_task($1,$2,0,true)',[w,done]);await runAutomations(db);assert.equal(await runs(),0)
 await add('Now','0 seconds');for(let i=0;i<4;i++)await runAutomations(db)
 assert.equal(await runs(),1);assert.ok((await lead('Mira Example')).tags.includes('called'));assert.equal((await db.query("select from public.tasks where title='Again' and automated")).rows.length,1)
 // Turning it off and on again does not replay what was due in between.
 await call(owner,'switch_workflow($1,$2,1,false)',[w,flow]);await add('Between','0 seconds');await runAutomations(db);await call(owner,'switch_workflow($1,$2,2,true)',[w,flow]);await runAutomations(db);assert.equal(await runs(),1)
 }finally{await db.close()}
})
