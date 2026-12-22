import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,operatorDemo,people} from '../server/demo.ts'

type Mine={unread:number,now:string,items:{kind:string,id:string,lead:string|null,text:string,new:boolean}[]}
test('each person is told about their own leads, follow-ups, campaigns and limits only',async()=>{
 const demo=await demoDatabase(),{db,call,workspace:w,ids}=demo,{owner,manager,agent,analyst,operator}=people
 const mine=(who:string)=>call<Mine>(who,'my_notices($1)',[w]),seen=(who:string,upto:string)=>call(who,'see_notices($1,$2)',[w,upto])
 const lead=async(name:string)=>(await db.query<{id:string,version:number}>('select id,version from public.leads where name=$1',[name])).rows[0]
 const give=async(name:string,to:string|null)=>{const l=await lead(name);await call(owner,'assign_lead($1,$2,$3,$4)',[w,l.id,l.version,to&&ids[to]])}
 try{
 await operatorDemo(demo);await db.query('delete from crm_fake.notices');const mira=await lead('Mira Example')
 await give('Mira Example',null);assert.deepEqual((await mine(agent)).items,[])
 await give('Mira Example',agent)
 const got=await mine(agent);assert.deepEqual([got.unread,got.items.map(i=>[i.kind,i.lead,i.text,i.new])],[1,[['assigned',mira.id,'Mira Example',true]]])
 assert.equal((await mine(manager)).unread,0)
 // Reading is up to the moment the list was made.
 await give('Arjun Example',null);await give('Arjun Example',agent);await seen(agent,got.now)
 const later=await mine(agent);assert.deepEqual([later.unread,later.items.map(i=>i.new)],[1,[true,false]])
 await seen(agent,'2099-01-01');await seen(agent,got.now);assert.equal((await mine(agent)).unread,0)
 // A follow-up tells the lead's agent when it is due, not before, and not once it is done.
 const task=randomUUID();await call(owner,"add_task($1,$2,$3,'Call back',now()+interval '1 hour')",[w,mira.id,task]);assert.ok(!(await mine(agent)).items.some(i=>i.kind==='due'))
 await db.query("update public.tasks set due_at=clock_timestamp() where id=$1",[task])
 assert.deepEqual((await mine(agent)).items.filter(i=>i.kind==='due').map(i=>[i.text,i.new]),[['Call back · Mira Example',true]]);assert.ok(!(await mine(owner)).items.some(i=>i.id===task))
 await call(agent,'finish_task($1,$2,0,true)',[w,task]);assert.ok(!(await mine(agent)).items.some(i=>i.kind==='due'))
 // Losing the lead takes its notice along; erasing it removes the record.
 await give('Mira Example',null);assert.ok(!(await mine(agent)).items.some(i=>i.lead===mira.id))
 await call(owner,'erase_lead($1,$2,$3)',[w,mira.id,(await lead('Mira Example')).version]);assert.equal((await db.query('select from crm_fake.notices where ref=$1',[mira.id])).rows.length,0)
 // The answer about a limit reaches the owner who asked.
 const ask=randomUUID();await call(owner,"ask_limit($1,$2,'outbound','Exam season')",[w,ask]);await call(operator,"decide_limit($1,$2,null,'Not now')",[w,ask])
 assert.deepEqual((await mine(owner)).items.map(i=>[i.kind,i.text]),[['limit','declined']])
 assert.deepEqual((await mine(analyst)).items,[]);await assert.rejects(call(owner,'my_notices($1)',[randomUUID()]),{code:'42501'});await assert.rejects(seen(owner,null as unknown as string),{code:'22023'})
 }finally{await db.close()}
})
