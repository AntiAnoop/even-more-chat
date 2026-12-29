import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {laterRecipes,problems} from '../shared/automation.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner}=people,bad={code:'22023'},today=dayIn('Asia/Kolkata')
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,me=(await d.db.query<{id:string}>('select id from auth.users where email=$1',[owner])).rows[0].id
 const template=randomUUID();await call(owner,"save_template($1,$2,null,'later_note','en','utility','Hello {{name}}, how was it?',$3)",[w,template,JSON.stringify({name:'Mira'})]);await call(owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 const steps=[{id:'t',type:'template',template,mapping:{name:{from:'name'}}}]
 const flow=async(trigger:object,first:object[]=[])=>{const id=randomUUID();await call(owner,"save_workflow($1,$2,null,'Later',$3)",[w,id,JSON.stringify({trigger:{type:'later',...trigger},steps:[...first,...steps]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id]);return id}
 let n=0;const lead=async(details:object={})=>{const id=randomUUID(),phone='+9198113400'+String(10+n);n++;await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,id,'Later '+n,phone]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,id,randomUUID()]);await db.query('update public.leads set details=$2 where id=$1',[id,JSON.stringify(details)]);return id}
 const order=async(of:string,ago:number,state='delivered')=>{const id=randomUUID();await db.query("insert into public.orders(tenant_id,id,number,lead_id,state,subtotal,total,created_by) values($1,$2,$3,$4,$5,100,100,$6)",[w,id,9000+n++,of,state,me])
   if(state==='delivered')await db.query("insert into public.order_events(tenant_id,order_id,kind,detail,at) values($1,$2,'state','delivered',clock_timestamp()-make_interval(days=>$3))",[w,id,ago]);return id}
 // Noon in India on a chosen day. The hour is forgotten, so the same day can be tried again.
 const at=async(day=today,hour='12:00')=>{await db.query('update public.workflows set last_slot=null');return (await db.query<{n:number}>('select crm_fake.later_events($1) n',[`${day}T${hour}:00+05:30`])).rows[0].n}
 const runs=async(id:string)=>(await db.query<{lead_id:string,state:string,reason:string|null}>('select lead_id,state,reason from crm_fake.runs where workflow_id=$1 order by started_at,id',[id])).rows
 const settle=async()=>{await db.query("update public.workflows set last_slot='infinity'");await runAutomations(db)}
 return {...d,w,me,flow,lead,order,at,runs,settle}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}

