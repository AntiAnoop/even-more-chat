import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {applicationList,phoneFrom} from '../shared/application.ts'
import {courseList} from '../shared/course.ts'

const {owner,manager,agent,analyst}=people,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown}])]);await show(true)
 const lead=async(name:string)=>(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0].id,mira=await lead('Mira Example'),arjun=await lead('Arjun Example')
 const course=randomUUID(),batch=randomUUID(),big=randomUUID();await call(owner,"save_course($1,$2,null,'BBA',null,'{}')",[w,course]);await call(owner,"save_batch($1,$2,$3,null,'Small','{\"seats\":1}')",[w,course,batch]);await call(owner,"save_batch($1,$2,$3,null,'Big','{}')",[w,course,big])
 const put=(who:string,id:string,o:{expected?:number|null,lead?:string,course?:string,batch?:string|null,student?:string|null,parent?:string|null,phone?:string|null}={})=>call(who,'save_application($1,$2,$3,$4,$5,$6,$7,$8,$9)',[w,id,o.expected??null,o.lead??mira,o.course??course,o.batch===undefined?batch:o.batch,o.student===undefined?'Dev':o.student,o.parent??null,o.phone??null])
 const move=(who:string,id:string,expected:number,to:string)=>call(who,'move_application($1,$2,$3,$4)',[w,id,expected,to]),list=async(who=owner,state:string|null=null,search='')=>applicationList.parse(await call(who,'list_applications($1,$2,$3,0)',[w,state,search]))
 return {...d,w,mira,arjun,course,batch,big,put,move,list,show}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a student goes step by step, and a full batch gives no more seats',()=>using(async({put,move,list,arjun,call,w,batch,big})=>{
 const a=randomUUID(),b=randomUUID();await put(agent,a,{parent:'Meera',phone:'+919811100001'});await put(agent,a,{parent:'Meera',phone:'+919811100001'});await put(owner,b,{lead:arjun,student:'Kabir'})
 await move(owner,a,0,'documents');await move(owner,a,1,'offered');await assert.rejects(move(owner,b,0,'offered'),{code:'AP001'});await assert.rejects(move(owner,b,0,'enrolled'),{code:'AP001'});await move(owner,a,2,'enrolled')
 const taken=async()=>courseList.parse(await call(owner,'list_courses($1)',[w])).courses[0].batches.find(x=>x.id===batch)!.taken;assert.equal(await taken(),1)
 // Another batch has room, but nobody can change into the full one afterwards.
 await put(owner,b,{expected:0,lead:arjun,student:'Kabir',batch:big});await move(owner,b,1,'offered');await assert.rejects(put(owner,b,{expected:2,lead:arjun,student:'Kabir'}),{code:'AP001'})
 await move(owner,a,3,'withdrawn');assert.equal(await taken(),0);await put(owner,b,{expected:2,lead:arjun,student:'Kabir'});assert.equal(await taken(),1)
 assert.deepEqual((await list()).states,{withdrawn:1,offered:1});assert.deepEqual((await list(owner,'offered')).applications.map(x=>x.student),['Kabir']);assert.equal((await list(owner,null,'meera')).applications.length,1)
}))
test('one live application for a student and course, and brothers can both apply',()=>using(async({put,move})=>{
 const a=randomUUID(),again=randomUUID();await put(owner,a);await assert.rejects(put(owner,again,{student:'DEV'}),{code:'AP003'});await put(owner,randomUUID(),{student:'Kabir'})
 await move(owner,a,0,'refused');await put(owner,again);await assert.rejects(move(owner,a,1,'applied'),{code:'AP003'});await move(owner,a,1,'withdrawn')
}))
test('people see only the applications of leads they may see, and wrong values are refused',()=>using(async({put,move,list,show,db,mira,arjun,call,w,course,batch})=>{
 const a=randomUUID(),b=randomUUID();await put(owner,a);await put(owner,b,{lead:arjun,student:'Kabir'})
 await db.exec("begin;select set_config('crm.automation_owner',(select user_id::text from public.memberships where role='owner' limit 1),true);update public.leads set assigned=null where id='"+arjun+"';commit")
 const sees=async(id:string)=>(await call<unknown>(agent,'(select id from leads where id=$1)',[id]))!==null,mine=[[a,mira],[b,arjun]] as const
 for(const [id,lead] of mine){const ok=await sees(lead);assert.equal((await list(agent)).applications.some(x=>x.id===id),ok);if(!ok)await assert.rejects(move(agent,id,0,'offered'),denied)}
 assert.ok((await list(agent)).applications.length<2);await assert.rejects(list(analyst),denied);await assert.rejects(put(analyst,randomUUID(),{student:'X'}),denied);await assert.rejects(move(analyst,a,0,'offered'),denied)
 for(const o of [{student:' '},{student:null},{phone:'98765'},{phone:'9876543210'},{parent:'x'.repeat(81)}])await assert.rejects(put(manager,randomUUID(),o),bad,JSON.stringify(o))
 await assert.rejects(put(owner,randomUUID(),{student:'New',course:batch}),stale);await assert.rejects(put(owner,randomUUID(),{student:'New',batch:course}),stale);await assert.rejects(move(owner,a,0,'moon'),bad);await assert.rejects(move(owner,a,5,'offered'),stale)
 await assert.rejects(call(owner,'remove_item($1,$2,0)',[w,course]),{code:'AP002'});await assert.rejects(call(owner,'remove_item($1,$2,0)',[w,batch]),{code:'AP002'})
 await show(false);await assert.rejects(put(owner,randomUUID(),{student:'New'}),{code:'SC001'});assert.equal((await db.query('select 1 from crm_fake.applications')).rows.length,2)
}))
test('applications follow a joined lead, appear in the download, and go with an erased lead and a closed workspace',()=>using(async({db,put,call,w,mira,arjun})=>{
 await db.query("update public.leads set phone='+919811112222' where id=any($1)",[[mira,arjun]]);const version=async(id:string)=>(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version,count=async()=>(await db.query('select 1 from crm_fake.applications')).rows.length
 await put(owner,randomUUID(),{parent:'Private parent'});await call(owner,'merge_leads($1,$2,$3)',[w,arjun,JSON.stringify({[arjun]:await version(arjun),[mira]:await version(mira)})]);assert.equal((await call<unknown[]>(owner,'lead_applications($1,$2)',[w,arjun])).length,1)
 assert.match(JSON.stringify(await call(owner,'export_lead($1,$2)',[w,arjun])),/Private parent/);await call(owner,'erase_lead($1,$2,$3)',[w,arjun,await version(arjun)]);assert.equal(await count(),0)
 const next=(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 limit 1',[w])).rows[0].id;await put(owner,randomUUID(),{lead:next});await call(owner,"close_workspace($1,'Demo Academy')",[w]);await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
 assert.equal((await db.query<{id:string}>('select crm_fake.delete_closed() id')).rows[0].id,w);assert.equal(await count(),0)
}))
test('papers follow the course, are ticked once, and only the missing ones are asked for',()=>using(async({db,put,move,call,w,mira,course,list})=>{
 const a=randomUUID(),request=randomUUID(),thread=(await db.query<{id:string}>('select id from crm_fake.threads where lead_id=$1',[mira])).rows[0].id,ask=(who:string,r=randomUUID())=>call<string>(who,'ask_papers($1,$2,$3,$4)',[w,thread,r,a]),tick=(who:string,expected:number,paper:string,got=true)=>call(who,'mark_paper($1,$2,$3,$4,$5)',[w,a,expected,paper,got])
 const papers=(p:unknown,expected=0)=>call(owner,"save_course($1,$2,$3,'BBA',null,$4)",[w,course,expected,JSON.stringify(p===undefined?{}:{papers:p})]),of=async()=>(await list()).applications[0].papers.map(p=>p.name+(p.got?' yes':' no'))
 await put(owner,a);await assert.rejects(ask(owner),stale);for(const p of ['x',[''],[7],['a','A'],Array(16).fill(0).map((_,i)=>'p'+i),['x'.repeat(61)],['a\nb']])await assert.rejects(papers(p),bad,JSON.stringify(p))
 await papers([' Marksheet ','Photo']);assert.deepEqual(await of(),['Marksheet no','Photo no']);await tick(agent,0,'Photo');await assert.rejects(tick(agent,0,'Marksheet'),stale);await assert.rejects(tick(owner,1,'Passport'),stale);await assert.rejects(tick(analyst,1,'Marksheet'),denied)
 for(let i=0;i<2;i++)assert.equal(await ask(agent,request),'queued');const sent=(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows;assert.deepEqual(sent.map(s=>s.body),['Papers for Dev, BBA:\n- Marksheet\nPlease send a clear photo or PDF of each one here.'])
 // An older app does not know the list. A removed list asks for nothing.
 await papers(undefined,1);assert.deepEqual(await of(),['Marksheet no','Photo yes']);await tick(owner,1,'Photo',false);await tick(owner,2,'Photo');await tick(owner,3,'Marksheet');await assert.rejects(ask(owner),stale)
 await papers([],2);assert.deepEqual(await of(),[]);await papers(['New one'],3);await move(owner,a,4,'withdrawn');await assert.rejects(ask(owner),stale);await assert.rejects(call(owner,'ask_papers($1,$2,$3,$4)',[w,thread,randomUUID(),randomUUID()]),stale)
}))
test('phone numbers are read the way people write them',()=>{
 assert.equal(phoneFrom('98765 43210'),'+919876543210');assert.equal(phoneFrom('+971 50-123 4567'),'+971501234567');assert.equal(phoneFrom(' '),null);for(const x of ['12345','1234567890','abc','+0123456789'])assert.equal(phoneFrom(x),undefined,x)
})
