import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {dispatchReplies} from '../server/fake-provider.ts'
import {addDays} from '../shared/visit.ts'

const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'}
type Desk={today:string,late:{person:string,minutes:number}[],queue:{visit:string,number:number,called:boolean,before:number}[],waits:{lead:string,person_name:string|null,told_at:string|null}[],free:{visit:string,leads:string[]}[]}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x;await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['people','services','visits'].map(key=>({key,shown:true})))])
 const meera=randomUUID(),rao=randomUUID(),consult=randomUUID();await call(owner,"save_service($1,$2,null,'Consultation',50000,'{\"minutes\":30}')",[w,consult])
 for(const [id,name] of [[meera,'Dr. Meera'],[rao,'Dr. Rao']])await call(owner,"save_person($1,$2,null,$3,'{}',$4,'[]',$5)",[w,id,name,JSON.stringify([1,2,3,4,5,6,7].map(day=>({day,opens:600,closes:1200}))),[consult]])
 const leads=(await db.query<{id:string,thread:string}>('select l.id,t.id thread from public.leads l join crm_fake.threads t on t.lead_id=l.id where l.tenant_id=$1 order by l.name',[w])).rows,today=(await db.query<{d:string}>('select crm_fake.today($1)::text d',[w])).rows[0].d
 const desk=(who=owner,day=today)=>call<Desk>(who,'day_desk($1,$2)',[w,day]),book=async(lead:string,day:string,hour:string,host=meera)=>{const id=randomUUID();await call(owner,"book_appointment($1,$2,$3,$4,$5,$6,false,'')",[w,id,lead,consult,host,day+'T'+hour+':00+05:30']);return id}
 // An appointment of today at any hour: booked for another day, then its time is set by hand.
 let n=0;const now=async(lead:string,host=meera)=>{const id=await book(lead,addDays(today,20+n++),'10:00',host);await db.query("update crm_fake.visits set starts=($2||'T12:00:00+05:30')::timestamptz,ends=($2||'T12:30:00+05:30')::timestamptz where id=$1",[id,today]);return id}
 const arrive=(who:string,id:string,here=true,version=0)=>call(who,'arrive($1,$2,$3,$4)',[w,id,version,here]),body=async(id:string)=>(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[id])).rows[0]?.body
 return {...x,w,meera,rao,consult,leads,today,desk,book,now,arrive,body}
}

