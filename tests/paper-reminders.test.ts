import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const {owner}=people,bad={code:'22023'}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,course=randomUUID()
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true}])])
 await call(owner,"save_course($1,$2,null,'BBA',null,$3)",[w,course,JSON.stringify({papers:['Marksheet','Photo']})])
 const mira=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id;await db.query("update public.leads set phone='+919811113330' where id=$1",[mira]);await call(owner,"record_consent($1,$2,$3,true,'Practice form')",[w,mira,randomUUID()])
 const t=randomUUID(),part=(p:string)=>({from:'order',part:p});await call(owner,"save_template($1,$2,null,'papers','en','utility',$3,$4)",[w,t,'{{student}}, {{course}}: {{papers}}.',JSON.stringify({student:'Mira',course:'BBA',papers:'Photo'})]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 const send={id:'t',type:'template',template:t,mapping:{student:part('student'),course:part('course'),papers:part('papers')}}
 const flow=async(status?:string,step:object=send)=>{const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Papers '+status,JSON.stringify({trigger:{type:'application',status},steps:[step]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id])}
 const put=(id:string,student='Dev')=>call(owner,'save_application($1,$2,null,$3,$4,null,$5,null,null)',[w,id,mira,course,student]),move=(id:string,v:number,to:string)=>call(owner,'move_application($1,$2,$3,$4)',[w,id,v,to]),tick=(id:string,v:number,p:string,got=true)=>call(owner,'mark_paper($1,$2,$3,$4,$5)',[w,id,v,p,got])
 // The morning so many days from now, in the time zone of the workspace.
 const remind=async(days:number,hour=11)=>(await db.query<{n:number}>("select crm_fake.paper_reminders(((crm_fake.today(id)+$2::int)+make_time($3::int,0,0)) at time zone time_zone) n from public.tenants where id=$1",[w,days,hour])).rows[0].n
 const sent=async()=>(await db.query<{body:string,state:string}>('select body,state from crm_fake.outbound_intents where run_id is not null order by created_at,id')).rows
 return {...d,w,course,mira,send,flow,put,move,tick,remind,sent,work:()=>runAutomations(db)}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('missing papers are asked for after 3 and 7 days, in the daytime, and never more than twice',()=>using(async({flow,put,tick,remind,work,sent})=>{
 await flow('papers');const a=randomUUID();await put(a);await tick(a,0,'Photo')
 for(const [day,hour] of [[0,11],[2,11],[3,8],[3,20]])assert.equal(await remind(day,hour),0,day+' '+hour)
 assert.equal(await remind(3),1);assert.equal(await remind(3,15),0);assert.equal(await remind(6),0);await work();assert.deepEqual((await sent()).map(s=>s.body),['Dev, BBA: Marksheet.'])
 assert.equal(await remind(7),1);for(const day of [8,13,20])assert.equal(await remind(day),0,String(day));await work();assert.equal((await sent()).length,2)
}))
test('a reminder that waits is cancelled when a paper comes or the student moves on',()=>using(async({flow,put,tick,move,remind,work,sent})=>{
 await flow('papers');const paper=randomUUID(),moved=randomUUID(),unsent=randomUUID();for(const [id,name] of [[paper,'One'],[moved,'Two']])await put(id,name);assert.equal(await remind(3),2);await work();assert.deepEqual((await sent()).map(s=>s.state),['queued','queued'])
 await tick(paper,0,'Photo');await move(moved,0,'offered');assert.deepEqual((await sent()).map(s=>s.state),['cancelled','cancelled'])
 // The days count again from the paper that came. All papers there: nothing more.
 assert.equal(await remind(3),1);await tick(paper,1,'Marksheet');await work();assert.equal(await remind(7),0);assert.equal((await sent()).length,2)
 await put(unsent,'Three');assert.equal(await remind(3),1);await tick(unsent,0,'Photo');await tick(unsent,1,'Marksheet');await work();assert.equal((await sent()).length,2)
}))
test('a step tells the student once, and going back makes the old news silent',()=>using(async({flow,put,move,work,sent,send})=>{
 await flow('offered',{...send,mapping:{...send.mapping,papers:{from:'text',text:'seat kept'}}});const a=randomUUID();await put(a);await work();assert.equal((await sent()).length,0)
 await move(a,0,'offered');await work();assert.deepEqual((await sent()).map(s=>s.body),['Dev, BBA: seat kept.']);await move(a,1,'offered');await work();assert.equal((await sent()).length,1);await move(a,1,'applied');assert.equal((await sent())[0].state,'cancelled')
 await move(a,2,'offered');await move(a,3,'enrolled');await work();assert.equal((await sent()).length,1)
}))
test('asking by hand starts the days again, an old application is left alone, and hiding stops all',()=>using(async({flow,put,remind,work,sent,db,call,w,mira})=>{
 await flow('papers');const a=randomUUID(),old=randomUUID();await put(a);await put(old,'Old');await db.query("update crm_fake.applications set waiting_since=now()-interval '40 days' where id=$1",[old]);await db.query("update crm_fake.applications set waiting_since=now()-interval '3 days' where id=$1",[a])
 const thread=(await db.query<{id:string}>('select id from crm_fake.threads where lead_id=$1',[mira])).rows[0].id;assert.equal(await call(owner,'ask_papers($1,$2,$3,$4)',[w,thread,randomUUID(),a]),'queued');assert.equal(await remind(0),0);assert.equal(await remind(3),1)
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);assert.equal((await call<{application_automations:number}>(owner,'section_use($1)',[w])).application_automations,1);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:false}])]);await work();assert.equal((await sent()).length,0);assert.equal(await remind(7),0)
}))
test('only known moments and words can be used',()=>using(async({flow,send})=>{
 for(const status of [undefined,'','moon','received'])await assert.rejects(flow(status),bad,String(status));for(const part of ['upi','entry','parent'])await assert.rejects(flow('papers',{...send,mapping:{...send.mapping,papers:{from:'order',part}}}),bad,part)
}))
