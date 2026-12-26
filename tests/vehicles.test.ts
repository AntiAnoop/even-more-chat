import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},carTaken={code:'DR001'},busy={code:'DR002'},today=dayIn('Asia/Kolkata')
type Drive={id:string,version:number,state:string,title:string,worker_name:string|null}
type Over={kind?:string,car?:string|null,name?:string,worker?:string|null,day?:string,from?:string,till?:string,pickup?:boolean,address?:string|null}
const parts=[{name:'Ex-showroom',quantity:1,price:70000000},{name:'RTO tax',quantity:1,price:7000000}]
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w,ids}=x,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['vehicles','drives','quotes'].map(key=>({key,shown})))]);await show(true)
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0]
 const vehicle=async(o:{name?:string,facts?:object,parts?:unknown,cars?:number|null}={},id:string=randomUUID(),expected:number|null=null,by=owner)=>{await call(by,'save_vehicle($1,$2,$3,$4,$5,$6,$7)',[w,id,expected,o.name??'City Hatch',JSON.stringify(o.facts??{variant:'VX',colours:'Red, white'}),JSON.stringify(o.parts??parts),o.cars===undefined?1:o.cars]);return id}
 const car=await vehicle(),save=async(o:Over={},id:string=randomUUID(),expected:number|null=null,by=owner,who=lead)=>{const service=o.kind==='service';await call(by,"save_drive($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'Call first')",[w,id,expected,who,o.kind??'drive',o.car===undefined?service?null:car:o.car,o.name??(service?'Old scooter':null),o.worker===undefined?null:o.worker,o.day??today,o.from??'10:00',o.till??'11:00',o.pickup??false,o.address??null]);return id}
 const row=async(id:string)=>(await call<Drive[]>(owner,'lead_drives($1,$2)',[w,lead])).find(d=>d.id===id)!,move=(id:string,expected:number,to:string,by=owner)=>call(by,'move_drive($1,$2,$3,$4)',[w,id,expected,to])
 return {...x,ids,w,lead,thread,car,vehicle,save,row,move,show}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