test('numbers follow the order of arriving for each doctor, and the customer is told their place',async()=>{const x=await setup(),{db,call,w,leads,now,arrive,desk,meera,rao,today,body}=x;try{
 const a=await now(leads[1].id),b=await now(leads[0].id),c=await now(leads[0].id),other=await now(leads[1].id,rao),later=await x.book(leads[0].id,addDays(today,5),'11:00')
 for(const who of [analyst,stranger])await assert.rejects(arrive(who,a),denied);await assert.rejects(arrive(owner,later),stale);await assert.rejects(arrive(owner,a,true,4),stale)
 for(let i=0;i<2;i++)await arrive(owner,b);await arrive(owner,a);await arrive(owner,c);await arrive(owner,other)
 const rows=async()=>new Map((await desk()).queue.map(q=>[q.visit,[q.number,q.before,q.called]]));assert.deepEqual([...(await rows()).entries()].sort((p,q)=>String(p).localeCompare(String(q))),[[a,[2,1,false]],[b,[1,0,false]],[c,[3,2,false]],[other,[1,0,false]]].sort((p,q)=>String(p).localeCompare(String(q))))
 const tell=(id:string,request:string,about='number',who=owner)=>call<string>(who,'tell_visit($1,$2,$3,$4)',[w,request,id,about]),one=randomUUID();for(let i=0;i<2;i++)assert.equal(await tell(c,one),'queued');assert.equal(await body(one),'Your number with Dr. Meera: 3\n2 people are before you.');assert.equal(await tell(c,one,'late'),'conflict')
 await call(owner,'call_in($1,$2,0)',[w,b]);assert.deepEqual((await rows()).get(a),[2,0,false]);const two=randomUUID();await tell(b,two);assert.equal(await body(two),'Your number with Dr. Meera: 1\nIt is your turn. Please come in.')
 // Somebody who left gives up the place; a cancelled one is not counted.
 await arrive(owner,a,false);assert.equal((await rows()).has(a),false);await assert.rejects(call(owner,'call_in($1,$2,0)',[w,a]),stale);await assert.rejects(tell(a,randomUUID()),stale)
 // Running late: only for today, only for those not called yet.
 const late=(who:string,minutes:number|null,person=meera)=>call(who,'set_late($1,$2,$3)',[w,person,minutes]);for(const who of [analyst,stranger])await assert.rejects(late(who,30),denied);await assert.rejects(late(owner,3),bad);await assert.rejects(late(owner,null),bad);await assert.rejects(late(owner,30,randomUUID()),denied);await assert.rejects(tell(c,randomUUID(),'late'),stale)
 await late(agent,30);assert.deepEqual((await desk()).late,[{person:meera,minutes:30}]);const three=randomUUID();await tell(c,three,'late');assert.equal(await body(three),'Dr. Meera is running about 30 minutes late today.\nYour appointment at 12:00 pm will start around 12:30 pm. Sorry for the wait.');await assert.rejects(tell(b,randomUUID(),'late'),stale);await db.query('update crm_fake.person_late set day=day-1');assert.deepEqual((await desk()).late,[]);await assert.rejects(tell(c,randomUUID(),'late'),stale);await late(owner,0)
 // Moving takes the number away.
 await call(owner,'move_appointment($1,$2,0,$3,$4)',[w,c,rao,addDays(today,6)+'T11:00:00+05:30']);assert.equal((await rows()).has(c),false)
 for(const l of (await db.query<{id:string,version:number}>('select id,version from public.leads where tenant_id=$1 and assigned is not null',[w])).rows)await call(owner,'assign_lead($1,$2,$3,null)',[w,l.id,l.version]);assert.deepEqual((await desk(agent)).queue,[]);await assert.rejects(tell(b,randomUUID(),'number',agent),denied);for(const who of [analyst,stranger])await assert.rejects(desk(who),denied)
}finally{await x.db.close()}})
test('a cancelled time is offered to those who wait for it, and booking ends the wait',async()=>{const x=await setup(),{db,call,w,leads,desk,book,meera,rao,consult,today,body}=x;try{
 const [mira,other]=leads,day=addDays(today,3),id=await book(other.id,day,'11:00'),save=(who:string,person:string|null=meera,first:string|null=today,last:string|null=addDays(today,7),service:string|null=consult,lead=mira.id)=>call(who,"save_wait($1,$2,$3,$4,$5,$6,'After work')",[w,lead,service,person,first,last]),offer=(request:string,who=owner,visit=id,lead=mira.id)=>call<string>(who,'offer_time($1,$2,$3,$4)',[w,request,visit,lead])
 for(const who of [analyst,stranger])await assert.rejects(save(who),denied);for(const [first,last] of [[null,today],[today,null],[addDays(today,2),today],[addDays(today,-5),addDays(today,-1)],[today,addDays(today,500)]] as const)await assert.rejects(save(owner,meera,first,last),bad);await assert.rejects(save(owner,randomUUID()),stale);await assert.rejects(save(owner,meera,today,day,randomUUID()),stale)
 for(let i=0;i<2;i++)await save(owner);assert.equal((await desk()).waits.length,1);assert.deepEqual((await desk(owner,day)).free,[]);await assert.rejects(offer(randomUUID()),stale)
 await call(owner,"end_visit($1,$2,0,'cancelled')",[w,id]);assert.deepEqual((await desk(owner,day)).free,[{visit:id,leads:[mira.id]}])
 // Another doctor, other days: not for them.
 await save(owner,rao);assert.deepEqual((await desk(owner,day)).free,[]);await assert.rejects(offer(randomUUID()),stale);await save(owner,null,addDays(day,1));assert.deepEqual((await desk(owner,day)).free,[]);await save(owner,null,day,day,null);assert.equal((await desk(owner,day)).free.length,1)
 const request=randomUUID();for(let i=0;i<2;i++)assert.equal(await offer(request),'queued');assert.match((await body(request))!,/^A time is free with Dr\. Meera\nConsultation\n.+11:00 am\nReply here if you want it\. It is not booked yet\.$/);assert.ok((await desk()).waits[0].told_at)
 // Somebody else took the time meanwhile.
 const taken=await book(other.id,day,'11:00');assert.deepEqual((await desk(owner,day)).free,[]);await assert.rejects(offer(randomUUID()),stale);await call(owner,"end_visit($1,$2,0,'cancelled')",[w,taken])
 assert.equal((await call<{waiting_for:{note:string}}>(owner,'export_lead($1,$2)',[w,mira.id])).waiting_for.note,'After work');await book(mira.id,addDays(day,9),'11:00');assert.equal((await desk()).waits.length,1,'another day does not end it');await book(mira.id,day,'11:00');assert.equal((await desk()).waits.length,0)
 await save(manager);for(let i=0;i<2;i++)await call(owner,'remove_wait($1,$2)',[w,mira.id]);assert.equal(await call(owner,'lead_wait($1,$2)',[w,mira.id]),null)
 // Taken out with the person, the lead and the workspace.
 await save(owner,meera,today,day,consult,other.id);await dispatchReplies(db);const v=(await db.query<{v:number}>('select version v from public.leads where id=$1',[other.id])).rows[0].v;await call(owner,'erase_lead($1,$2,$3)',[w,other.id,v]);assert.equal((await db.query('select from crm_fake.visit_waits')).rows.length,0)
 await save(owner);await book(mira.id,addDays(day,20),'11:00');await call(owner,'set_late($1,$2,30)',[w,meera]);await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await db.query('select crm_fake.delete_closed()');for(const t of ['visit_waits','visit_queue','person_late']){assert.equal((await db.query('select from crm_fake.'+t)).rows.length,0,t);assert.equal((await db.query<{ok:boolean}>("select has_table_privilege('authenticated',$1,'select') ok",['crm_fake.'+t])).rows[0].ok,false)}
}finally{await x.db.close()}})
