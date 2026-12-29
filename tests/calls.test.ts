import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {freeTimes,visitRow,visitSetup} from '../shared/visit.ts'

const {owner,manager,agent,analyst}=people,bad={code:'22023'},denied={code:'42501'}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'visits',shown:true}])])
 await call(owner,"save_calendar($1,array[1,2,3,4,5,6,7],600,1080,60,24,' Main campus ')",[w])
 const mira=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id;await db.query("update public.leads set phone='+919811113330' where id=$1",[mira]);await call(owner,"record_consent($1,$2,$3,true,'Practice form')",[w,mira,randomUUID()])
 const day=(await db.query<{d:string}>('select (crm_fake.today($1)+3)::text d',[w])).rows[0].d,free=async()=>freeTimes.parse(await call(owner,'free_times($1,$2,$3,null)',[w,mira,day]))
 const book=(id:string,meeting:string|null,at:string,host:string,project:string|null=null,place:string|null=null)=>call(owner,"book_meeting($1,$2,$3,$4,$5,$6,$7,$8,60,'')",[w,id,mira,meeting,project,place,host,at])
 const rows=async(who=owner)=>visitRow.array().parse(await call(who,'lead_visits($1,$2)',[w,mira]))
 return {...d,w,mira,day,free,book,rows}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('whoever is free takes the call, the least busy first, and nobody has two at once',()=>using(async({free,book,rows,call,w,mira})=>{
 const hosts=await call<{id:string}[]>(owner,'visit_hosts($1,$2)',[w,mira]);assert.ok(hosts.length>1);let times=await free();const {at,host}=times[0],first=randomUUID();assert.equal(host,hosts[0].id);assert.equal(times.length,new Set(times.map(t=>t.at)).size)
 await book(first,'call',at,host);await book(first,'call',at,host);await assert.rejects(book(randomUUID(),'visit',at,host,null,'Campus'),{code:'VS001'})
 // The first is busy that hour and has more to do that day, so all times go to somebody else.
 times=await free();assert.ok(times.every(t=>t.host!==host));assert.ok(times.some(t=>t.at===at))
 for(let n=1;n<hosts.length;n++){const next=(await free()).find(t=>t.at===at)!;await book(randomUUID(),'call',at,next.host)}assert.ok(!(await free()).some(t=>t.at===at))
 const [row]=(await rows()).filter(v=>v.id===first);assert.deepEqual([row.kind,row.place,row.phone,row.project],['call','Phone call','+919811113330',null]);assert.ok((await rows(analyst)).every(v=>v.phone===null))
}))
test('wrong calls are refused, and the usual place is kept',()=>using(async({free,book,call,w,mira,day})=>{
 const [{at,host}]=await free();for(const m of ['meeting','',null])await assert.rejects(book(randomUUID(),m,at,host),bad,String(m));await assert.rejects(book(randomUUID(),'call',at,host,randomUUID()),bad);await assert.rejects(book(randomUUID(),'visit',at,host),bad)
 assert.equal(visitSetup.parse(await call(agent,'visit_setup($1)',[w])).usual_place,'Main campus');const save=(who:string,place:string|null)=>call(who,'save_calendar($1,array[1],600,1080,60,24,$2)',[w,place])
 await assert.rejects(save(agent,'X'),denied);await assert.rejects(save(manager,'x'.repeat(81)),bad);await save(manager,' ');assert.equal(visitSetup.parse(await call(owner,'visit_setup($1)',[w])).usual_place,null);await assert.rejects(call(analyst,'free_times($1,$2,$3,null)',[w,mira,day]),denied)
}))
test('a call is sent, moved and ended in its own words',()=>using(async({free,book,call,w,mira,db})=>{
 const [a,b]=await free(),id=randomUUID(),request=randomUUID(),thread=(await db.query<{id:string}>('select id from crm_fake.threads where lead_id=$1',[mira])).rows[0].id;await book(id,'call',a.at,a.host)
 for(let i=0;i<2;i++)assert.equal(await call(owner,'send_visit($1,$2,$3,$4)',[w,thread,request,id]),'queued');assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,/^We will call you: \w+day, \d+ \w+, 10:00 am\. Reply here/)
 await call(owner,'move_visit($1,$2,0,$3,$4,60)',[w,id,b.host,b.at]);await call(owner,"end_visit($1,$2,1,'cancelled')",[w,id])
 const said=(await db.query<{body:string}>("select body from public.lead_activity where lead_id=$1 and body like 'Call %' order by at",[mira]).catch(()=>db.query<{body:string}>("select body from public.lead_activity where lead_id=$1 and body like 'Call %'",[mira]))).rows.map(x=>x.body);assert.deepEqual(said.sort(),['Call booked','Call cancelled','Call moved'])
}))
test('calls and visits start their own automations only',()=>using(async({free,book,call,w,db})=>{
 const flow=async(meeting?:string)=>{const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'For '+meeting,JSON.stringify({trigger:{type:'visit',status:'booked',meeting},steps:[{id:'k',type:'tag',tag:'for '+(meeting??'visit')}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id])}
 await flow();await flow('call');await assert.rejects(flow('party'),bad);const [a,,b]=await free(),names=async()=>(await db.query<{name:string}>('select f.name from crm_fake.runs r join public.workflows f on f.id=r.workflow_id order by r.started_at')).rows.map(r=>r.name)
 await book(randomUUID(),'call',a.at,a.host);await runAutomations(db);assert.deepEqual(await names(),['For call']);await book(randomUUID(),'visit',b.at,b.host,null,'Campus');await runAutomations(db);assert.deepEqual(await names(),['For call','For undefined'])
}))