test('some days after a purchase each customer is written to once, and never after a return',()=>using(async({db,flow,lead,order,at,runs,settle})=>{
 const id=await flow({status:'after',wait:3}),good=await lead(),early=await lead(),old=await lead(),open=await lead(),sent=await lead()
 await order(good,3);await order(good,3);await order(early,2);await order(old,6);await order(open,3,'shipped');const back=await order(sent,3)
 assert.equal(await at(today,'08:30'),0);assert.equal(await at(today,'20:30'),0);assert.equal(await at(),2);assert.equal(await at(),0);assert.equal(await at(addDays(today,1)),1)
 // The goods came back between the event and the message.
 await db.query("update public.orders set state='returned' where id=$1",[back]);await settle();const all=await runs(id)
 assert.deepEqual(all.map(r=>r.lead_id).sort(),[good,early,sent].sort());assert.deepEqual(all.filter(r=>r.lead_id===sent).map(r=>[r.state,r.reason]),[['stopped','came_back']]);assert.equal(all.find(r=>r.lead_id===good)!.state,'done')
 assert.equal((await db.query("select from crm_fake.outbound_intents where lead_id=$1 and run_id is not null",[good])).rows.length,1)
}))
test('it runs once an hour, and the next hour catches up',()=>using(async({db,flow,lead,order})=>{
 await flow({status:'after',wait:3});await order(await lead(),3);const go=async(time:string)=>(await db.query<{n:number}>('select crm_fake.later_events($1) n',[`${today}T${time}:00+05:30`])).rows[0].n
 assert.equal(await go('10:05'),1);await order(await lead(),3);assert.equal(await go('10:25'),0);assert.equal(await go('11:35'),1)
}))
test('someone who came back, has something open or just wrote is not missed',()=>using(async({db,w,me,flow,lead,order,at,runs,settle})=>{
 const id=await flow({status:'quiet',wait:30}),gone=await lead(),again=await lead(),open=await lead(),late=await lead(),returned=await lead();for(const x of [gone,again,open,late,returned])await order(x,30);await order(again,5);await order(open,0,'confirmed')
 await db.query("insert into crm_fake.returns(tenant_id,id,order_id,kind,reason,created_by) select $1,gen_random_uuid(),id,'refund','size',$3 from public.orders where lead_id=$2",[w,returned,me])
 assert.equal(await at(),2);await order(late,0);await settle();assert.deepEqual((await runs(id)).map(r=>[r.lead_id===gone?'gone':'late',r.state,r.reason]).sort(),[['gone','done',null],['late','stopped','came_back']])
 // A longer silence starts nothing again, and the next purchase starts a new count.
 assert.equal(await at(addDays(today,1)),0);assert.equal(await at(addDays(today,30)),1)
}))
test('a yearly date is kept every year, also 29 February, and a future date waits',()=>using(async({db,w,flow,lead,at,runs,settle})=>{
 const field=randomUUID();await db.query("insert into public.lead_fields(tenant_id,id,label,kind,position) values($1,$2,'Birthday',$3,90)",[w,field,'date'])
 const id=await flow({status:'date',wait:0,field}),before=await flow({status:'date',wait:7,field}),mira=await lead({[field]:'1990-03-10'}),leap=await lead({[field]:'2000-02-29'}),ahead=await lead({[field]:'2029-03-10'});await lead({[field]:''});await lead()
 assert.equal(await at('2027-03-10'),1);assert.equal(await at('2027-03-10'),0);assert.equal(await at('2027-03-11'),0);assert.equal(await at('2027-03-03'),1);assert.equal(await at('2027-02-28'),1);assert.equal(await at('2028-02-28'),0);assert.equal(await at('2028-02-29'),1);assert.equal(await at('2029-03-10'),2)
 await settle();assert.deepEqual((await runs(id)).map(r=>r.lead_id).sort(),[mira,mira,leap,leap,ahead].sort());assert.deepEqual((await runs(before)).map(r=>r.lead_id),[mira])
 // A removed field starts nothing.
 await db.query('update public.lead_fields set archived=true where id=$1',[field]);assert.equal(await at('2030-03-10'),0)
}))
test('wrong numbers and missing dates are refused, and people who said stop are left alone',()=>using(async({db,call,w,flow,lead,order,at})=>{
 for(const t of [{},{status:'after'},{status:'after',wait:0},{status:'after',wait:731},{status:'after',wait:'3'},{status:'after',wait:1.5},{status:'quiet',wait:-1},{status:'date',wait:0},{status:'date',wait:0,field:randomUUID()},{status:'x',wait:1}])await assert.rejects(flow(t),bad,JSON.stringify(t))
 await flow({status:'after',wait:1});const no=await lead();await order(no,1);await call(owner,"record_consent($1,$2,$3,false,'Asked to stop')",[w,no,randomUUID()]);assert.equal((await db.query<{v:string}>('select public.consent_state($1,$2) v',[w,no])).rows[0].v,'withdrawn');assert.equal(await at(),0)
 const stop=await lead(),contact=randomUUID();await order(stop,1);await db.query("select crm_fake.ingest(phone,gen_random_uuid(),$1,'opt_out','STOP',now()) from crm_fake.numbers where tenant_id=$2",[contact,w]);await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');await db.query('update crm_fake.threads set lead_id=$2 where contact=$1',[contact,stop])
 assert.equal((await db.query<{v:string}>('select public.consent_state($1,$2) v',[w,stop])).rows[0].v,'stopped');assert.equal(await at(),0);await order(await lead(),1);assert.equal(await at(),1)
 const chosen=laterRecipes['Birthday or yearly date'].graph;assert.ok(problems(chosen).includes('Choose the date that starts this.'));assert.ok(problems({...chosen,trigger:{type:'later',status:'after'}}).includes('Write a number of days from 1 to 730.'))
}))
