import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const bad={code:'22023'},{owner,manager,agent}=people
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w,ids}=d
 const clock=async()=>(await db.query<{day:number,hour:number}>("select extract(isodow from t)::int as day,extract(hour from t)::int as hour from (select clock_timestamp() at time zone (select time_zone from public.tenants where id=$1) t) x",[w])).rows[0]
 const flow=async(trigger:object,who=owner,steps:object[]=[{id:'a',type:'task',title:'Check in',days:0}])=>{
  const id=randomUUID();await call(who,"save_workflow($1,$2,null,'Weekly',$3)",[w,id,JSON.stringify({trigger:{type:'schedule',...trigger},steps})]);await call(who,'publish_workflow($1,$2,0)',[w,id])
  // As if it had been turned on yesterday.
  await db.query("update public.workflows set enabled_at=now()-interval '1 day' where id=$1",[id]);return id
 }
 const round=async()=>{for(let i=0;i<4;i++)await runAutomations(db as never)}
 const names=async(id:string)=>(await db.query<{name:string}>('select l.name from crm_fake.runs r join public.leads l on l.id=r.lead_id where r.workflow_id=$1 order by 1',[id])).rows.map(r=>r.name.split(' ')[0])
 return {...d,w,ids,clock,flow,round,names}
}
test('runs once a day for each matching lead, and leaves out people who sent STOP',async()=>{
 const {db,call,clock,flow,round,names,w}=await setup()
 try{
 const {day,hour}=await clock(),id=await flow({days:[day],hour});await round()
 assert.deepEqual(await names(id),['Arjun','Mira','Riya','Sana'])
 assert.equal((await db.query("select from public.tasks where title='Check in' and automated")).rows.length,4)
 await round();assert.equal((await names(id)).length,4)
 // A restart that forgot the time, or a changed hour, still never repeats a lead that day.
 await db.query('update public.workflows set last_slot=null');await round();assert.equal((await names(id)).length,4)
 // A new lead waits for the next chosen day.
 await call(owner,"capture_lead($1,gen_random_uuid(),'Late Example',null,null,null)",[w]);await round();assert.equal((await names(id)).length,4)
 }finally{await db.close()}
})
test('waits for the right day and hour, and never starts for a time before it was turned on',async()=>{
 const {db,clock,flow,round,names}=await setup()
 try{
 const {day,hour}=await clock(),other=day%7+1
 const wrong=await flow({days:[other],hour}),fresh=await flow({days:[day],hour});await db.query('update public.workflows set enabled_at=now() where id=$1',[fresh])
 const off=await flow({days:[day],hour});await db.query('update public.workflows set enabled=false where id=$1',[off])
 const later=hour<23?await flow({days:[day],hour:hour+1}):null,early=hour>3?await flow({days:[day],hour:hour-4}):null
 await round();for(const id of [wrong,fresh,off,later,early])if(id)assert.deepEqual(await names(id),[])
 }finally{await db.close()}
})
test('stage, tag and access decide which leads, and two schedules do not mix',async()=>{
 const {db,call,ids,w,clock,flow,round,names}=await setup()
 try{
 const {day,hour}=await clock(),days=[day],stage=(await db.query<{id:string}>("select id from public.pipeline_stages where name='Contacted' and tenant_id=$1",[w])).rows[0].id
 const mira=(await db.query<{id:string}>("select id from public.leads where name='Mira Example'")).rows[0].id
 await call(owner,"move_lead($1,$2,0,'Contacted')",[w,mira]);await db.query("update public.leads set tags='{weekly}' where name='Sana Example'")
 // Nobody has this one, so a manager cannot see it.
 await call(owner,"capture_lead($1,gen_random_uuid(),'Nobody Example',null,null,null)",[w])
 const byStage=await flow({days,hour,stage}),byTag=await flow({days,hour,tag:'Weekly '}),both=await flow({days,hour,stage,tag:'weekly'}),theirs=await flow({days,hour},manager)
 await round();assert.deepEqual(await names(byStage),['Mira']);assert.deepEqual(await names(byTag),['Sana']);assert.deepEqual(await names(both),[]);assert.deepEqual(await names(theirs),['Arjun','Mira','Riya','Sana']);void ids
 }finally{await db.close()}
})
test('settings that make no sense are refused',async()=>{
 const {db,call,w,flow}=await setup()
 try{
 for(const t of [{},{days:[],hour:9},{days:[1]},{days:[0],hour:9},{days:[8],hour:9},{days:[1,1],hour:9},{days:['1'],hour:9},{days:[1],hour:24},{days:[1],hour:9.5},{days:[1],hour:'9'},{days:1,hour:9},{days:[1],hour:9,stage:randomUUID()},{days:[1],hour:9,tag:'a\nb'}])await assert.rejects(flow(t),bad,JSON.stringify(t))
 await assert.rejects(flow({days:[1],hour:9},agent),{code:'42501'});await flow({days:[1,2,3,4,5,6,7],hour:0});void call;void w
 }finally{await db.close()}
})
