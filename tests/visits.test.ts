import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

const {owner}=people,taken={code:'VS001'}
test('a visit is booked, moved, sent and ended, and one person is never in two places',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 try{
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
 }finally{await db.close()}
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

test('spring clock changes never create duplicate or nonexistent local slots',async()=>{
 const {db,workspace:w,call,ids}=await demoDatabase()
 try{
   const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w])
   await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
   await db.query("update public.tenants set time_zone='America/New_York' where id=$1",[w])
   await call(owner,'save_visit_setup($1,array[7],60,240,30,2)',[w])
   const lead=(await db.query<{id:string}>("select id from public.leads where name='Mira Example'")).rows[0].id
   const day=(await db.query<{d:string}>("select (current_date+i)::text d from generate_series(1,366) i where extract(month from current_date+i)=3 and extract(day from current_date+i) between 8 and 14 and extract(isodow from current_date+i)=7 order by i limit 1")).rows[0].d
   const slots=await call<string[]>(owner,'visit_slots($1,$2,$3,$4,null)',[w,lead,ids[people.agent],day])
   assert.deepEqual(slots.map(t=>new Date(t).toISOString().slice(11,16)),['06:00','07:00','07:30'])
 }finally{await db.close()}
})

test('reminder is raised once, never for a late booking, and old events keep their own time',async()=>{
 const {db,workspace:w,call,ids}=await demoDatabase()
 try{
   const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w])
   await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
   await call(owner,'save_visit_setup($1,array[1,2,3,4,5,6,7],0,1440,30,4)',[w])
   const lead=(await db.query<{id:string}>("select id from public.leads where name='Mira Example'")).rows[0].id
   const host=ids[people.agent],first=randomUUID(),late=randomUUID()
   for(const [i,id] of [first,late].entries())await call(owner,"book_visit($1,$2,$3,null,'Park',$4,date_trunc('hour',now())+make_interval(hours=>$5),30,'')",[w,id,lead,host,i+2])
   await db.query("update crm_fake.visits set set_at=starts-interval '6 hours' where id=$1",[first])
   const run=async()=>(await db.query<{n:number}>('select crm_fake.visit_reminders() n')).rows[0].n
   assert.equal(await run(),1);assert.equal(await run(),0)
   await call(owner,"move_visit($1,$2,0,$3,date_trunc('hour',now())+interval '2 days',30)",[w,first,host])
   assert.equal(await run(),0)
   const events=await db.query<{visit_id:string,older:boolean}>("select e.visit_id,e.starts<v.starts older from crm_fake.visit_events e join crm_fake.visits v on v.id=e.visit_id where e.kind='soon'")
   assert.deepEqual(events.rows,[{visit_id:first,older:true}])
 }finally{await db.close()}
})

test('visits follow the buyer through merge, export, erasure and closed workspace cleanup',async()=>{
 const {db,call,workspace:w,ids}=await demoDatabase()
 try{
   const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w])
   await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
   const [a,b]=(await db.query<{id:string}>("select id from public.leads where name in ('Mira Example','Arjun Example') order by name")).rows
   const rev=async(id:string)=>(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version
   const book=(lead:string)=>call(owner,"book_visit($1,$2,$3,null,'Green Park',$4,date_trunc('hour',now())+interval '2 days',60,'Private instructions')",[w,randomUUID(),lead,ids[people.agent]])
   await db.query("update public.leads set phone='+919811112222' where id=any($1)",[[a.id,b.id]])
   await book(a.id)
   await call(owner,'merge_leads($1,$2,$3)',[w,b.id,JSON.stringify({[a.id]:await rev(a.id),[b.id]:await rev(b.id)})])
   for(const result of [await call(owner,'lead_visits($1,$2)',[w,b.id]),await call(owner,'export_lead($1,$2)',[w,b.id]),await call(owner,'export_workspace($1,null)',[w])])assert.match(JSON.stringify(result),/Private instructions/)
   await call(owner,'erase_lead($1,$2,$3)',[w,b.id,await rev(b.id)])
   const empty=async()=>{for(const table of ['visits','visit_times','visit_events'])assert.equal((await db.query('select 1 from crm_fake.'+table)).rows.length,0,table)}
   await empty()
   const next=(await db.query<{id:string}>('select id from public.leads limit 1')).rows[0]
   await book(next.id)
   await call(owner,"close_workspace($1,'Demo Academy')",[w])
   await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
   assert.equal((await db.query<{id:string}>('select crm_fake.delete_closed() id')).rows[0].id,w)
   await empty()
 }finally{await db.close()}
})
