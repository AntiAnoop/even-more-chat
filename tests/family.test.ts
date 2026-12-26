import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {application} from '../shared/application.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},phone='+919811100077'
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d;await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['courses','applications','payments'].map(key=>({key,shown:true})))]);await call(owner,"save_pay_setup($1,null,'Demo Academy','demo@practice',true)",[w])
 const lead=async(name:string)=>(await db.query<{id:string,assigned:string|null}>('select id,assigned from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0],mira=(await lead('Mira Example')).id,arjun=(await lead('Arjun Example')).id,course=randomUUID(),a=randomUUID()
 await call(owner,"save_course($1,$2,null,'BBA',null,'{\"papers\":[\"Photo\",\"Marksheet\"]}')",[w,course]);await call(owner,"save_application($1,$2,null,$3,$4,null,'Mira Example','Meera',$5)",[w,a,mira,course,phone])
 const row=async(who=mira,by=owner)=>application.array().parse(await call(by,'lead_applications($1,$2)',[w,who])).find(x=>x.id===a),version=async()=>(await row())!.version
 const add=async(o:{who?:string,request?:string,phone?:string|null,name?:string,expected?:number}={})=>call(o.who??owner,'add_family($1,$2,$3,$4,$5,$6)',[w,a,o.expected??await version(),o.request??randomUUID(),o.name??'Meera Example',o.phone===undefined?phone:o.phone]),set=async(partner:string|null,papers=false,fees=false,who=owner)=>call(who,'set_family($1,$2,$3,$4,$5,$6)',[w,a,await version(),partner,papers,fees])
 const fee=async()=>{const id=randomUUID();await call(owner,'add_fees($1,$2,$3)',[w,a,JSON.stringify([{id,title:'Course fee',amount:500000,due_on:(await db.query<{d:string}>('select (crm_fake.today($1)+1)::text d',[w])).rows[0].d}])]);return id}
 return {...d,w,mira,arjun,course,a,row,version,add,set,fee,lead}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('the parent becomes a lead with the same teammate, once, and both see the application',()=>using(async({db,row,add,lead,w,version})=>{
 const request=randomUUID(),before=await version();await add({request});await add({request,expected:before});const meera=await lead('Meera Example'),first=await lead('Mira Example');assert.equal(meera.id,request);assert.equal(meera.assigned,first.assigned)
 const r=(await row())!;assert.deepEqual([r.partner,r.partner_name,r.partner_ok,r.papers_to_partner,r.fees_to_partner],[request,'Meera Example',false,false,false]);assert.equal((await row(request))!.id,r.id);assert.equal((await db.query('select 1 from public.leads where tenant_id=$1 and phone=$2',[w,phone])).rows.length,1)
}))
test('somebody who is already here is linked, and wrong people are refused',()=>using(async({db,row,add,set,arjun,mira,w,call,a})=>{
 await db.query('update public.leads set phone=$1 where id=$2',[phone,arjun]);await add();assert.equal((await row())!.partner,arjun);const own=(await db.query<{phone:string}>('select phone from public.leads where id=$1',[mira])).rows[0].phone??'+919811100055';await db.query('update public.leads set phone=$1 where id=$2',[own,mira]);await assert.rejects(add({phone:own}),{code:'AP004'})
 for(const o of [{phone:null},{phone:'12'},{name:' '},{name:'x'.repeat(81)}])await assert.rejects(add(o),bad,JSON.stringify(o));await assert.rejects(set(mira),bad);await assert.rejects(set(null,true),bad);await assert.rejects(set(randomUUID()),denied);await assert.rejects(add({expected:99}),stale)
 for(const who of [analyst,applicants.sunrise]){await assert.rejects(add({who}),denied);await assert.rejects(set(arjun,true,true,who),denied)}
 await assert.rejects(call(owner,'set_family($1,$2,0,null,false,false)',[w,a]),stale);await set(null);assert.equal((await row())!.partner,null)
}))
test('each message goes to the chosen person, and a change stops what waits for the other',()=>using(async({db,call,add,set,fee,w,a,version,mira,row})=>{
 const flow=async(trigger:object)=>{const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Flow '+JSON.stringify(trigger),JSON.stringify({trigger,steps:[{id:'w',type:'wait',minutes:60},{id:'k',type:'tag',tag:'told'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id])};await flow({type:'application',status:'offered'});await flow({type:'payment',status:'soon'})
 const p=randomUUID();await add({request:p});await set(p,true,false);await fee();await db.query('update crm_fake.dues set dated_on=dated_on-10');await call(owner,"move_application($1,$2,$3,'offered')",[w,a,await version()]);await db.query("select crm_fake.payment_reminders((crm_fake.today(t.id)+time '11:00') at time zone t.time_zone) from public.tenants t where t.id=$1",[w]);await runAutomations(db)
 const runs=async()=>(await db.query<{kind:string,lead_id:string,state:string}>("select e.kind,r.lead_id,r.state from crm_fake.runs r join crm_fake.automation_events e on e.tenant_id=r.tenant_id and e.id=r.event_id where e.kind in ('application','payment') order by 1")).rows
 assert.deepEqual(await runs(),[{kind:'application',lead_id:p,state:'waiting'},{kind:'payment',lead_id:mira,state:'waiting'}])
 // Now fees go to the parent and news to the student: neither waiting message is right any more.
 await set(p,false,true);assert.deepEqual((await runs()).map(r=>r.state),['stopped','stopped']);assert.equal((await row())!.fees_to_partner,true)
}))
test('papers and a payment can be asked in the chat of either, and in no other',()=>using(async({db,call,add,fee,w,a,arjun,row})=>{
 const p=randomUUID();await add({request:p});const thread=async(lead:string)=>(await db.query<{id:string}>('select id from crm_fake.threads where lead_id=$1',[lead])).rows[0].id
 // Arjun's chat becomes the parent's.
 const chat=await thread(arjun);await assert.rejects(call(owner,'ask_papers($1,$2,$3,$4)',[w,chat,randomUUID(),a]),stale);const due=await fee(),ask=(await call<{id:string}>(owner,'ask_payment($1,$2)',[w,due])).id,picture='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
 await assert.rejects(call(owner,'send_due($1,$2,$3,$4,$5)',[w,chat,randomUUID(),ask,picture]),stale);await db.query('update crm_fake.threads set lead_id=$1 where id=$2',[p,chat])
 assert.equal(await call(owner,'ask_papers($1,$2,$3,$4)',[w,chat,randomUUID(),a]),'queued');assert.equal(await call(owner,'send_due($1,$2,$3,$4,$5)',[w,chat,randomUUID(),ask,picture]),'queued');assert.equal((await call<unknown[]>(owner,'lead_dues($1,$2)',[w,p])).length,1);assert.ok(await row(p))
}))
test('the family stays with one teammate, and erasing or joining a person keeps the rest right',()=>using(async({db,call,add,set,w,ids,mira,lead,row,arjun})=>{
 const p=randomUUID();await add({request:p});await set(p,true,true);const give=async(who:string|null)=>call(owner,'assign_lead($1,$2,(select version from public.leads where id=$2),$3)',[w,mira,who])
 await give(null);assert.equal((await lead('Meera Example')).assigned,null);await give(ids[agent]);assert.equal((await lead('Meera Example')).assigned,ids[agent])
 // An agent who may open only one of them sees nothing of the other.
 assert.ok(await row(p,agent));await db.query("select set_config('app.uid',$1,false)",[ids[owner]]);await db.query('alter table public.leads disable trigger family_follows');await db.query('update public.leads set assigned=null where id=$1',[mira]);await db.query('alter table public.leads enable trigger family_follows');await db.query("select set_config('app.uid','',false)")
 assert.equal(await row(p,agent),undefined)
 // Joining the parent with a double of theirs keeps the link and the choices.
 await db.query('update public.leads set phone=$1 where id=$2',[phone,arjun]);const now=async(id:string)=>(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version
 await call(owner,'merge_leads($1,$2,$3)',[w,arjun,JSON.stringify({[arjun]:await now(arjun),[p]:await now(p)})]);assert.deepEqual([(await row())!.partner,(await row())!.fees_to_partner],[arjun,true])
 // Erased: their name and number leave the application, which stays.
 await call(owner,'erase_lead($1,$2,$3)',[w,arjun,await now(arjun)]);const r=(await row())!;assert.deepEqual([r.partner,r.parent,r.parent_phone,r.fees_to_partner,r.student],[null,null,null,false,'Mira Example'])
}))
