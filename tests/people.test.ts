import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {clash,hoursOf,peopleList,serviceList,timingsOf} from '../shared/person.ts'

const {owner,manager,agent,analyst}=people,bad={code:'22023'},denied={code:'42501'},stale={code:'P0001'},hidden={code:'SC001'}
async function setup(){
 const d=await demoDatabase(),{call,workspace:w}=d,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'people',shown},{key:'services',shown}])]);await show(true)
 const person=(id:string,expected:number|null,name:string,more:{facts?:unknown,hours?:unknown,away?:unknown,does?:string[]}={},who=owner)=>call(who,'save_person($1,$2,$3,$4,$5,$6,$7,$8)',[w,id,expected,name,JSON.stringify(more.facts??{}),JSON.stringify(more.hours??[]),JSON.stringify(more.away??[]),more.does??[]])
 const service=(id:string,expected:number|null,name:string,fee:number|null,facts:unknown={},who=owner)=>call(who,'save_service($1,$2,$3,$4,$5,$6)',[w,id,expected,name,fee,JSON.stringify(facts)])
 return {...d,w,show,person,service,list:async(who=owner)=>peopleList.parse(await call(who,'list_people($1)',[w])),services:async(who=owner)=>serviceList.parse(await call(who,'list_services($1)',[w]))}
}
test('a person has timings in two places, leave and services',async()=>{
 const {db,person,service,list,services,call,w}=await setup()
 try{
 const visit=randomUUID(),meera=randomUUID(),hours=[{day:3,opens:1020,closes:1200,place:'City branch'},{day:1,opens:600,closes:780},{day:3,opens:600,closes:780}],more={facts:{skill:' Child specialist ',languages:'Hindi',about:''},hours,away:[{first:'2099-01-05',last:'2099-01-07'}],does:[visit]}
 await service(visit,null,'Consultation',50000,{again_fee:30000,minutes:15,bring:'Old reports'});await person(meera,null,'Dr. Meera Shah',more)
 // Sent again after a lost answer: still one.
 await person(meera,null,'Dr. Meera Shah',more);await assert.rejects(person(meera,null,'Someone else',more),bad)
 let {people:[one]}=await list(agent);assert.deepEqual(one.details,{skill:'Child specialist',languages:'Hindi'});assert.deepEqual(one.hours.map(h=>[h.day,h.opens]),[[1,600],[3,600],[3,1020]]);assert.equal(one.hours[2].place,'City branch');assert.deepEqual(one.services,[visit])
 assert.deepEqual((await services(agent)).map(s=>[s.name,s.fee,s.details.again_fee,s.details.minutes,s.people]),[['Consultation',50000,30000,15,['Dr. Meera Shah']]])
 await assert.rejects(person(meera,4,'Dr. Meera Shah'),stale);await assert.rejects(person(randomUUID(),null,'dr. meera shah'),{code:'23505'});await assert.rejects(person(meera,0,'Dr. Meera Shah',{does:[randomUUID()]}),stale)
 // A deleted service leaves the person, and a deleted person leaves the service.
 await call(owner,'remove_item($1,$2,0)',[w,visit]);one=(await list()).people[0];assert.deepEqual(one.services,[]);await assert.rejects(call(owner,'remove_person($1,$2,5)',[w,meera]),stale);await call(manager,'remove_person($1,$2,0)',[w,meera]);assert.equal((await list()).people.length,0)
 assert.deepEqual((await db.query<{event:string}>("select event from public.access_history where event in ('service removed','person removed') order by event")).rows.map(r=>r.event),['person removed','service removed'])
 }finally{await db.close()}
})
test('wrong timings, leave and fees are refused, and so are other roles',async()=>{
 const {db,person,service,list,services,call,w,show}=await setup()
 try{
 const t=(o:object)=>({day:1,opens:600,closes:660,...o})
 for(const hours of [[t({day:8})],[t({opens:605})],[t({closes:600})],[t({closes:1455})],[t({}),t({opens:645,closes:720})],[t({place:'a\nb'})],{},['x']])await assert.rejects(person(randomUUID(),null,'A',{hours}),bad)
 for(const away of [[{first:'2099-02-30',last:'2099-03-01'}],[{first:'2099-01-05',last:'2099-01-04'}],[{first:'2099-01-05'}]])await assert.rejects(person(randomUUID(),null,'A',{away}),bad)
 for(const facts of [{minutes:20},{again_fee:-1},{again_fee:1.5},{again_fee:'5'},{again_fee:9e12}])await assert.rejects(service(randomUUID(),null,'A',null,facts),bad)
 await assert.rejects(service(randomUUID(),null,' ',null),bad);await assert.rejects(service(randomUUID(),null,'A',-1),bad)
 // One timing may end when the next begins.
 await person(randomUUID(),null,'A',{hours:[t({}),t({opens:660,closes:720})]});for(const who of [agent,analyst,applicants.sunrise]){await assert.rejects(person(randomUUID(),null,'B',{},who),denied);await assert.rejects(service(randomUUID(),null,'B',null,{},who),denied)}
 await assert.rejects(list(analyst),denied);await assert.rejects(services(applicants.sunrise),denied)
 await show(false);await assert.rejects(person(randomUUID(),null,'C'),hidden);await assert.rejects(service(randomUUID(),null,'C',null),hidden);assert.equal((await call<{people:number}>(owner,'section_use($1)',[w])).people,1)
 }finally{await db.close()}
})
test('a service is sent once, in an open chat',async()=>{
 const {db,service,person,call,w,show}=await setup()
 try{
 const id=randomUUID(),request=randomUUID(),thread=(await db.query<{id:string}>("select c.id from crm_fake.threads c join public.leads l on l.tenant_id=c.tenant_id and l.id=c.lead_id where c.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0].id,send=(r=request)=>call<string>(agent,'send_service($1,$2,$3,$4)',[w,thread,r,id])
 await service(id,null,'Consultation',50000,{again_fee:30000,minutes:15,bring:'Old reports'});await person(randomUUID(),null,'Dr. Meera Shah',{facts:{skill:'Child specialist'},does:[id]})
 await send();await send();const sent=(await db.query<{body:string}>("select body from crm_fake.outbound_intents where body like 'Consultation%'")).rows
 assert.deepEqual(sent.map(r=>r.body),['Consultation\nFee: ₹500\nFollow-up fee: ₹300\nTakes about 15 minutes\nWith: Dr. Meera Shah, Child specialist\nPlease bring: Old reports'])
 await show(false);await assert.rejects(send(randomUUID()),stale)
 }finally{await db.close()}
})
test('the same timing on several days is one line',()=>{
 const hours=[1,2].flatMap(day=>[{day,opens:600,closes:780},{day,opens:1020,closes:1200,place:'City'}]),all=timingsOf(hours)
 assert.deepEqual(all.map(t=>[t.days,t.place]),[[[1,2],''],[[1,2],'City']]);assert.deepEqual(timingsOf(hoursOf(all)),all)
 assert.ok(clash(all,{days:[2,5],opens:765,closes:800,place:''}));assert.ok(!clash(all,{days:[2],opens:780,closes:1020,place:''}));assert.ok(!clash(all,{days:[5],opens:600,closes:780,place:''}))
})
