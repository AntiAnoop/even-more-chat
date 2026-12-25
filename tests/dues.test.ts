import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise
const denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'},money={code:'PY003'},over={code:'PY002'},used={code:'PY001'}
type Row={id:string,version:number,state:string,paid:number,amount:number,entries:{id:string,undone:boolean}[]}
export const dot='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
export async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])])
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select id,lead_id from crm_fake.threads where tenant_id=$1 and lead_id=(select id from public.leads where name='Mira Example')",[w])).rows[0]
 await call(owner,"save_pay_setup($1,null,'Green Park Homes','greenpark@practice',true)",[w])
 const add=(who:string,id:string,amount=5000000,due='2027-01-05',title='Booking amount')=>call(who,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify([{id,title,amount,due_on:due}])])
 const pay=(who:string,due:string,amount:number,ref:string|null,o:{entry?:string,method?:string,extra?:boolean,day?:string}={})=>call(who,'record_payment($1,$2,$3,$4,$5,$6,$7,$8)',[w,o.entry??randomUUID(),due,amount,o.method??'upi',ref,o.day??'2026-01-05',o.extra??false])
 const rows=(who=owner)=>call<Row[]>(who,'lead_dues($1,$2)',[w,lead]),row=async(id:string)=>(await rows()).find(r=>r.id===id)!
 return {...d,w,lead,thread,add,pay,rows,row}
}
test('a due is asked for, claimed, part paid, paid, taken back and refunded',async()=>{
 const {call,w,thread,add,pay,row,db}=await setup(),a=randomUUID(),b=randomUUID()
 await add(owner,a);await add(owner,a);await add(owner,b)
 const ask=await call<{id:string,code:string,amount:number}>(owner,'ask_payment($1,$2)',[w,a]);assert.equal(ask.amount,5000000);assert.equal((await call<{id:string}>(owner,'ask_payment($1,$2)',[w,a])).id,ask.id)
 const request=randomUUID();for(let i=0;i<2;i++)assert.equal(await call(owner,'send_due($1,$2,$3,$4,$5)',[w,thread,request,ask.id,dot]),'queued')
 assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,new RegExp('₹50,000[^]*'+ask.code+'[^]*Practice only'))
 await call(owner,'claim_payment($1,$2,true)',[w,a]);assert.equal((await call<{dues:unknown[]}>(owner,"list_dues($1,'claimed','',0)",[w])).dues.length,1)
 const entry=randomUUID();await pay(owner,a,2000000,'4123 4567 8901',{entry});await pay(owner,a,2000000,'412345678901',{entry});assert.deepEqual([(await row(a)).state,(await row(a)).paid],['part',2000000])
 await assert.rejects(pay(owner,b,2000000,'412345678901'),{code:'PY001'});assert.equal((await row(b)).paid,0)
 await assert.rejects(pay(owner,a,4000000,'REF2'),{code:'PY002'});await pay(owner,a,4000000,'REF2',{extra:true});assert.equal((await row(a)).state,'paid')
 const back=randomUUID();await assert.rejects(call(owner,"add_refund($1,$2,$3,6000100,'2027-02-01')",[w,back,a]),{code:'PY002'});await call(owner,"add_refund($1,$2,$3,1000000,'2027-02-01')",[w,back,a])
 await assert.rejects(call(owner,'undo_payment($1,$2)',[w,(await row(a)).entries[1].id]).then(()=>call(owner,'undo_payment($1,$2)',[w,entry])),{code:'PY003'})
 await pay(owner,back,1000000,'OUT1');await assert.rejects(pay(owner,back,100,'OUT2',{extra:true}),{code:'PY002'})
 await assert.rejects(call(owner,'cancel_due($1,$2,0)',[w,a]),{code:'PY003'});await call(owner,'cancel_due($1,$2,0)',[w,b]);assert.equal((await row(b)).state,'cancelled')
 await call(owner,'section_use($1)',[w]);await call(owner,"list_dues($1,'refunds','book',0)",[w])
})

