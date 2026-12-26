import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},today=dayIn('Asia/Kolkata')
type Job={id:string,number:number,version:number,state:string,late:boolean,clash:boolean,worker_name:string|null,worker_ok:boolean,mine:boolean,quote_number:number|null}
type Over={kind?:string,title?:string,worker?:string|null,day?:string,from?:string|null,till?:string|null,quote?:string|null,address?:string}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w,ids}=d,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['jobs','quotes'].map(key=>({key,shown})))]);await show(true)
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0]
 const row=async(id:string,by=owner)=>(await call<Job[]>(by,'lead_jobs($1,$2)',[w,lead])).find(j=>j.id===id)!
 const save=async(o:Over={},id:string=randomUUID(),expected:number|null=null,by=owner)=>{await call(by,"save_job($1,$2,$3,$4,$5,$6,'Kothrud',$7,$8,$9,$10,$11,$12,'Ring twice')",[w,id,expected,lead,o.kind??'work',o.title??'AC service',o.address??'12 Example Road',o.worker===undefined?ids[owner]:o.worker,o.day??today,o.from===undefined?'10:00':o.from,o.till===undefined?'12:00':o.till,o.quote??null]);return id}
 const move=(id:string,expected:number,to:string,by=owner)=>call(by,'move_job($1,$2,$3,$4)',[w,id,expected,to])
 return {...d,w,lead,thread,row,save,move,show}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a job has a person, a day and an arrival time, and two at once are pointed out',()=>using(async({ids,save,row,show})=>{
 const a=await save();await save({},a);assert.deepEqual([(await row(a)).number,(await row(a)).state,(await row(a)).clash,(await row(a)).worker_name],[1,'planned',false,owner])
 const b=await save({from:'11:00',till:'13:00'});assert.equal((await row(b)).clash,true);await save({from:'12:00',till:'13:00'},b,0);assert.equal((await row(b)).clash,false);await assert.rejects(save({},b,0),stale)
 assert.equal((await row(await save({worker:null,from:null,till:null}))).worker_name,null)
 for(const o of [{kind:'x'},{title:' '},{from:'12:00',till:'10:00'},{till:null},{address:'x'.repeat(201)},{day:'2200-01-01'}] as Over[])await assert.rejects(save(o),bad)
 for(const worker of [ids[analyst],randomUUID()])await assert.rejects(save({worker}),stale);for(const who of [analyst,applicants.sunrise])await assert.rejects(save({},randomUUID(),null,who),denied)
 await show(false);await assert.rejects(save(),{code:'SC001'});await assert.rejects(save({},a,0),stale)
}))
test('a job moves to done, can be opened again, and only an accepted quote gives one',()=>using(async({call,w,lead,save,row,move})=>{
 const id=await save();await move(id,0,'on_way');await move(id,1,'working');await move(id,2,'done');await assert.rejects(move(id,3,'working'),bad);await assert.rejects(save({},id,3),stale);await move(id,3,'planned');await move(id,4,'cancelled');assert.equal((await row(id)).state,'cancelled')
 const next=await save({day:addDays(today,2)});await assert.rejects(move(next,0,'done'),bad);await assert.rejects(move(next,9,'cancelled'),stale);for(const who of [analyst,applicants.sunrise])await assert.rejects(move(next,0,'cancelled',who),denied)
 const quote=randomUUID();await call(owner,`save_quote($1,$2,null,$3,'Repair','[{"name":"Work","quantity":1,"price":1000}]',0,'','[]',null,1000)`,[w,quote,lead]);await assert.rejects(save({quote}),stale);await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote]);await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,quote]);assert.equal((await row(await save({quote}))).quote_number,1)
}))
test('the customer gets day, arrival time and address once',()=>using(async({db,call,w,thread,save,move})=>{
 const id=await save(),request=randomUUID(),send=(key=request,expected=0,by=owner,job=id)=>call(by,'send_job($1,$2,$3,$4,$5)',[w,thread,key,job,expected]);assert.equal(await send(),'queued');assert.equal(await send(),'queued')
 assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,/^Job #1: AC service\nDay: \d+ \w+ \d{4}\nOur team arrives between 10:00 am and 12:00 pm\nAddress: 12 Example Road, Kothrud\nReply here/)
 await assert.rejects(send(randomUUID(),5),stale);await assert.rejects(send(randomUUID(),0,analyst),denied);await move(id,0,'done');await assert.rejects(send(randomUUID(),1),stale);await assert.rejects(send(randomUUID(),0,owner,await save({day:addDays(today,-1)})),stale)
}))
test('the list and the report know what is late',()=>using(async({db,call,w,ids,lead,save,move})=>{
 const late=await save({day:addDays(today,-2)}),now=await save(),slow=await save({day:addDays(today,-1),worker:null});await save({day:addDays(today,3)});await move(now,0,'done');await move(slow,0,'done');await move(await save(),0,'cancelled')
 const list=(tab:string,mine=false,by=owner)=>call<{counts:object,jobs:Job[]}>(by,'list_jobs($1,$2,$3,0)',[w,tab,mine]);assert.deepEqual((await list('late')).counts,{today:0,late:1,later:1,done:2});assert.deepEqual((await list('late')).jobs.map(j=>[j.id,j.late]),[[late,true]]);assert.equal((await list('done',true)).jobs.length,1);await assert.rejects(list('x'),bad)
 const report=(by=owner,days=7)=>call<Record<string,unknown>>(by,'job_report($1,$2)',[w,days]);assert.deepEqual(await report(),{planned:3,done:2,late:2,cancelled:1,nobody:1,workers:[{name:owner,planned:2,done:1,late:1}]});assert.deepEqual((await report(agent)).workers,[]);await assert.rejects(report(owner,5),bad);await assert.rejects(report(applicants.sunrise),denied)
 // Somebody who may no longer see the lead is pointed out, and an agent does not read a teammate's address.
 await db.query('update public.leads set assigned=$2 where id=$1',[lead,ids[agent]]);assert.equal((await call<Job[]>(agent,'lead_jobs($1,$2)',[w,lead])).find(j=>j.id===late)!.worker_name,'owner')
}))
