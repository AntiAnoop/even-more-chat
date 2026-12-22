import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {parseCsv,toCsv} from '../shared/csv.ts'
import {phone,validPhone} from '../shared/crm.ts'

test('CSV handles quotes, line breaks, phone formats and spreadsheet formulas',()=>{
 assert.deepEqual(parseCsv('\uFEFFName,Note\r\n"Rao, Mira","said ""yes""\nlater"\r\n\r\nArjun,'),[['Name','Note'],['Rao, Mira','said "yes"\nlater'],['Arjun','']])
 assert.throws(()=>parseCsv('a,"b'))
 const rows=[['=1+1','+919800000001'],['a,b','-5'],['@cmd','x"y']]
 assert.equal(toCsv(rows),"'=1+1,+919800000001\r\n\"a,b\",-5\r\n'@cmd,\"x\"\"y\"")
 assert.deepEqual(['98000 00001','09800000001','919800000001','+44 7700 900123','12345'].map(phone),['+919800000001','+919800000001','+919800000001','+447700900123','12345'])
 assert.equal(validPhone(phone('12345')),false)
})

test('consent is never invented, STOP wins, and imports and exports stay in scope',async()=>{
 const {db,ids,call,as,workspace:w}=await demoDatabase()
 const {owner,manager,agent,analyst}=people,denied={code:'42501'},invalid={code:'22023'}
 const lead=async(name:string)=>call<string>(owner,'(select id from leads where name=$1)',[name])
 const state=(who:string,id:string)=>call<string|null>(who,'lead_consent($1,$2)',[w,id])
 const consent=(who:string,id:string,given:boolean,request=randomUUID(),proof='Signed enquiry form')=>call(who,'record_consent($1,$2,$3,$4,$5)',[w,id,request,given,proof])
 const number=async(id:string,value:string|null)=>call(owner,`update_lead($1,$2,(select version from leads where id=$2),(select name from leads where id=$2),$3,null,'{}','{}')`,[w,id,value])
 try{
 const mira=await lead('Mira Example'),arjun=await lead('Arjun Example'),kabir=await lead('Kabir Example')
 assert.equal(await state(agent,mira),'unknown');assert.equal(await state(agent,kabir),'stopped')
 // Consent belongs to a number and needs evidence.
 await assert.rejects(consent(agent,mira,true),invalid)
 await number(mira,'+919800000001')
 await assert.rejects(consent(agent,mira,true,randomUUID(),' '),invalid)
 for(const who of [analyst])await assert.rejects(consent(who,mira,true),denied)
 const once=randomUUID()
 await consent(agent,mira,true,once);await consent(agent,mira,true,once)
 await assert.rejects(consent(agent,mira,false,once),invalid)
 assert.equal(await state(agent,mira),'granted')
 // A withdrawal covers every lead with that number. A new number starts as unknown.
 await number(arjun,'+919800000001');assert.equal(await state(agent,arjun),'granted')
 await consent(agent,arjun,false);assert.equal(await state(agent,mira),'withdrawn')
 await number(mira,'+919800000009');assert.equal(await state(agent,mira),'unknown')
 // STOP follows the number too, and staff cannot override it.
 await number(kabir,'+919800000009')
 assert.equal(await state(agent,mira),'stopped')
 await assert.rejects(consent(owner,mira,true),invalid)
 await assert.rejects(db.exec("update public.consent_events set action='granted'"),denied)
 await assert.rejects(call(agent,'consent_state($1,$2)',[w,mira]),denied)
 await assert.rejects(as(ids[owner],tx=>tx.query('select * from consent_events')),denied)

 // Preview writes nothing and explains each row.
 type Result={ready:number,rows:string[]}
 const rows=[{name:'New One',phone:'+919811111111',tags:['Fair']},{name:'Again',phone:'+919811111111'},{name:'Known',phone:'+919800000001'},
   {name:'',phone:null},{name:'Short',phone:'12345'},{name:'Odd',details:{nope:1}},{name:'No phone',phone:null}]
 const run=(who:string,apply:boolean,request:string,items:unknown=rows,assignee:string|null=ids[agent])=>call<Result>(who,'import_leads($1,$2,$3,$4,$5)',[w,request,JSON.stringify(items),assignee,apply])
 const count=()=>call<number>(owner,'(select count(*)::int from leads)')
 const before=await count(),batch=randomUUID()
 const preview=await run(owner,false,batch)
 assert.deepEqual(preview,{ready:2,rows:['ready','repeated','duplicate','bad_name','bad_phone','bad_details','ready']})
 assert.equal(await count(),before)
 assert.deepEqual(await run(owner,true,batch),preview);assert.deepEqual(await run(owner,true,batch),preview)
 assert.equal(await count(),before+2)
 await assert.rejects(run(owner,true,batch,[{name:'Different'}]),invalid)
 for(const who of [manager,agent,analyst])await assert.rejects(run(who,false,randomUUID()),denied)
 await assert.rejects(run(owner,false,randomUUID(),rows,ids[analyst]),denied)
 await assert.rejects(run(owner,false,randomUUID(),Array.from({length:501},()=>({name:'x'}))),invalid)
 assert.equal(await state(agent,await lead('New One')),'unknown')
 assert.equal((await run(owner,false,randomUUID(),rows)).rows[0],'duplicate')

 // Exports follow the same scope as the screens and are recorded for the owner.
 await call(owner,'capture_lead($1,$2,$3,null,null,null)',[w,randomUUID(),'Hidden from agents'])
 const out=(who:string)=>as(ids[who],async tx=>(await tx.query<{name:string}>('select * from export_leads($1,null)',[w])).rows.map(r=>r.name))
 assert.equal((await out(owner)).includes('Hidden from agents'),true)
 assert.equal((await out(agent)).includes('Hidden from agents'),false)
 await assert.rejects(out(analyst),denied)
 assert.equal(await call(owner,"(select count(*)::int from access_history where event like 'leads %ported%')"),3)
 }finally{await db.close()}
})