type D=Awaited<ReturnType<typeof setup>>
type Sums={open:number,overdue:number,received:number,refunds:number,claimed:number}
type Listed={dues:{id:string,lead_id:string,kind:string,state:string,amount:number,paid:number,claimed:boolean}[],sums:Sums}
const far='2099-01-05',tables=['payment_accounts','dues','payment_entries','payment_references','payment_requests','payment_events']
const using=async(work:(d:D)=>Promise<void>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
// Everything the payments tables hold, to show that a refusal changed nothing.
const held=async(d:D)=>{const all:Record<string,string>={};for(const t of tables)all[t]=(await d.db.query<{v:string}>(`select coalesce(string_agg(x::text,'|' order by x::text),'') v from crm_fake.${t} x`)).rows[0].v;return all}
const refused=async(d:D,name:string,work:()=>Promise<unknown>,why:{code:string|RegExp})=>{const before=await held(d);await assert.rejects(work(),why,name);assert.deepEqual(await held(d),before,name+' changed something')}
const version=async(d:D,id:string)=>(await d.db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version
const give=async(d:D,id:string,who:string|null)=>(await d.db.query('select from public.leads where id=$1 and assigned is not distinct from $2::uuid',[id,who&&d.ids[who]])).rows.length||d.call(owner,'assign_lead($1,$2,$3,$4)',[d.w,id,await version(d,id),who&&d.ids[who]])
const another=async(d:D,name='Other buyer',who:string|null=agent)=>{const id=randomUUID();await d.call(owner,'capture_lead($1,$2,$3,null,null,$4)',[d.w,id,name,who&&d.ids[who]]);return id}
const right=(d:D,on:boolean)=>d.call(owner,"set_right($1,$2,'payments',$3)",[d.w,d.ids[agent],on])
const refund=(d:D,who:string,id:string,due:string,amount:number,day=far)=>d.call(who,'add_refund($1,$2,$3,$4,$5)',[d.w,id,due,amount,day])
const undo=(d:D,who:string,entry:string)=>d.call(who,'undo_payment($1,$2)',[d.w,entry])
const ask=(d:D,due:string,who=owner)=>d.call<{id:string,code:string,amount:number,vpa:string,payee:string}>(who,'ask_payment($1,$2)',[d.w,due])
const list=(d:D,which:string,who=owner,search='',skip=0)=>d.call<Listed>(who,'list_dues($1,$2,$3,$4)',[d.w,which,search,skip])
const change=(d:D,due:string,v:number|null,title:string|null,amount:number|null,day:string|null=far,who=owner)=>d.call(who,'change_due($1,$2,$3,$4,$5,$6)',[d.w,due,v,title,amount,day])
const cancel=(d:D,due:string,v:number|null,who=owner)=>d.call(who,'cancel_due($1,$2,$3)',[d.w,due,v])
const show=async(d:D,shown:boolean,w=d.w,who=owner)=>d.call(who,'save_sections($1,$2,$3)',[w,(await d.call<{version:number}>(who,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'payments',shown}])])

test('another workspace cannot use these IDs, alone or mixed with its own',()=>using(async d=>{
 const {w,call,lead,thread,add,pay}=d,due=randomUUID(),entry=randomUUID(),back=randomUUID(),deal=randomUUID()
 await add(owner,due);await pay(owner,due,2000000,'REF1',{entry});await refund(d,owner,back,due,1000000);const {id:request}=await ask(d,due)
 await call(owner,"save_deal($1,$2,$3,null,'Flat',null,null)",[w,lead,deal]).catch(async()=>{await d.db.query("insert into public.deals(tenant_id,id,lead_id,title,created_by) values($1,$2,$3,'Flat',$4)",[w,deal,lead,d.ids[owner]])})
 const mine=await call(stranger,"create_workspace('Stranger')"),own=randomUUID(),theirs=randomUUID()
 await show(d,true,mine,stranger);await call(stranger,"save_pay_setup($1,null,'Stranger','stranger@practice',true)",[mine])
 await call(stranger,"capture_lead($1,$2,'Own buyer',null,null,null)",[mine,own])
 const plan=(id:string)=>JSON.stringify([{id,title:'Taken',amount:100,due_on:far}]);await call(stranger,'add_dues($1,$2,null,$3)',[mine,own,plan(theirs)])
 for(const [space,name] of [[w,'their workspace'],[mine,'own workspace, foreign IDs']] as const){
  const calls:[string,unknown[]][]=[['add_dues($1,$2,null,$3)',[space,lead,plan(randomUUID())]],["change_due($1,$2,0,'Taken',100,'2099-01-01')",[space,due]],['cancel_due($1,$2,0)',[space,back]],
   ["record_payment($1,gen_random_uuid(),$2,100,'cash',null,'2026-01-05',false)",[space,due]],['undo_payment($1,$2)',[space,entry]],["add_refund($1,gen_random_uuid(),$2,100,'2099-01-01')",[space,due]],
   ['ask_payment($1,$2)',[space,due]],['send_due($1,$2,gen_random_uuid(),$3,$4)',[space,thread,request,dot]],['claim_payment($1,$2,true)',[space,due]],['lead_dues($1,$2)',[space,lead]]]
  if(space===w)calls.push(['pay_setup($1)',[w]],["save_pay_setup($1,0,'Thief','thief@practice',true)",[w]],["list_dues($1,'open','',0)",[w]])
  for(const [sql,args] of calls)await refused(d,sql+' with '+name,()=>call(stranger,sql,args),denied)
 }
 // Their own lead with a deal from here, and the other way round.
 await refused(d,'a foreign deal',()=>call(stranger,'add_dues($1,$2,$3,$4)',[mine,own,deal,plan(randomUUID())]),stale)
 await refused(d,'a foreign due under an own lead',()=>call(owner,'add_dues($1,$2,null,$3)',[w,own,plan(randomUUID())]),denied)
 for(const which of ['open','overdue','claimed','paid','refunds'])assert.ok((await call<Listed>(stranger,'list_dues($1,$2,\'\',0)',[mine,which])).dues.every(x=>x.id===theirs),which)
 // The same IDs and the same bank reference may exist in two workspaces without touching each other.
 await call(stranger,'add_dues($1,$2,null,$3)',[mine,own,plan(due)]);await call(stranger,"record_payment($1,$2,$3,100,'upi','REF1','2026-01-05',false)",[mine,entry,due])
 assert.deepEqual([(await d.row(due)).paid,(await d.row(due)).amount],[2000000,5000000])
}))
test('IDs of one lead do not work for another lead of the same workspace',()=>using(async d=>{
 const {w,call,lead,add,pay}=d,a=randomUUID(),b=randomUUID(),entry=randomUUID(),other=await another(d),deal=randomUUID()
 await add(owner,a);const plan=JSON.stringify([{id:b,title:'Booking amount',amount:5000000,due_on:far}]);await call(owner,'add_dues($1,$2,null,$3)',[w,other,plan])
 await d.db.query("insert into public.deals(tenant_id,id,lead_id,title,created_by) values($1,$2,$3,'Flat',$4)",[w,deal,other,d.ids[owner]])
 await refused(d,'a deal of the other lead',()=>call(owner,'add_dues($1,$2,$3,$4)',[w,lead,deal,JSON.stringify([{id:randomUUID(),title:'x',amount:100,due_on:far}])]),stale)
 await refused(d,'the due ID of the other lead',()=>call(owner,'add_dues($1,$2,null,$3)',[w,lead,plan]),stale)
 await pay(owner,a,2000000,'REF1',{entry});await refused(d,'an entry ID on another due',()=>pay(owner,b,2000000,'REF1',{entry}),stale)
 await refused(d,'a due as the refund ID',()=>refund(d,owner,b,a,100),stale);await refused(d,'a refund of nothing',()=>refund(d,owner,randomUUID(),b,100),over)
 const q=await ask(d,b);await refused(d,'a request in the wrong chat',()=>call(owner,'send_due($1,$2,$3,$4,$5)',[w,d.thread,randomUUID(),q.id,dot]),stale)
 assert.equal((await d.db.query('select from crm_fake.outbound_intents where body like $1',['%'+q.code+'%'])).rows.length,0)
}))
test('each role does only what it may, and the right to record comes and goes',()=>using(async d=>{
 const {w,call,add,pay,row,ids,lead}=d,due=randomUUID(),entry=randomUUID(),back=randomUUID();await give(d,lead,agent)
 await add(agent,due);await add(manager,randomUUID());await refused(d,'an analyst adds',()=>add(analyst,randomUUID()),denied)
 for(const who of [manager,agent,analyst])await refused(d,who+' changes the UPI ID',()=>call(who,"save_pay_setup($1,0,'x','x1@practice',true)",[w]),denied)
 for(const [who,may] of [[owner,true],[manager,true],[agent,false],[analyst,false]] as const)assert.equal((await call<{may_record:boolean}>(who,'pay_setup($1)',[w])).may_record,may,who)
 for(const who of [agent,analyst])await refused(d,who+' records',()=>pay(who,due,100,'REF0'),denied)
 await assert.rejects(call(manager,"set_right($1,$2,'payments',true)",[w,ids[agent]]),denied)
 for(const who of [manager,analyst])await assert.rejects(call(owner,"set_right($1,$2,'payments',true)",[w,ids[who]]),bad)
 await right(d,true);assert.equal((await call<{may_record:boolean}>(agent,'pay_setup($1)',[w])).may_record,true)
 await pay(agent,due,3000000,'REF1',{entry});await pay(manager,due,100000,'REF2')
 // Giving money back stays with owners and managers, also for an agent who records.
 await refused(d,'an agent refunds',()=>refund(d,agent,randomUUID(),due,100),denied);await refund(d,manager,back,due,100000)
 await refused(d,'an agent records a refund',()=>pay(agent,back,100,'REF3'),denied);await refused(d,'an agent cancels a refund',()=>cancel(d,back,0,agent),denied)
 const out=randomUUID();await pay(manager,back,100,'REF4',{entry:out});await refused(d,'an agent takes back a refund entry',()=>undo(d,agent,out),denied);await undo(d,manager,out);await cancel(d,back,0,manager)
 // Seeing is wider than changing.
 await call(owner,"set_right($1,$2,'see_all',true)",[w,ids[analyst]]);assert.equal((await d.rows(analyst)).length,3)
 for(const [name,work] of [['change',()=>change(d,due,0,'x',5000000,far,analyst)],['cancel',()=>cancel(d,due,0,analyst)],['ask',()=>ask(d,due,analyst)],['claim',()=>call(analyst,'claim_payment($1,$2,true)',[w,due])],['undo',()=>undo(d,analyst,entry)],['refund',()=>refund(d,analyst,randomUUID(),due,100)]] as const)await refused(d,'an analyst: '+name,work,denied)
 // Without the lead the right is worth nothing.
 await give(d,lead,null)
 for(const [name,work] of [['see',()=>d.rows(agent)],['record',()=>pay(agent,due,100,'REF5')],['undo',()=>undo(d,agent,entry)],['ask',()=>ask(d,due,agent)],['claim',()=>call(agent,'claim_payment($1,$2,true)',[w,due])],['add',()=>add(agent,randomUUID())],['change',()=>change(d,due,0,'x',5000000,far,agent)],['cancel',()=>cancel(d,due,0,agent)]] as const)await refused(d,'an agent without the lead: '+name,work,denied)
 assert.deepEqual((await list(d,'open',agent)).sums,{open:0,overdue:0,received:0,refunds:0,claimed:0})
 await give(d,lead,agent);await undo(d,agent,entry);await right(d,false)
 await refused(d,'the right was taken away',()=>pay(agent,due,100,'REF6'),denied);await refused(d,'undo without the right',()=>undo(d,agent,entry),denied);assert.equal((await row(due)).paid,100000)
 await call(owner,"set_access($1,$2,'manager','south')",[w,ids[manager]])
 for(const [name,work] of [['see',()=>d.rows(manager)],['record',()=>pay(manager,due,100,'REF7')],['refund',()=>refund(d,manager,randomUUID(),due,100)],['add',()=>add(manager,randomUUID())],['ask',()=>ask(d,due,manager)]] as const)await refused(d,'a manager of another team: '+name,work,denied)
 assert.equal((await list(d,'open',manager)).dues.length,0)
 await right(d,true);await call(owner,'remove_agent($1,$2,false)',[w,ids[agent]])
 for(const [name,work] of [['see',()=>d.rows(agent)],['list',()=>list(d,'open',agent)],['setup',()=>call(agent,'pay_setup($1)',[w])],['record',()=>pay(agent,due,100,'REF8')],['undo',()=>undo(d,agent,entry)],['add',()=>add(agent,randomUUID())]] as const)await refused(d,'a removed member: '+name,work,denied)
}))
test('the right to record payments ends when the person leaves or gets another role',()=>using(async d=>{
 const {w,call,ids}=d,may=async()=>(await call<Record<string,{payments:boolean}>>(owner,'member_rights($1)',[w]))[ids[agent]].payments
 await right(d,true);await call(owner,"set_access($1,$2,'analyst','north')",[w,ids[agent]]);await call(owner,"set_access($1,$2,'agent','north')",[w,ids[agent]]);const role=await may()
 await right(d,true);await call(owner,'remove_agent($1,$2,false)',[w,ids[agent]]);await call(agent,'join_workspace($1)',[await call(owner,'invite_agent($1,$2)',[w,agent])]);const left=await may()
 assert.deepEqual({role,left},{role:false,left:false})
}))
test('the tables cannot be reached directly and entries are never changed',()=>using(async d=>{
 const {db,as,ids,add,pay}=d,due=randomUUID(),entry=randomUUID();await add(owner,due);await pay(owner,due,100,'REF1',{entry})
 for(const who of [owner,manager,agent,analyst,stranger])for(const t of tables)for(const sql of ['select * from','delete from'])await assert.rejects(as(ids[who],tx=>tx.query(`${sql} crm_fake.${t}`)),denied,who+' '+sql+' '+t)
 for(const sql of ["update crm_fake.payment_entries set amount=1","insert into crm_fake.payment_entries select * from crm_fake.payment_entries","update crm_fake.dues set amount=100","select crm_fake.due_paid(null,null)","select crm_fake.own_due(null,null)","update public.memberships set may_collect=true"])await assert.rejects(as(ids[owner],tx=>tx.query(sql)),denied,sql)
 for(const set of ['amount=200',"reference='OTHER'","received_on='2026-01-06'",'actor=gen_random_uuid()','amount=amount'])await assert.rejects(db.query('update crm_fake.payment_entries set '+set+' where id=$1',[entry]),/append_only/,set)
}))
test('a hidden section refuses new dues, and old ones can still be finished',()=>using(async d=>{
 const {w,call,add,pay,row}=d,a=randomUUID(),b=randomUUID(),entry=randomUUID(),back=randomUUID();await add(owner,a);await add(owner,b);const q=await ask(d,a);await show(d,false)
 await refused(d,'a new due',()=>add(owner,randomUUID()),{code:'SC001'});await add(owner,a);await refused(d,'a new request',()=>ask(d,a),stale)
 await pay(owner,a,5000000,'REF1',{entry});await refund(d,owner,back,a,1000);await pay(owner,back,1000,'REF2');assert.equal((await row(back)).state,'paid')
 await undo(d,owner,(await row(back)).entries[0].id);await cancel(d,back,0);await undo(d,owner,entry);await call(owner,'claim_payment($1,$2,true)',[w,a]);await change(d,b,0,'Changed',4000000);await cancel(d,b,1);await cancel(d,a,0)
 assert.deepEqual([(await row(a)).state,(await row(b)).state],['cancelled','cancelled']);assert.ok(q.id);assert.equal((await list(d,'open')).dues.length,0)
}))
test('repeating a call does it once, and the same ID with other values is refused',()=>using(async d=>{
 const {w,call,lead,add,pay,row,rows}=d,due=randomUUID(),entry=randomUUID(),back=randomUUID();await give(d,lead,agent);await right(d,true)
 for(let i=0;i<3;i++)await add(owner,due);assert.equal((await rows()).length,1)
 const notes=async()=>(await d.db.query("select from public.lead_activity where lead_id=$1 and kind='deal'",[lead])).rows.length,said=await notes()
 for(const [name,work] of [['amount',()=>add(owner,due,5000001)],['date',()=>add(owner,due,5000000,far)],['title',()=>add(owner,due,5000000,'2027-01-05','Other')],['person',()=>add(manager,due)]] as const)await refused(d,'due with another '+name,work,stale)
 // A plan is all or nothing: one row that is already there stops the rest.
 await refused(d,'half a plan',()=>call(owner,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify([{id:due,title:'Booking amount',amount:5000000,due_on:'2027-01-05'},{id:randomUUID(),title:'New',amount:100,due_on:far}])]),stale)
 for(let i=0;i<3;i++)await pay(owner,due,2000000,'REF1',{entry});assert.equal((await row(due)).paid,2000000)
 for(const [name,work] of [['amount',()=>pay(owner,due,2000001,'REF1',{entry})],['method',()=>pay(owner,due,2000000,'REF1',{entry,method:'bank'})],['reference',()=>pay(owner,due,2000000,'REF2',{entry})],['day',()=>pay(owner,due,2000000,'REF1',{entry,day:'2026-01-06'})],['person',()=>pay(agent,due,2000000,'REF1',{entry})]] as const)await refused(d,'entry with another '+name,work,stale)
 for(let i=0;i<3;i++)await refund(d,owner,back,due,1000000)
 for(const [name,work] of [['amount',()=>refund(d,owner,back,due,1000001)],['date',()=>refund(d,owner,back,due,1000000,'2099-01-06')]] as const)await refused(d,'refund with another '+name,work,stale)
 await cancel(d,back,0);await refused(d,'a cancelled refund again',()=>refund(d,owner,back,due,1000000),stale);await refused(d,'cancelled twice',()=>cancel(d,back,1),stale)
 for(let i=0;i<3;i++)await undo(d,owner,entry);assert.equal((await row(due)).paid,0);assert.equal((await d.db.query('select from crm_fake.payment_entries')).rows.length,2)
 // The entry that takes something back cannot itself be taken back.
 const taken=(await d.db.query<{id:string}>('select id from crm_fake.payment_entries where undoes=$1',[entry])).rows[0].id;await refused(d,'undo of an undo',()=>undo(d,owner,taken),bad)
 // An old request that arrives late does not bring the payment back.
 await pay(owner,due,2000000,'REF1',{entry});assert.equal((await row(due)).paid,0)
 await refused(d,'an old version',()=>change(d,due,1,'x',100),stale);await change(d,due,0,'New title',4000000);await refused(d,'the same change again',()=>change(d,due,0,'New title',4000000),stale);await refused(d,'the first call after a change',()=>add(owner,due),stale)
 // Paid, refund promised, refund cancelled, taken back, changed.
 assert.equal(await notes(),said+5)
}))
test('missing and impossible values are refused everywhere',()=>using(async d=>{
 const {w,call,lead,thread,add,pay}=d,due=randomUUID(),entry=randomUUID();await add(owner,due);await pay(owner,due,100000,'REF1',{entry});const q=await ask(d,due),day='2026-01-05'
 const full:[string,string[],unknown[]][]=[['add_dues',['uuid','uuid','uuid','jsonb'],[w,lead,null,JSON.stringify([{id:randomUUID(),title:'x',amount:100,due_on:far}])]],['change_due',['uuid','uuid','int','text','bigint','date'],[w,due,0,'x',5000000,far]],['cancel_due',['uuid','uuid','int'],[w,due,0]],
  ['record_payment',['uuid','uuid','uuid','bigint','text','text','date','boolean'],[w,randomUUID(),due,100,'upi','REF9',day,false]],['undo_payment',['uuid','uuid'],[w,entry]],['add_refund',['uuid','uuid','uuid','bigint','date'],[w,randomUUID(),due,100,far]],['ask_payment',['uuid','uuid'],[w,due]],
  ['send_due',['uuid','uuid','uuid','uuid','text'],[w,thread,randomUUID(),q.id,dot]],['claim_payment',['uuid','uuid','boolean'],[w,due,true]],['lead_dues',['uuid','uuid'],[w,lead]],['list_dues',['uuid','text','text','int'],[w,'open',null,0]],['pay_setup',['uuid'],[w]],['save_pay_setup',['uuid','int','text','text','boolean'],[w,0,'x','x1@practice',true]]]
 for(const [name,types,args] of full)for(const i of args.keys())if(args[i]!==null)await refused(d,`${name} without argument ${i+1}`,()=>call(owner,`${name}(${types.map((t,n)=>`$${n+1}::${t}`).join(',')})`,args.map((a,n)=>n===i?null:a)),{code:/^(42501|22023|P0001)$/})
}))
test('odd plans, amounts and dates are refused in a clean way',()=>using(async d=>{
 const {w,call,lead,add,pay}=d,due=randomUUID(),good={id:randomUUID(),title:'x',amount:100,due_on:far};await add(owner,due)
 const plans:unknown[]=[{},'x',7,[],[null],[7],[[]],Array.from({length:25},()=>({...good,id:randomUUID()})),[good,good],[good,{...good,id:randomUUID(),amount:0}]]
 const odd:Record<string,unknown[]>={id:[undefined,null,7,'x','-'.repeat(36)],title:[undefined,null,7,'  ','x'.repeat(81),'a\nb'],amount:[undefined,null,'100',0,99,-100,100.5,1e12+1,1e30],due_on:[undefined,null,20990101,'2027-02-30','2027-13-01','2019-12-31','infinity']}
 for(const [k,list] of Object.entries(odd))for(const v of list)plans.push([{...good,[k]:v}])
 for(const plan of plans)await refused(d,JSON.stringify(plan).slice(0,80),()=>call(owner,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify(plan)]),bad)
 for(const v of [0,-1,99,1000000000001]){await refused(d,'record '+v,()=>pay(owner,due,v,'REF1',{extra:true}),bad);await refused(d,'refund '+v,()=>refund(d,owner,randomUUID(),due,v),bad);await refused(d,'change '+v,()=>change(d,due,0,'x',v),bad)}
 for(const day of [far,'infinity','2019-12-31'])await refused(d,'received on '+day,()=>pay(owner,due,100,'REF1',{day}),bad)
}))
test('one bank reference counts once, until its entry is taken back',()=>using(async d=>{
 const {add,pay,row}=d,a=randomUUID(),b=randomUUID(),entry=randomUUID();await add(owner,a);await add(owner,b);await pay(owner,a,1000000,' ab12 34cd ',{entry})
 for(const ref of ['AB1234CD','a b1234c d'])for(const due of [a,b])await refused(d,ref,()=>pay(owner,due,1000000,ref),used)
 await undo(d,owner,entry);await pay(owner,b,2000000,'ab1234cd');await undo(d,owner,entry);await refused(d,'after an old undo sent again',()=>pay(owner,a,100,'AB1234CD'),used);assert.deepEqual([(await row(a)).paid,(await row(b)).paid],[0,2000000])
}))
test('part, extra and refunded money always stay covered',()=>using(async d=>{
 const {add,pay,row}=d,due=randomUUID(),entry=randomUUID(),back=randomUUID();await add(owner,due);await refused(d,'a refund before any money',()=>refund(d,owner,back,due,100),over)
 await pay(owner,due,4000000,'REF1',{entry});await refused(d,'too much',()=>pay(owner,due,1000100,'REF2'),over);await pay(owner,due,2000000,'REF2',{extra:true});await refused(d,'cancel with money',()=>cancel(d,due,0),money)
 await refused(d,'refund above received',()=>refund(d,owner,back,due,6000100),over);await refund(d,owner,back,due,2000100);await refused(d,'undo below the refund',()=>undo(d,owner,entry),money);await cancel(d,back,0);await undo(d,owner,entry);assert.equal((await row(due)).paid,2000000)
}))
test('only practice UPI IDs are accepted, and a changed ID marks what was sent',()=>using(async d=>{
 const {w,call,thread,add,db}=d,due=randomUUID(),save=(vpa:string,v=0)=>call(owner,"save_pay_setup($1,$2,'Green Park Homes',$3,true)",[w,v,vpa])
 for(const vpa of ['greenpark@okaxis','greenpark','greenpark@practice.in','greenpark@practice@okaxis','greenpark@practice\nx@okaxis',''])await refused(d,vpa,()=>save(vpa),bad)
 await add(owner,due);const old=await ask(d,due),send=(q:string,id=randomUUID())=>call(owner,'send_due($1,$2,$3,$4,$5)',[w,thread,id,q,dot]),mark=async()=>((await d.row(due)) as Row&{old_id:boolean}).old_id
 assert.equal(await send(old.id),'queued');assert.equal(await mark(),false);await save('new.park@practice');assert.equal(await mark(),true);await refused(d,'the old ID',()=>send(old.id),stale)
 const next=await ask(d,due);await change(d,due,0,'x',100);await refused(d,'an outdated amount',()=>send(next.id),stale);const last=await ask(d,due)
 const h=(await db.query<{phone:string,contact:string}>('select phone,contact from crm_fake.threads where id=$1',[thread])).rows[0];await db.query("select crm_fake.ingest($1,$2,$3,'opt_out','STOP',clock_timestamp())",[h.phone,randomUUID(),h.contact]);assert.equal(await send(last.id),'blocked')
}))
test('a claim in the totals is also a claim on the row, and can be cleared',()=>using(async d=>{
 const {w,call,add}=d,due=randomUUID(),claim=(on:boolean)=>call(owner,'claim_payment($1,$2,$3)',[w,due,on]);await add(owner,due);await ask(d,due);await claim(true);await change(d,due,0,'x',4000000);await ask(d,due)
 const {dues,sums}=await list(d,'claimed');assert.equal(dues.filter(x=>x.claimed).length,sums.claimed);await claim(false);assert.equal((await list(d,'claimed')).sums.claimed,0)
}))
test('overdue and received dates follow the time zone of the workspace',()=>using(async d=>{
 const {w,db,add,pay,row}=d,due=randomUUID(),zone=(z:string)=>db.query('update public.tenants set time_zone=$2 where id=$1',[w,z]),today=async()=>(await db.query<{v:string}>('select crm_fake.today($1)::text v',[w])).rows[0].v
 await zone('Pacific/Kiritimati');const ahead=await today();await zone('Pacific/Pago_Pago');await add(owner,due,5000000,await today());assert.equal((await row(due)).state,'pending');await refused(d,'tomorrow here',()=>pay(owner,due,100,'REF1',{day:ahead}),bad)
 await zone('Pacific/Kiritimati');assert.equal((await row(due)).state,'overdue');assert.equal((await list(d,'overdue')).sums.overdue,5000000);await pay(owner,due,100,'REF1',{day:ahead})
}))
test('payments follow the buyer through merge, export, erasure and final deletion',()=>using(async d=>{
 const {w,call,lead,add,pay,db}=d,due=randomUUID(),back=randomUUID(),keep=await another(d);await db.query("update public.leads set phone='+919811112222' where id=any($1)",[[lead,keep]])
 const fill=async()=>{await add(owner,due);await pay(owner,due,2000000,'REF1');await refund(d,owner,back,due,1000);await ask(d,due)};await fill()
 await call(owner,'merge_leads($1,$2,$3)',[w,keep,JSON.stringify({[keep]:await version(d,keep),[lead]:await version(d,lead)})]);assert.equal((await call<Row[]>(owner,'lead_dues($1,$2)',[w,keep])).length,2)
 for(const file of [await call(owner,'export_lead($1,$2)',[w,keep]),await call(owner,'export_workspace($1,null)',[w])])assert.match(JSON.stringify(file),/REF1/)
 await call(owner,'erase_lead($1,$2,$3)',[w,keep,await version(d,keep)]);for(const t of tables.slice(1))assert.equal((await db.query('select from crm_fake.'+t)).rows.length,0,t)
 const next=await another(d,'Next');await call(owner,'add_dues($1,$2,null,$3)',[w,next,JSON.stringify([{id:due,title:'x',amount:5000,due_on:far}])]);await pay(owner,due,5000,'REF1');await refund(d,owner,back,due,1000)
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await refused(d,'recording after closing',()=>pay(owner,back,100,'REF2'),{code:'55000'})
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);assert.equal((await db.query<{id:string}>('select crm_fake.delete_closed() id')).rows[0].id,w);for(const t of tables)assert.equal((await db.query('select from crm_fake.'+t)).rows.length,0,t)
}))

