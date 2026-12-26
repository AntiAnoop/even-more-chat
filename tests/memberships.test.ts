import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},today=dayIn('Asia/Kolkata')
type Row={id:string,version:number,plan:string,price:number,starts_on:string,ends_on:string,days_left:number,state:string,renewed:boolean,can_ask:boolean,due:{id:string,amount:number,state:string,due_on:string}|null}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['memberships','payments','visits'].map(key=>({key,shown})))]);await show(true)
 const lead=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id,gym=randomUUID(),plan=(id=gym,expected:number|null=null,price=300000,months=3,by=owner,name='Gym 3 months')=>call(by,"save_plan($1,$2,$3,$4,$5,$6,'')",[w,id,expected,name,price,months]);await plan()
 const start=async(begins=today,after:string|null=null,by=owner,id=randomUUID(),of=gym)=>{await call(by,'start_pass($1,$2,$3,$4,$5,$6)',[w,id,lead,of,after,begins]);return id},rows=(by=owner)=>call<Row[]>(by,'lead_passes($1,$2)',[w,lead]),row=async(id:string)=>(await rows()).find(p=>p.id===id)!
 const ends=async(id:string,day:string)=>{await db.query("update crm_fake.passes set starts_on=$2::date-89,ends_on=$2,created_at=created_at-interval '80 days' where id=$1",[id,day])}
 return {...d,w,lead,gym,plan,start,rows,row,ends,show}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('plans belong to managers, and a sold membership keeps its name and price',()=>using(async({call,w,gym,plan,start,row})=>{
 await plan();for(const who of [agent,analyst,applicants.sunrise])await assert.rejects(plan(randomUUID(),null,100,1,who),denied);for(const [price,months] of [[-1,1],[100,0],[100,61]])await assert.rejects(plan(randomUUID(),null,price,months,owner,'Other'),bad);await assert.rejects(plan(randomUUID()),{code:'23505'})
 const id=await start('2026-01-31');assert.deepEqual([(await row(id)).starts_on,(await row(id)).ends_on],['2026-01-31','2026-04-29']);await plan(gym,0,500000,12,owner,'Gym yearly');await assert.rejects(plan(gym,0),stale);assert.deepEqual([(await row(id)).plan,(await row(id)).price],['Gym 3 months',300000])
 await call(owner,'remove_plan($1,$2,1)',[w,gym]);assert.equal((await row(id)).plan,'Gym 3 months');await assert.rejects(start(),stale)
}))
test('a renewal follows the old one without a gap, only once',()=>using(async({call,w,start,row,rows,ends,show})=>{
 const id=await start();await start(today,null,owner,id);assert.equal((await rows()).length,1);assert.equal((await row(id)).state,'running');for(const who of [analyst,applicants.sunrise])await assert.rejects(start(today,null,who),denied)
 await ends(id,addDays(today,5));assert.equal((await row(id)).state,'ending');const next=await start(today,id);assert.equal((await row(next)).starts_on,addDays(today,6));assert.deepEqual([(await row(next)).state,(await row(id)).renewed],['ahead',true]);await assert.rejects(start(today,id),stale)
 // Cancelled by mistake: the old one can be renewed again. After the end it starts on the chosen day.
 await call(owner,'cancel_pass($1,$2,0)',[w,next]);await assert.rejects(call(owner,'cancel_pass($1,$2,1)',[w,next]),stale);assert.equal((await row(id)).renewed,false);await ends(id,addDays(today,-10));assert.equal((await row(await start(today,id))).starts_on,today)
 const list=(shown:string)=>call<{counts:Record<string,number>,passes:Row[]}>(owner,'list_passes($1,$2)',[w,shown]);assert.deepEqual((await list('running')).counts,{ending:0,running:1,ended:0});await assert.rejects(list('x'),bad);await show(false);await assert.rejects(start(),{code:'SC001'})
}))
test('its price is asked by UPI once, and cancelling stops asking',()=>using(async({db,call,w,start,row})=>{
 const id=await start();assert.equal((await row(id)).can_ask,false);await call(owner,"save_pay_setup($1,null,'Gym','gym@practice',true)",[w]);assert.equal((await row(id)).can_ask,true)
 const due=randomUUID(),ask=(entry:string,by=owner)=>call<string>(by,'pass_due($1,$2,0,$3)',[w,id,entry]);for(const who of [analyst,applicants.sunrise])await assert.rejects(ask(randomUUID(),who),denied);assert.equal(await ask(due),due);assert.equal(await ask(randomUUID()),due);assert.deepEqual([(await row(id)).due?.amount,(await row(id)).due?.due_on],[300000,today])
 await call(owner,'cancel_pass($1,$2,0)',[w,id]);assert.equal((await row(id)).due,null);assert.equal((await db.query('select 1 from crm_fake.dues where id=$1 and cancelled_at is not null',[due])).rows.length,1);await assert.rejects(ask(randomUUID()),stale)
}))
test('reminders come a week before, on the last day and the day after, and stop with a renewal',()=>using(async({db,call,w,lead,start,ends})=>{
 await db.query("update public.leads set phone='+919811112222' where id=$1",[lead]);await call(owner,"record_consent($1,$2,$3,true,'Practice form')",[w,lead,randomUUID()]);const t=randomUUID(),f=randomUUID();await call(owner,"save_template($1,$2,null,'membership_ends','en','utility','Hello {{name}}, your {{plan}} ends on {{date}}. Renew for {{price}}.',$3)",[w,t,JSON.stringify({name:'Sana',plan:'Gym',date:'5 January',price:'₹3,000'})]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 const from=(part:string)=>({from:'order',part}),graph=(trigger:object)=>JSON.stringify({trigger,steps:[{id:'a',type:'template',template:t,mapping:{name:{from:'name'},plan:from('plan'),date:from('ends'),price:from('price')}}]});await assert.rejects(call(owner,"save_workflow($1,$2,null,'M',$3)",[w,randomUUID(),graph({type:'membership'})]),bad);await assert.rejects(call(owner,"save_workflow($1,$2,null,'M',$3)",[w,randomUUID(),graph({type:'payment'})]),bad)
 await call(owner,"save_workflow($1,$2,null,'M',$3)",[w,f,graph({type:'membership',status:'soon'})]);await call(owner,'publish_workflow($1,$2,0)',[w,f])
 const id=await start(),end=addDays(today,7);await ends(id,end);const remind=async(day:string,hour='12:00')=>(await db.query<{n:number}>('select crm_fake.pass_reminders($1) n',[`${day}T${hour}:00+05:30`])).rows[0].n,sent=async()=>(await db.query<{body:string}>("select body from crm_fake.outbound_intents where body like '%Renew for%'")).rows.map(r=>r.body)
 assert.equal(await remind(addDays(today,-1)),0);assert.equal(await remind(today,'08:30'),0);assert.equal(await remind(today),1);assert.equal(await remind(addDays(today,1)),0);await runAutomations(db as never);assert.equal((await sent()).length,1);assert.match((await sent())[0],/your Gym 3 months ends on \d+ \w+.*\. Renew for ₹3,000\./)
 assert.equal(await remind(end),1);assert.equal(await remind(end),0);assert.equal(await remind(addDays(end,1)),1);assert.equal(await remind(addDays(end,2)),0)
 // Renewed between the reminder and the message: nothing leaves.
 await call(owner,'cancel_pass($1,$2,0)',[w,id]);const other=await start();await ends(other,end);assert.equal(await remind(today),1);await start(today,other);await runAutomations(db as never);assert.equal((await sent()).length,1);assert.equal(await remind(end),0)
 // Written down after it ended: nobody is told.
 const past=await start(addDays(today,-93));assert.ok(past);assert.equal(await remind(today),0)
}))
test('the report shows renewals and who stopped coming, and a joined lead keeps its memberships',()=>using(async({db,call,w,lead,start,ends,ids})=>{
 const a=await start();await ends(a,addDays(today,-5));await start(today,a);const b=await start();await ends(b,addDays(today,-3));await start()
 type R={running:number,ended:number,renewed:number,started:number,plans:unknown[],quiet:number,quiet_list:{name:string}[]};const report=(by=owner,days=30)=>call<R>(by,'renewal_report($1,$2)',[w,days]);let r=await report();assert.deepEqual([r.running,r.ended,r.renewed,r.started,r.plans,r.quiet],[2,2,1,1,[{name:'Gym 3 months',ended:2,renewed:1}],0]);await assert.rejects(report(owner,8),bad);await assert.rejects(report(applicants.sunrise),denied)
 const other=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name='Arjun Example'",[w])).rows[0].id;await db.query("insert into crm_fake.visits(tenant_id,id,lead_id,place,host,starts,ends,state,created_by,kind,with_name,service) select $1,gen_random_uuid(),$2,'Shop',$3,t,t+interval '1 hour','done',$3,'appointment','Priya','Haircut' from (select date_trunc('hour',now())-interval '70 days' t) x",[w,other,(ids as Record<string,string>)[owner]]);r=await report();assert.deepEqual([r.quiet,r.quiet_list[0].name],[1,'Arjun Example']);void lead
}))
