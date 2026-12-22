import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'

const {owner,manager,agent}=people
test('extra form answers fill the chosen fields and never overwrite the team',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
 const version=(await db.query<{v:number}>('select crm_version v from public.tenants where id=$1',[w])).rows[0].v
 await call(owner,'save_fields($1,$2,$3)',[w,version,JSON.stringify([{label:'Course',kind:'select',options:['BBA','Next year']},{label:'Age',kind:'number'},{label:'City',kind:'text'},{label:'Hostel',kind:'checkbox'}])])
 const field=Object.fromEntries((await db.query<{id:string,label:string}>('select id,label from public.lead_fields where tenant_id=$1',[w])).rows.map(f=>[f.label,f.id]))
 const form=randomUUID(),save=(q:object|null,v:number|null)=>call(owner,'save_ad_form($1,$2,$3,null,true,$4,$5)',[w,form,'Form',v,q&&JSON.stringify(q)])
 for(const bad of [{[randomUUID()]:'x'},{[field.City]:' '},{[field.City]:5},[]])await assert.rejects(save(bad,null),{code:'22023'})
 await save({[field.Course]:'which_course',[field.Age]:'your_age',[field.City]:'city',[field.Hostel]:'hostel'},null)
 const arrive=async(id:string,phone:string,replies:object)=>(await db.query<{v:string}>("select crm_fake.receive_ad_lead($1,$2,$3,'Asha Example',$4,now(),'{}',$5) v",[w,form,id,phone,JSON.stringify(replies)])).rows[0].v
 const lead=async(phone:string)=>(await db.query<{id:string,details:object,version:number}>('select id,details,version from public.leads where phone=$1',[phone])).rows[0]
 const reason=async(id:string)=>(await db.query<{reason:string|null}>('select reason from crm_fake.ad_leads where leadgen=$1',[id])).rows[0].reason
 await arrive('a1','+919811110001',{which_course:'next_year',your_age:'19',city:'Pune',hostel:'Yes',other:'ignored'})
 assert.deepEqual((await lead('+919811110001')).details,{[field.Course]:'Next year',[field.Age]:19,[field.City]:'Pune',[field.Hostel]:true});assert.equal(await reason('a1'),null)
 // The same person again: known values stay, only gaps are filled.
 const known=await lead('+919811110001');await call(owner,"update_lead($1,$2,$3,'Asha Example','+919811110001',null,'{}',$4)",[w,known.id,known.version,JSON.stringify({[field.City]:'Mumbai'})])
 assert.equal(await arrive('a2','+919811110001',{city:'Delhi',your_age:'20'}),'matched');assert.deepEqual((await lead('+919811110001')).details,{[field.City]:'Mumbai',[field.Age]:20})
 // An answer that does not fit is left out and said so.
 await arrive('a3','+919811110003',{your_age:'nineteen',which_course:'PhD',city:'Nashik'});assert.deepEqual((await lead('+919811110003')).details,{[field.City]:'Nashik'});assert.equal(await reason('a3'),'answers_skipped')
 // Leaving the questions out keeps them, and a removed field is dropped.
 const now=(await db.query<{v:number}>('select crm_version v from public.tenants where id=$1',[w])).rows[0].v
 await call(owner,'save_fields($1,$2,$3)',[w,now,JSON.stringify([{id:field.City,label:'City',kind:'text'}])]);await arrive('a4','+919811110004',{your_age:'19',city:'Goa'});assert.deepEqual((await lead('+919811110004')).details,{[field.City]:'Goa'})
 await call(owner,"save_ad_form($1,$2,'New name',null,true,0)",[w,form]);assert.deepEqual((await db.query('select answers from crm_fake.ad_forms')).rows,[{answers:{[field.City]:'city'}}])
 assert.equal(await call(owner,'practice_ad_lead($1,$2,$3)',[w,form,randomUUID()]),'created')
 }finally{await db.close()}
})
test('a chat from an ad becomes one lead with an open chat, without consent',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
 const {rows:[{phone:line}]}=await db.query<{phone:string}>('select phone from crm_fake.numbers')
 const arrive=async(id:string,phone:string)=>(await db.query<{v:string}>("select crm_fake.receive_ad_chat($1,$2,$3,'Isha Example',$4,'Hello',now(),$5) v",[w,line,id,phone,JSON.stringify({ad_id:'7',ad:'Chat with us'})])).rows[0].v
 const id=randomUUID();assert.equal(await arrive(id,'+919811110021'),'created');assert.equal(await arrive(id,'+919811110021'),'exists');await simulatorRound(db)
 const {rows}=await db.query<{id:string,thread:string,source:string}>("select l.id,h.id thread,l.source from public.leads l join crm_fake.threads h on h.lead_id=l.id where l.phone='+919811110021'");assert.equal(rows.length,1);assert.equal(rows[0].source,'WhatsApp ad')
 const open=()=>call<{reply:string,items:unknown[]}>(owner,'demo_thread($1,$2)',[w,rows[0].thread]);assert.deepEqual([(await open()).reply,(await open()).items.length],['open',1])
 assert.equal(await call(owner,'lead_consent($1,$2)',[w,rows[0].id]),'unknown');assert.equal((await call<{form:string,ad:string}[]>(owner,'lead_ads($1,$2)',[w,rows[0].id]))[0].form,'WhatsApp chat')
 // Coming back through another ad uses the same chat.
 assert.equal(await arrive(randomUUID(),'+919811110021'),'matched');await simulatorRound(db);assert.equal((await open()).items.length,2)
 await assert.rejects(call(agent,'demo_thread($1,$2)',[w,rows[0].thread]),{code:'42501'});await assert.rejects(call(manager,'practice_ad_chat($1,$2)',[w,randomUUID()]),{code:'42501'});await assert.rejects(arrive(randomUUID(),'123'))
 const version=(await db.query<{version:number}>('select version from public.leads where id=$1',[rows[0].id])).rows[0].version
 await call(owner,'erase_lead($1,$2,$3)',[w,rows[0].id,version]);assert.equal(await arrive(id,'+919811110021'),'exists')
 assert.doesNotMatch(JSON.stringify([(await db.query('select * from crm_fake.ad_leads')).rows,(await db.query('select * from public.leads')).rows,(await db.query('select body from crm_fake.inbound')).rows.filter(x=>JSON.stringify(x).includes('Isha'))]),/Isha/)
 }finally{await db.close()}
})
