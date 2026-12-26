import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {orderParts} from '../shared/marketing.ts'
import {peopleList} from '../shared/person.ts'
import {addDays,freeTimes,timeIn,visitRow} from '../shared/visit.ts'

const {owner,agent,analyst}=people,bad={code:'22023'},denied={code:'42501'},stale={code:'P0001'},taken={code:'VS001'},zone='Asia/Kolkata'
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,show=async(keys:string[],shown=true)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(keys.map(key=>({key,shown})))])
 await show(['people','services','visits']);await call(owner,"save_calendar($1,array[1,2,3,4,5,6,7],600,1080,60,24,'Main clinic')",[w]);await call(owner,"save_map($1,'https://example.com/map')",[w])
 const mira=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id;await db.query("update public.leads set phone='+919811113330' where id=$1",[mira]);await call(owner,"record_consent($1,$2,$3,true,'Practice form')",[w,mira,randomUUID()])
 const consult=randomUUID(),meera=randomUUID(),rao=randomUUID(),day=addDays((await db.query<{d:string}>('select crm_fake.today($1)::text d',[w])).rows[0].d,3),all=[1,2,3,4,5,6,7]
 await call(owner,'save_service($1,$2,null,$3,50000,$4)',[w,consult,'Consultation',JSON.stringify({again_fee:30000,minutes:30,bring:'Old reports'})])
 const person=(id:string,expected:number|null,name:string,hours:[number,number,string?][],away:unknown[]=[],does=[consult])=>call(owner,"save_person($1,$2,$3,$4,'{}',$5,$6,$7)",[w,id,expected,name,JSON.stringify(all.flatMap(day=>hours.map(([opens,closes,place])=>({day,opens,closes,place:place??null})))),JSON.stringify(away),does])
 await person(meera,null,'Dr. Meera',[[600,660],[1020,1080,'City branch']]);await person(rao,null,'Dr. Rao',[[600,660]])
 const free=async(who:string|null=null,moving:string|null=null,on=day)=>freeTimes.parse(await call(agent,'free_appointments($1,$2,$3,$4,$5,$6)',[w,mira,consult,who,on,moving])),at=(t:{at:string}[])=>t.map(x=>timeIn(zone,x.at).toLowerCase())
 const book=(id:string,who:string,starts:string,again=false,service:string|null=consult,by=owner)=>call(by,"book_appointment($1,$2,$3,$4,$5,$6,$7,'')",[w,id,mira,service,who,starts,again])
 const move=(id:string,expected:number,who:string,starts:string)=>call(owner,'move_appointment($1,$2,$3,$4,$5)',[w,id,expected,who,starts]),row=async(id:string)=>visitRow.array().parse(await call(owner,'lead_visits($1,$2)',[w,mira])).find(v=>v.id===id)!
 return {...d,w,show,mira,consult,meera,rao,day,person,free,at,book,move,row}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('free times follow the timings, and nobody is booked twice',()=>using(async({free,at,book,move,row,meera,rao,consult,call,w})=>{
 assert.deepEqual(at(await free(meera)),['10:00 am','10:30 am','5:00 pm','5:30 pm']);assert.deepEqual((await free(meera)).map(t=>t.place),['Main clinic','Main clinic','City branch','City branch'])
 const [ten,half,five]=await free(meera),id=randomUUID();await book(id,meera,ten.at,true);await book(id,meera,ten.at,true)
 const v=await row(id);assert.deepEqual([v.kind,v.host_name,v.host_active,v.service,v.fee,v.again,v.place,v.map],['appointment','Dr. Meera',true,'Consultation',30000,true,'Main clinic','https://example.com/map'])
 assert.deepEqual(at(await free(meera)),['10:30 am','5:00 pm','5:30 pm']);await assert.rejects(book(randomUUID(),meera,ten.at),taken)
 // Whoever is free takes it. When both are taken, nobody is offered.
 assert.equal((await free()).find(t=>t.at===ten.at)!.host,rao);await book(randomUUID(),rao,ten.at);assert.ok(!(await free()).some(t=>t.at===ten.at))
 // Moving opens the old time again. Its own time counts as free.
 assert.ok((await free(meera,id)).some(t=>t.at===ten.at));await move(id,0,meera,five.at);assert.equal((await row(id)).place,'City branch');assert.ok((await free(meera)).some(t=>t.at===ten.at))
 await assert.rejects(move(id,0,meera,half.at),stale);await assert.rejects(move(id,1,rao,ten.at),taken);await assert.rejects(call(owner,'move_visit($1,$2,1,$3,$4,30)',[w,id,meera,half.at]),bad)
 await call(owner,"end_visit($1,$2,1,'cancelled')",[w,id]);assert.equal((await free(meera)).length,4);void consult
}))
test('times outside the timings, on leave or by strangers are refused',()=>using(async({free,book,person,meera,rao,day,call,w,db,mira,show})=>{
 const [ten]=await free(meera),later=(minutes:number)=>new Date(Date.parse(ten.at)+minutes*6e4).toISOString()
 for(const minutes of [15,60,-1440*9])await assert.rejects(book(randomUUID(),meera,later(minutes)),taken);await assert.rejects(book(randomUUID(),randomUUID(),ten.at),stale);await assert.rejects(book(randomUUID(),meera,ten.at,false,randomUUID()),stale)
 for(const who of [analyst,applicants.sunrise])await assert.rejects(book(randomUUID(),meera,ten.at,false,undefined,who),denied);await assert.rejects(call(analyst,'free_appointments($1,$2,null,null,$3,null)',[w,mira,day]),denied);await assert.rejects(call(agent,"save_map($1,null)",[w]),denied);await assert.rejects(call(owner,"save_map($1,'http://x')",[w]),bad)
 const id=randomUUID();await book(id,meera,ten.at);const list=async()=>peopleList.parse(await call(owner,'list_people($1)',[w])).people.map(p=>[p.name,p.clashes]);assert.deepEqual(await list(),[['Dr. Meera',0],['Dr. Rao',0]])
 // Leave does not cancel anything by itself, but the team is told, and nobody new is booked.
 await person(meera,0,'Dr. Meera',[[600,660]],[{first:day,last:day}]);assert.deepEqual(await list(),[['Dr. Meera',1],['Dr. Rao',0]]);assert.equal((await free(meera)).length,0);await assert.rejects(book(randomUUID(),meera,later(30)),taken)
 await assert.rejects(call(owner,'remove_person($1,$2,1)',[w,meera]),{code:'VS002'});await call(owner,'remove_person($1,$2,0)',[w,rao])
 await call(owner,"end_visit($1,$2,0,'cancelled')",[w,id]);await call(owner,'remove_person($1,$2,1)',[w,meera]);assert.equal((await db.query<{n:string}>('select with_name n from crm_fake.visits where id=$1',[id])).rows[0].n,'Dr. Meera')
 await show(['visits'],false);await assert.rejects(book(randomUUID(),meera,ten.at),stale)
}))
test('the details go out in the chat, and a reminder only for an appointment that still stands',()=>using(async({db,call,w,free,book,move,meera,mira})=>{
 const [ten,half]=await free(meera),id=randomUUID();await book(id,meera,ten.at);const thread=(await db.query<{id:string}>('select id from crm_fake.threads where tenant_id=$1 and lead_id=$2',[w,mira])).rows[0].id,request=randomUUID(),send=()=>call(agent,'send_visit($1,$2,$3,$4)',[w,thread,request,id]);await send();await send()
 const said=(await db.query<{body:string}>("select body from crm_fake.outbound_intents where body like 'Your appointment%'")).rows;assert.equal(said.length,1);assert.match(said[0].body,/^Your appointment with Dr\. Meera\nConsultation\n\w+, \d+ \w+, 10:00 am\nMain clinic\nhttps:\/\/example\.com\/map\nFee: ₹500\nPlease bring: Old reports\nReply here/)
 const flow=async(status:string,meeting:string)=>{const f=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,f,status+meeting,JSON.stringify({trigger:{type:'visit',status,meeting},steps:[{id:'a',type:'message',text:'About '+status}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,f]);return f}
 const mine=await flow('moved','appointment'),other=await flow('moved','visit');await move(id,0,meera,half.at);await runAutomations(db as never)
 const runs=(await db.query<{workflow_id:string}>('select workflow_id from crm_fake.runs where tenant_id=$1',[w])).rows.map(r=>r.workflow_id);assert.ok(runs.includes(mine));assert.ok(!runs.includes(other))
}))
test('a customer is reminded on the chosen day, once, unless they already have a newer appointment',()=>using(async({db,call,w,free,book,meera,rao,row,mira})=>{
 const [ten]=await free(meera),id=randomUUID();await book(id,meera,ten.at);const back=(expected:number,after:number|null,by=owner,visit=id)=>call(by,'come_back($1,$2,$3,$4)',[w,visit,expected,after])
 await assert.rejects(back(0,30),bad);await db.query("update crm_fake.visits set starts=starts-interval '10 days',ends=ends-interval '10 days' where id=$1",[id]);await call(owner,"end_visit($1,$2,0,'done')",[w,id])
 for(const after of [0,-1,731,3])await assert.rejects(back(1,after),bad);await assert.rejects(back(0,30),stale);for(const who of [analyst,applicants.sunrise])await assert.rejects(back(1,30,who),denied)
 await back(1,30);const v=await row(id),day=v.back_on!;assert.equal(day,addDays(new Intl.DateTimeFormat('en-CA',{timeZone:zone}).format(new Date(v.starts)),30));await back(2,30);assert.equal((await row(id)).version,2)
 const remind=async(moment:string)=>(await db.query<{n:number}>('select crm_fake.comeback_reminders($1) n',[moment])).rows[0].n,noon=(d:string)=>d+'T12:00:00+05:30',f=randomUUID()
 const invalid=(trigger:object)=>assert.rejects(call(owner,"save_workflow($1,$2,null,'Back',$3)",[w,randomUUID(),JSON.stringify({trigger,steps:[{id:'a',type:'message',text:'x'}]})]),bad);await invalid({type:'visit',status:'back'});await invalid({type:'visit',status:'back',meeting:'call'})
 const t=randomUUID();await call(owner,"save_template($1,$2,null,'follow_up_visit','en','utility','Hello {{name}}, please see {{doctor}} again on {{date}}.',$3)",[w,t,JSON.stringify({name:'Sana',doctor:'Dr. Rao',date:'5 January'})]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 const from=(part:string)=>({from:'order',part});await call(owner,"save_workflow($1,$2,null,'Back',$3)",[w,f,JSON.stringify({trigger:{type:'visit',status:'back',meeting:'appointment'},steps:[{id:'a',type:'template',template:t,mapping:{name:{from:'name'},doctor:from('with'),date:from('back')}}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,f])
 assert.equal(await remind(noon(addDays(day,-1))),0);assert.equal(await remind(day+'T08:30:00+05:30'),0);assert.equal(await remind(day+'T20:30:00+05:30'),0)
 // A newer appointment with the same person makes it unnecessary, with another person it does not. Cancelling it brings the reminder back.
 const next=randomUUID();await book(next,meera,ten.at);assert.equal(await remind(noon(day)),0);await call(owner,"end_visit($1,$2,0,'cancelled')",[w,next]);await book(randomUUID(),rao,ten.at)
 assert.equal(await remind(noon(addDays(day,2))),1);assert.equal(await remind(noon(day)),0);await runAutomations(db as never)
 const sent=(await db.query<{body:string}>("select body from crm_fake.outbound_intents where body like '%please see%'")).rows.map(r=>r.body);assert.equal(sent.length,1);assert.match(sent[0],/please see Dr\. Meera again on \w+, \d+ \w+\./)
 // Booked between the reminder and the message: nothing leaves. Too late: nothing starts.
 await back(2,40);assert.equal(await remind(noon(addDays(day,17))),0);assert.equal(await remind(noon(addDays(day,10))),1);const [half]=await free(meera);await book(randomUUID(),meera,half.at);await runAutomations(db as never)
 assert.equal((await db.query("select 1 from crm_fake.outbound_intents where body like '%please see%'")).rows.length,1);assert.deepEqual((await db.query<{reason:string}>("select reason from crm_fake.runs where workflow_id=$1 and reason is not null",[f])).rows,[{reason:'visit_changed'}]);await back(3,null);assert.equal((await row(id)).back_on,null);void mira
}))
test('an automatic message can use every detail of an appointment',()=>using(async({db,call,w,free,book,meera})=>{
 const parts=orderParts.visit.map(([part])=>part).filter(p=>p!=='address'&&p!=='back'),t=randomUUID(),f=randomUUID();await call(owner,"save_template($1,$2,null,'all_parts','en','utility',$3,$4)",[w,t,'All: '+parts.map(p=>`{{${p}}}`).join(' | ')+'.',JSON.stringify(Object.fromEntries(parts.map(p=>[p,'x'])))]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 await call(owner,"save_workflow($1,$2,null,'All',$3)",[w,f,JSON.stringify({trigger:{type:'visit',status:'booked',meeting:'appointment'},steps:[{id:'a',type:'template',template:t,mapping:Object.fromEntries(parts.map(part=>[part,{from:'order',part}]))}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,f])
 const [ten]=await free(meera);await book(randomUUID(),meera,ten.at);await runAutomations(db as never)
 const [{body}]=(await db.query<{body:string}>("select body from crm_fake.outbound_intents where body like 'All: %'")).rows;for(const x of ['10:00 am','Main clinic','https://example.com/map','Dr. Meera','Consultation','₹500','Old reports'])assert.ok(body.includes(x),x+' in '+body)
}))
