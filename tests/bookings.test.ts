import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},taken={code:'BK001'},today=dayIn('Asia/Kolkata'),d=(n:number)=>addDays(today,n)
type Booking={id:string,version:number,number:number,state:string,hold_over:boolean,quote_number:number|null}
type Over={from?:number,to?:number,hold?:number|null,quote?:string|null,people?:number|null,place?:string|null}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['bookings','quotes'].map(key=>({key,shown})))]);await show(true)
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0]
 const row=async(id:string)=>(await call<Booking[]>(owner,'lead_bookings($1,$2)',[w,lead])).find(b=>b.id===id)!,limit=(n:number|null,by=owner)=>call(by,'set_day_limit($1,$2)',[w,n])
 const save=async(o:Over={},id:string=randomUUID(),expected:number|null=null,by=owner)=>{const from=o.from??5;await call(by,"save_booking($1,$2,$3,$4,'Sharma wedding',$5,$6,$7,$8,$9,$10,'Two halls')",[w,id,expected,lead,o.place===undefined?'Goa':o.place,d(from),d(o.to??from),o.people===undefined?200:o.people,o.quote??null,o.hold??null]);return id}
 const move=(id:string,expected:number,to:string,by=owner)=>call(by,'move_booking($1,$2,$3,$4)',[w,id,expected,to])
 const quote=async(state:string,place:string|null='Goa')=>{const id=randomUUID();await call(owner,`save_quote($1,$2,null,$3,'Wedding','[{"name":"Hall","quantity":1,"price":1000}]',0,'','["Mehndi","Wedding"]',null,1000,$4)`,[w,id,lead,place]);if(state!=='draft')await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,id]);if(!['draft','sent'].includes(state))await call(owner,'decide_quote($1,$2,1,$3,null)',[w,id,state]);return id}
 return {...x,w,lead,thread,row,limit,save,move,quote,show}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
test('one date goes to one customer, and a hold opens it again',()=>using(async({db,call,w,save,row,limit,move})=>{
 await save();await save();await limit(1);await assert.rejects(save(),taken);const a=await save({from:10,to:12,hold:24});await save({from:10,to:12,hold:24},a);for(const o of [{from:12},{from:9,to:10},{from:8,to:20}])await assert.rejects(save(o),taken);await save({from:13});await save({from:10,to:12,hold:72},a,0)
 await db.query("update crm_fake.bookings set held_until=now()-interval '1 minute' where id=$1",[a]);assert.equal((await row(a)).hold_over,true);const b=await save({from:11});await assert.rejects(move(a,1,'booked'),taken);await move(b,0,'cancelled');await move(a,1,'booked');await assert.rejects(move(b,1,'booked'),taken)
 const days=await call<{per_day:number,days:{day:string,booked:number,held:number}[]}>(owner,'booking_days($1,$2)',[w,d(10)]);assert.equal(days.per_day,1);assert.equal(days.days.find(x=>x.day===d(10))?.booked,1);await limit(null);await save({from:10})
 for(const by of [agent,analyst,applicants.sunrise])await assert.rejects(limit(2,by),denied);await assert.rejects(limit(0),bad);await db.query("delete from crm_fake.booking_rules");await db.query("update public.tenants set category='events' where id=$1",[w]);await assert.rejects(save({from:10}),taken)
}))
test('odd bookings are refused, and a trip runs to its end',()=>using(async({save,move,show})=>{
 for(const o of [{from:5,to:4},{from:0,to:61},{people:0},{hold:5},{place:'x'.repeat(61)}] as Over[])await assert.rejects(save(o),bad,JSON.stringify(o));for(const by of [analyst,applicants.sunrise])await assert.rejects(save({},randomUUID(),null,by),denied)
 const id=await save({from:0,to:2,people:null,place:null});await move(id,0,'running');await assert.rejects(move(id,1,'cancelled'),bad);await move(id,1,'done');await assert.rejects(move(id,1,'running'),stale);await move(id,2,'running');await assert.rejects(move(await save(),0,'done'),bad);await assert.rejects(save({},id,3),stale);await show(false);await assert.rejects(save(),{code:'SC001'})
}))
test('a quote gives one booking, confirmed only after a yes',()=>using(async({call,w,save,move,row,quote})=>{
 const sent=await quote('sent'),no=await quote('refused'),yes=await quote('accepted');await assert.rejects(save({quote:sent}),{code:'BK002'});await assert.rejects(save({quote:no,hold:24}),{code:'BK002'});const held=await save({quote:sent,hold:24});await assert.rejects(move(held,0,'booked'),{code:'BK002'});await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,sent]);await move(held,0,'booked');assert.equal((await row(held)).quote_number,1)
 const first=await save({quote:yes});await assert.rejects(save({quote:yes}),{code:'BK003'});await move(first,0,'cancelled');await save({quote:yes});await assert.rejects(move(first,1,'booked'),{code:'BK003'});await quote('sent','Manali');await quote('draft')
 const report=(by=owner,days=30)=>call<Record<string,unknown>>(by,'booking_report($1,$2)',[w,days]);assert.deepEqual(await report(),{sent:4,booked:2,worth:2000,places:[{name:'Goa',sent:3,booked:2},{name:'Manali',sent:1,booked:0}],makers:[{name:owner,sent:4,booked:2}],months:[{name:today.slice(0,7),sent:4,booked:2}]});assert.deepEqual((await report(agent)).makers,[]);await assert.rejects(report(owner,8),bad);await assert.rejects(report(applicants.sunrise),denied)
}))
test('the customer gets the dates and the plan of each day once',()=>using(async({db,call,w,thread,save,quote,move})=>{
 const id=await save({from:5,to:6,quote:await quote('accepted')}),request=randomUUID(),send=(key=request,expected=0,by=owner)=>call(by,'send_booking($1,$2,$3,$4,$5)',[w,thread,key,id,expected]);assert.equal(await send(),'queued');assert.equal(await send(),'queued');assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,/^Booking #1: Sharma wedding\nPlace: Goa\nFrom .* to .*\nPeople: 200\n\nDay 1: Mehndi\nDay 2: Wedding\n\nYour booking is confirmed\./)
 await assert.rejects(send(randomUUID(),3),stale);await assert.rejects(send(randomUUID(),0,analyst),denied);await move(id,0,'cancelled');await assert.rejects(send(randomUUID(),1),stale);assert.deepEqual((await call<{counts:object}>(owner,"list_bookings($1,'past',0)",[w])).counts,{held:0,coming:0,now:0,past:1});await assert.rejects(call(owner,"list_bookings($1,'x',0)",[w]),bad)
}))