// Reminders. The clock is given, so the hour these run at does not matter. Hours are Indian time.
const day=(n:number)=>addDays(dayIn('Asia/Kolkata'),n),at=(n:number,hour=11)=>`${day(n)}T${String(hour).padStart(2,'0')}:00:00+05:30`
async function reminding(){
 const d=await setup(),{db,call,w,lead}=d,part=(p:string)=>({from:'order',part:p}),t=randomUUID()
 await db.query("update public.leads set phone='+919811112223' where id=$1",[lead]);await call(owner,"record_consent($1,$2,$3,true,'Practice form')",[w,lead,randomUUID()])
 await call(owner,"save_template($1,$2,null,'pay_note','en','utility',$3,$4)",[w,t,'{{amount}} for {{payment}}, {{date}}, to {{upi}}, left {{left}}.',JSON.stringify({amount:'one',payment:'Booking',date:'5 January',upi:'me',left:'one'})]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 const step={id:'t',type:'template',template:t,mapping:{amount:part('amount'),payment:part('payment'),date:part('date'),upi:part('upi'),left:part('left')}}
 const flow=async(status?:string,type='payment')=>{const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Pay '+(status??'any'),JSON.stringify({trigger:{type,status},steps:[step]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id])}
 const remind=async(moment:string)=>(await db.query<{n:number}>('select crm_fake.payment_reminders($1::timestamptz) n',[moment])).rows[0].n
 const sent=async()=>(await db.query<{body:string,state:string}>('select body,state from crm_fake.outbound_intents where run_id is not null order by created_at,id')).rows
 const kinds=async(due:string)=>(await db.query<{kind:string}>('select kind from crm_fake.payment_events where due_id=$1 ',[due])).rows.map(r=>r.kind).sort()
 return {...d,flow,remind,sent,kinds}
}
const reminded=async(work:(d:Awaited<ReturnType<typeof reminding>>)=>Promise<unknown>)=>{const d=await reminding();try{await work(d)}finally{await d.db.close()}}
test('a payment is reminded before, on and after its date, once each and only in the daytime',()=>reminded(async({add,remind,kinds,call,w,row,pay})=>{
 const a=randomUUID(),near=randomUUID(),late=randomUUID(),paid=randomUUID();await add(owner,a,5000000,day(10));await add(owner,near,5000000,day(2));await add(owner,late,5000000,day(-2));await add(owner,paid,5000000,day(10));await pay(owner,paid,5000000,'FULL1')
 assert.equal(await remind(at(2)),1);assert.deepEqual(await kinds(near),['today']);assert.equal(await remind(at(3)),1);for(const hour of [3,8,20,23])assert.equal(await remind(at(7,hour)),0,String(hour))
 assert.equal(await remind(at(7,9)),1);assert.equal(await remind(at(8)),0);assert.equal(await remind(at(10,19)),1);assert.equal(await remind(at(10,19)),0);assert.equal(await remind(at(11)),1);assert.equal(await remind(at(12)),0)
 assert.deepEqual(await kinds(a),['overdue','soon','today']);assert.deepEqual(await kinds(late),[]);assert.deepEqual(await kinds(paid),['received'])
 // A new date starts again. A hidden section or payments turned off stay silent.
 await call(owner,'change_due($1,$2,$3,$4,5000000,$5)',[w,a,(await row(a)).version,'Booking amount',day(40)]);const setupVersion=(await call<{version:number}>(owner,'pay_setup($1)',[w])).version
 await call(owner,"save_pay_setup($1,$2,'Green Park Homes','greenpark@practice',false)",[w,setupVersion]);assert.equal(await remind(at(38)),0)
 await call(owner,"save_pay_setup($1,$2,'Green Park Homes','greenpark@practice',true)",[w,setupVersion+1]);assert.equal(await remind(at(38)),1)
}))
test('a payment written down two days ahead is reminded on its day but not before',()=>reminded(async({add,remind,kinds})=>{
 const near=randomUUID();await add(owner,near,5000000,day(2));assert.equal(await remind(at(0)),0);assert.equal(await remind(at(1)),0);assert.equal(await remind(at(2)),1);assert.deepEqual(await kinds(near),['today'])
}))
test('the reminder names what is left, and recording the money cancels one that waits',()=>reminded(async({db,add,remind,flow,sent,pay})=>{
 await flow('soon');const a=randomUUID();await add(owner,a,5000000,day(10));await pay(owner,a,2000000,'PART1');await remind(at(7));await runAutomations(db)
 const [first]=await sent();assert.equal(first.state,'queued');assert.match(first.body,/^₹30,000 for Booking amount, \d+ \w+ \d{4}, to greenpark@practice, left ₹30,000\.$/)
 await pay(owner,a,3000000,'PART2');assert.deepEqual((await sent()).map(m=>m.state),['cancelled'])
}))
for(const [name,stop] of [['paid',(d:Awaited<ReturnType<typeof reminding>>,a:string)=>d.pay(owner,a,5000000,'ALL1')],['cancelled',(d,a)=>d.call(owner,'cancel_due($1,$2,0)',[d.w,a])],['moved',(d,a)=>d.call(owner,"change_due($1,$2,0,'Booking amount',5000000,$3)",[d.w,a,day(30)])],
 ['claimed',async(d,a)=>{await d.call(owner,'ask_payment($1,$2)',[d.w,a]);await d.call(owner,'claim_payment($1,$2,true)',[d.w,a])}]] as [string,(d:Awaited<ReturnType<typeof reminding>>,a:string)=>Promise<unknown>][])
 test('nothing leaves when the payment is '+name+' before the automation runs',()=>reminded(async d=>{const a=randomUUID();await d.flow('soon');await d.add(owner,a,5000000,day(10));assert.equal(await d.remind(at(7)),1);await stop(d,a);await runAutomations(d.db);assert.deepEqual(await d.sent(),[]);if(name==='claimed'){assert.equal(await d.remind(at(10)),0);await d.call(owner,'claim_payment($1,$2,false)',[d.w,a]);assert.equal(await d.remind(at(10)),1)}}))
test('money recorded sends a thank-you with that amount, and a wrong entry stops it',()=>reminded(async({db,add,flow,sent,pay,call,w,remind})=>{
 await flow('received');const a=randomUUID(),wrong=randomUUID();await add(owner,a,5000000,day(10));await pay(owner,a,2000000,'GOOD1');await pay(owner,a,1000000,'WRONG1',{entry:wrong});await call(owner,'undo_payment($1,$2)',[w,wrong]);await runAutomations(db)
 const all=await sent();assert.equal(all.length,1);assert.match(all[0].body,/^₹20,000 for Booking amount, 5 January 2026, .*left ₹30,000\.$/)
 // A thank-you is still true when a later payment comes. Reminders do not start a "received" automation.
 await pay(owner,a,1000000,'GOOD2');assert.equal((await sent())[0].state,'queued');await remind(at(7));await runAutomations(db);assert.equal((await sent()).length,2)
}))
test('payment words are refused in other automations, and unknown moments too',()=>reminded(async({flow})=>{
 await assert.rejects(flow('someday'),bad);await assert.rejects(flow('booked','visit'),bad);await assert.rejects(flow(undefined,'created'),bad);await flow()
}))
