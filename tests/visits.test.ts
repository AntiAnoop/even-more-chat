import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

const {owner}=people,taken={code:'VS001'}
test('a visit is booked, moved, sent and ended, and one person is never in two places',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
 const setup=await call<{time_zone:string,minutes:number}>(owner,'visit_setup($1)',[w]);assert.equal(setup.minutes,60)
 const lead=(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 order by name limit 1',[w])).rows[0].id
 const hosts=await call<{id:string,name:string}[]>(owner,'visit_hosts($1,$2)',[w,lead]);assert.ok(hosts.length)
 const day=(await db.query<{d:string}>("select (current_date+3)::text d")).rows[0].d
 const slots=await call<unknown[]>(owner,'visit_slots($1,$2,$3,$4,null)',[w,lead,hosts[0].id,day]);assert.equal(slots.length,15)
 const at=(n:number)=>new Date(slots[n] as string).toISOString(),id=randomUUID(),book=(v:string,n:number)=>call(owner,"book_visit($1,$2,$3,null,'Office',$4,$5,60,'')",[w,v,lead,hosts[0].id,at(n)])
 await book(id,0);await book(id,0);await assert.rejects(book(randomUUID(),1),taken);await book(randomUUID(),2)
 await assert.rejects(call(owner,'move_visit($1,$2,0,$3,$4,60)',[w,id,hosts[0].id,at(1)]),taken)
 await call(owner,'move_visit($1,$2,0,$3,$4,60)',[w,id,hosts[0].id,at(6)])
 const list=await call<{visits:{state:string}[],waiting:unknown[]}>(owner,'list_visits($1,$2,1,false)',[w,day]);assert.equal(list.visits.length,2)
 await call(owner,"end_visit($1,$2,1,'cancelled')",[w,id]);assert.equal((await call<unknown[]>(owner,'lead_visits($1,$2)',[w,lead])).length,2)
 await db.query('select crm_fake.visit_reminders()');await call(owner,'section_use($1)',[w])
})

test('only managers and owners may set valid visiting hours',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
   const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w])
   await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
   const save=(who:string,days:unknown,opens=540,minutes=60)=>call(who,'save_visit_setup($1,$2,$3,1080,$4,2)',[w,days,opens,minutes])
   for(const who of [people.agent,people.analyst])await assert.rejects(save(who,[1,2]),{code:'42501'})
   await save(people.manager,[3,1])
   for(const value of [[],[null],[[1],[2]],[1,1],[0],[8]])await assert.rejects(save(owner,value),{code:'22023'})
   await assert.rejects(save(owner,[1],2147483647),{code:'22023'})
   await assert.rejects(save(owner,[1],540,2147483647),{code:'22023'})
   assert.deepEqual((await call<{days:number[]}>(owner,'visit_setup($1)',[w])).days,[1,3])
 }finally{await db.close()}
})