test('a vehicle has its price in parts, and only managers change it',()=>using(async({call,w,vehicle,car,thread,db,save,row})=>{
 await vehicle({},car);await assert.rejects(vehicle({cars:2},car),stale);await assert.rejects(vehicle(),{code:'23505'});await vehicle({facts:{}});await vehicle({cars:2},car,0);await assert.rejects(vehicle({},car,0),stale)
 for(const o of [{name:' '},{parts:[]},{parts:[{...parts[0],quantity:2}]},{parts:[{...parts[0],price:-1}]},{cars:21},{cars:null},{facts:{variant:'x'.repeat(41)}}])await assert.rejects(vehicle({name:'Other',...o}),bad,JSON.stringify(o));for(const by of [agent,analyst,applicants.sunrise])await assert.rejects(vehicle({name:'Other'},randomUUID(),null,by),denied)
 const request=randomUUID(),send=(by=owner)=>call(by,'send_vehicle($1,$2,$3,$4)',[w,thread,request,car]);assert.equal(await send(),'queued');assert.equal(await send(),'queued');await assert.rejects(send(analyst),denied);assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,/^City Hatch VX\nColours: Red, white\n\nEx-showroom: ₹7,00,000\nRTO tax: ₹70,000\nOn-road price: ₹7,70,000\n/)
 const d=await save();await call(owner,'remove_vehicle($1,$2,1)',[w,car]);assert.equal((await row(d)).title,'City Hatch VX')
}))
test('one test car and one person are never in two places',()=>using(async({ids,save,vehicle,car,row,move,call,w})=>{
 const me=ids[owner],a=await save({worker:me});await save({worker:me},a);await assert.rejects(save({from:'10:30',till:'11:30'}),carTaken);await save({from:'11:00',till:'12:00'});await save({from:'09:30',till:'10:00'})
 const other=await vehicle({name:'Big SUV',cars:3});await assert.rejects(save({car:other,worker:me,from:'10:30',till:'11:30'}),busy);await assert.rejects(save({kind:'service',worker:me}),busy);await save({car:other,worker:me,day:addDays(today,1)});assert.equal((await call<unknown[]>(owner,'drive_times($1,$2,$3,null)',[w,car,today])).length,3)
 // Three cars: the fullest half hour decides, not how many drives touch this time.
 for(const [from,till] of [['14:00','14:30'],['14:30','15:00'],['15:00','15:30'],['14:00','15:30']])await save({car:other,from,till});await save({car:other,from:'14:00',till:'16:00'});await assert.rejects(save({car:other,from:'15:00',till:'16:00'}),carTaken)
 await move(a,0,'cancelled');const b=await save();await assert.rejects(move(a,1,'planned'),carTaken);await move(b,0,'missed');await move(a,1,'planned');assert.equal((await row(a)).worker_name,owner);await save({kind:'service'});await save({kind:'service'})
}))
test('odd drives are refused, and each step has its rules',()=>using(async({save,vehicle,move,show,ids})=>{
 const none=await vehicle({name:'No test car',cars:0});await assert.rejects(save({car:none}),carTaken)
 for(const o of [{kind:'x'},{car:null},{kind:'service',name:' '},{from:'10:10'},{till:'10:00'},{till:'14:30'},{pickup:true},{kind:'service',car:none},{day:'2200-01-01'}] as Over[])await assert.rejects(save(o),bad,JSON.stringify(o))
 for(const worker of [ids[analyst],randomUUID()])await assert.rejects(save({worker}),stale);await assert.rejects(save({car:randomUUID()}),stale);for(const by of [analyst,applicants.sunrise])await assert.rejects(save({},randomUUID(),null,by),denied)
 const a=await save({day:addDays(today,1),pickup:true,address:'12 Example Road'});await assert.rejects(move(a,0,'done'),bad);await assert.rejects(move(a,0,'planned'),bad);await save({},a,0);await move(a,1,'done');await assert.rejects(save({},a,2),stale);await assert.rejects(move(a,2,'cancelled'),bad);await show(false);await assert.rejects(save({from:'16:00',till:'17:00'}),{code:'SC001'})
}))
test('the customer gets the time once, and the report shows who bought',()=>using(async({db,call,w,thread,lead,save,move,ids})=>{
 const a=await save({worker:ids[agent]}),s=await save({kind:'service',pickup:true,address:'12 Example Road'}),request=randomUUID(),send=(id:string,key:string=randomUUID(),by=owner)=>call(by,'send_drive($1,$2,$3,$4,0)',[w,thread,key,id]),text=async(id:string)=>(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[id])).rows[0].body
 assert.equal(await send(a,request),'queued');assert.equal(await send(a,request),'queued');assert.match(await text(request),/^Test drive #1: City Hatch VX\nDay: .*\nTime: 10:00 am to 11:00 am\nPlease keep/);const two=randomUUID();await send(s,two);assert.match(await text(two),/^Service #2: Old scooter\n[^]*We collect it from and bring it back to: 12 Example Road\n/);await assert.rejects(send(a,randomUUID(),analyst),denied)
 await move(a,0,'done');await move(s,0,'done');await assert.rejects(send(a),stale);const report=(by=owner,days=30)=>call<Record<string,unknown>>(by,'drive_report($1,$2)',[w,days]);assert.deepEqual(await report(),{people:1,bought:0,missed:0,services:1,models:[{name:'City Hatch VX',people:1,bought:0}],staff:[{name:agent,people:1,bought:0}]})
 const quote=randomUUID();await call(owner,`save_quote($1,$2,null,$3,'City Hatch','[{"name":"Car","quantity":1,"price":1000}]',0,'','[]',null,1000)`,[w,quote,lead]);await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote]);await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,quote]);assert.equal((await report()).bought,1);assert.deepEqual((await report(agent)).staff,[]);await assert.rejects(report(owner,8),bad);await assert.rejects(report(applicants.sunrise),denied)
 assert.deepEqual((await call<{counts:object}>(owner,"list_drives($1,'past',false,0)",[w])).counts,{today:0,coming:0,open:0,past:2});await assert.rejects(call(owner,"list_drives($1,'x',false,0)",[w]),bad)
}))
