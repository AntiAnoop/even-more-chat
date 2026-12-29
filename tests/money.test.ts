import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'
import {setup} from './dues-setup.ts'

const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'},today=dayIn('Asia/Kolkata')
type Report={received:number,count:number,refunded:number,late:Record<string,number>,soon:Record<string,number>,daily:{day:string,n:number}[],methods:{id:string,n:number}[],people:{name:string,count:number,n:number}[]|null}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}

test('a receipt says what was recorded, once, and never for money that was taken back',()=>using(async({db,call,w,lead,thread,add,pay})=>{
 const due=randomUUID(),entry=randomUUID(),request=randomUUID(),send=(who:string,e:string=entry,r:string=request,to=thread)=>call<string>(who,'send_receipt($1,$2,$3,$4)',[w,to,r,e]),body=async(r:string)=>(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[r])).rows[0].body
 await add(owner,due);await pay(owner,due,2000000,'UTR12345',{entry,day:'2026-03-05'});for(const who of [analyst,stranger])await assert.rejects(send(who),denied);await assert.rejects(call(owner,'send_receipt($1,$2,null,$3)',[w,thread,entry]),bad)
 for(let i=0;i<2;i++)assert.equal(await send(owner),'queued');assert.equal(await body(request),'Payment received: ₹20,000\nFor: Booking amount\nReceived on: 5 March 2026\nPaid by: UPI\nReference: UTR12345\nStill to pay for this: ₹30,000\nThank you. This is a receipt, not a tax invoice.')
 assert.equal((await db.query("select from crm_fake.outbound_intents where body like 'Payment received:%'")).rows.length,1)
 // Cash without a number, and the last part.
 const last=randomUUID(),second=randomUUID();await pay(owner,due,3000000,null,{entry:last,method:'cash'});assert.equal(await send(owner,last,request),'conflict');assert.equal(await send(owner,last,second),'queued');assert.ok(!(await body(second)).includes('Reference'));assert.ok((await body(second)).includes('Still to pay for this: nothing'))
 // The first answer is kept when the same press is sent again after the entry was taken back; a new receipt is refused.
 await call(owner,'undo_payment($1,$2)',[w,last]);assert.equal(await send(owner,last,second),'queued');await assert.rejects(send(owner,last,randomUUID()),stale)
 const undo=(await db.query<{id:string}>('select id from crm_fake.payment_entries where undoes=$1',[last])).rows[0].id;await assert.rejects(send(owner,undo,randomUUID()),stale)
 const other=(await db.query<{id:string}>('select id from crm_fake.threads where tenant_id=$1 and lead_id is distinct from $2 limit 1',[w,lead])).rows[0].id;await assert.rejects(send(owner,entry,randomUUID(),other),stale)
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:false}])]);await assert.rejects(send(owner,entry,randomUUID()))
}))
test('the money report adds up, and agents only see their own leads and no names',()=>using(async({db,call,w,lead,add,pay})=>{
 const report=(who=owner,days=30)=>call<Report>(who,'collection_report($1,$2)',[w,days]),start=await report(),a=randomUUID(),b=randomUUID(),c=randomUUID(),wrong=randomUUID()
 // The manager may see everybody. The agent does not have this lead.
 const boss=(await db.query<{id:string}>('select id from auth.users where email=$1',[manager])).rows[0].id;await call(owner,"set_right($1,$2,'see_all',true)",[w,boss]);await call(owner,'assign_lead($1,$2,$3,null)',[w,lead,(await db.query<{version:number}>('select version from public.leads where id=$1',[lead])).rows[0].version]);const agents=await report(agent);assert.equal(agents.people,null)
 await add(owner,a,5000000,addDays(today,-3));await add(owner,b,1000000,addDays(today,-40),'Old');await add(owner,c,700000,addDays(today,20),'Next')
 await pay(owner,a,2000000,'UTR1001',{day:today});await pay(manager,a,500000,null,{method:'cash',day:addDays(today,-10)});await pay(owner,b,100000,'UTR1002',{day:addDays(today,-60)});await pay(owner,c,300000,'UTR1003',{entry:wrong,day:today});await call(owner,'undo_payment($1,$2)',[w,wrong])
 const r=await report();assert.deepEqual([r.received-start.received,r.count-start.count],[2500000,2]);assert.deepEqual([r.late.week-start.late.week,r.late.older-start.late.older,r.soon.month-start.soon.month],[2500000,900000,700000])
 assert.equal(r.daily.length,30);assert.equal(r.daily.reduce((n,d)=>n+d.n,0),r.received);assert.equal(r.methods.reduce((n,m)=>n+m.n,0),r.received);assert.equal(r.people!.reduce((n,p)=>n+p.n,0),r.received);assert.equal(r.people!.find(p=>p.name===manager)!.n,500000)
 const quarter=await report(owner,90),week=await report(owner,7);assert.equal(week.daily.length,7);assert.equal(week.daily.reduce((n,d)=>n+d.n,0),week.received);assert.equal(quarter.received-r.received>=100000,true)
 // A refund that was sent is shown on its own.
 const refund=randomUUID();await call(owner,'add_refund($1,$2,$3,$4,$5)',[w,refund,a,400000,today]);await pay(owner,refund,400000,'UTR2001',{day:today});const after=await report();assert.deepEqual([after.refunded-r.refunded,after.received],[400000,r.received])
 assert.deepEqual(await report(agent),agents)
 await assert.rejects(report(stranger),denied);await assert.rejects(report(owner,8),bad)
}))
