import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const no={code:'42501'},bad={code:'22023'},{owner,manager,agent,analyst}=people
async function setup(){
 const d=await demoDatabase(),{db,call,as,ids,workspace:w}=d
 const right=(who:string,item:unknown,allowed:unknown,by=owner)=>call(by,'set_right($1,$2,$3,$4)',[w,ids[who],item,allowed])
 const sees=async(who:string)=>(await as(ids[who],tx=>tx.query<{name:string}>('select name from public.leads order by 1'))).rows.map(r=>r.name.split(' ')[0])
 const chats=async(who:string)=>(await call(who,"chat_list($1,'open','',50,null,null)",[w])) as unknown
 // A lead with a chat that belongs to nobody.
 const mira=(await db.query<{id:string,thread:string}>("select l.id,h.id thread from public.leads l join crm_fake.threads h on h.lead_id=l.id where l.name='Mira Example'")).rows[0]
 await call(owner,'assign_chat($1,$2,(select version from public.leads where id=$3),null)',[w,mira.thread,mira.id])
 return {...d,w,right,sees,chats,mira}
}
test('seeing every lead opens lists, chats and replies, and closes them again at once',async()=>{
 const {db,call,ids,w,right,sees,chats,mira}=await setup()
 try{
 for(const who of [agent,manager]){
  assert.ok(!(await sees(who)).includes('Mira'));await assert.rejects(call(who,'demo_reply($1,$2,$3,$4)',[w,mira.thread,randomUUID(),'Hi']),no)
  const signal=async()=>(await db.query<{r:string}>('select revision r from public.access_signals where user_id=$1',[ids[who]])).rows[0]?.r
  await right(who,'see_all',true);assert.ok((await sees(who)).includes('Mira'));assert.ok(JSON.stringify(await chats(who)).includes('Mira'))
  await call(who,'demo_reply($1,$2,$3,$4)',[w,mira.thread,randomUUID(),'Hello from '+who.split('@')[0]])
  const before=await signal();await right(who,'see_all',false);assert.notEqual(await signal(),before)
  assert.ok(!(await sees(who)).includes('Mira'));assert.ok(!JSON.stringify(await chats(who)).includes('Mira'))
  await assert.rejects(call(who,'demo_reply($1,$2,$3,$4)',[w,mira.thread,randomUUID(),'Hi']),no)
 }
 // An analyst may read, and still has no chats.
 await right(analyst,'see_all',true);assert.ok((await sees(analyst)).includes('Mira'));await assert.rejects(chats(analyst),no);await assert.rejects(call(analyst,'demo_reply($1,$2,$3,$4)',[w,mira.thread,randomUUID(),'Hi']),no)
 }finally{await db.close()}
})
test('a manager who sees every lead can give one to an agent of another team',async()=>{
 const {db,call,ids,w,right,mira}=await setup()
 try{
 await call(owner,"set_access($1,$2,'agent','south')",[w,ids[agent]]);const version=async()=>(await db.query<{v:number}>('select version v from public.leads where id=$1',[mira.id])).rows[0].v
 await assert.rejects(call(manager,'assign_chat($1,$2,$3,$4)',[w,mira.thread,await version(),ids[agent]]),no)
 await right(manager,'see_all',true);await call(manager,'assign_chat($1,$2,$3,$4)',[w,mira.thread,await version(),ids[agent]])
 await call(manager,"capture_lead($1,gen_random_uuid(),'South Example',null,null,$2)",[w,ids[agent]])
 // Taking a lead away from everyone stays with the owner.
 await assert.rejects(call(manager,'assign_chat($1,$2,$3,null)',[w,mira.thread,await version()]),no)
 }finally{await db.close()}
})
test('export and campaigns can be taken away, and running automations stop',async()=>{
 const {db,call,w,right,ids}=await setup()
 try{
 const flow=randomUUID(),graph=JSON.stringify({trigger:{type:'created'},steps:[{id:'a',type:'wait',minutes:1},{id:'b',type:'tag',tag:'late'}]})
 await call(manager,"save_workflow($1,$2,null,'Mine',$3)",[w,flow,graph]);await call(manager,'publish_workflow($1,$2,0)',[w,flow])
 const add=(name:string)=>call(manager,'capture_lead($1,gen_random_uuid(),$2,null,null,$3)',[w,name,ids[agent]]),states=async()=>(await db.query<{s:string}>("select state||coalesce(':'||reason,'') s from crm_fake.runs where workflow_id=$1 order by started_at",[flow])).rows.map(r=>r.s)
 await add('First Example');await runAutomations(db as never);assert.deepEqual(await states(),['waiting'])
 await right(manager,'campaigns',false);await db.query("update crm_fake.runs set run_at=now()-interval '1 minute'");await add('Second Example');await runAutomations(db as never)
 assert.deepEqual(await states(),['stopped:access_changed']);assert.equal((await db.query("select from public.leads where 'late'=any(tags)")).rows.length,0)
 for(const f of ['list_campaigns($1)','list_templates($1)','list_workflows($1)'])await assert.rejects(call(manager,f,[w]),no)
 // The everyday tools stay.
 await call(manager,"save_saved_reply($1,$2,null,'Hours','We open at nine.')",[w,randomUUID()]).catch(e=>assert.notEqual(e.code,'42501'))
 await right(manager,'campaigns',true);await call(manager,'list_campaigns($1)',[w])
 for(const who of [manager,agent]){await call(who,'export_leads($1,null)',[w]);await right(who,'export',false);await assert.rejects(call(who,'export_leads($1,null)',[w]),no)}
 await call(owner,'export_leads($1,null)',[w])
 }finally{await db.close()}
})
test('only the owner sets rights, they are recorded, and a new role or leaving resets them',async()=>{
 const {db,call,w,right,ids}=await setup()
 try{
 for(const who of [manager,agent,analyst]){await assert.rejects(right(who,'see_all',true,who),no);await assert.rejects(call(who,'member_rights($1)',[w]),no)}
 await assert.rejects(right(owner,'see_all',true),no)
 for(const [who,item,on] of [[agent,'campaigns',true],[analyst,'export',true],[analyst,'campaigns',false],[agent,'owner',true],[agent,null,true],[agent,'see_all',null]] as const)await assert.rejects(right(who,item,on),bad)
 await right(manager,'see_all',true);await right(manager,'see_all',true);await right(manager,'export',false)
 const events=(await db.query<{event:string}>("select event from public.access_history where event like 'can%' order by event")).rows.map(r=>r.event);assert.deepEqual(events,['can no longer export leads','can see every lead'])
 const now=async()=>(await call(owner,'member_rights($1)',[w]) as unknown as Record<string,unknown>)[ids[manager]],normal={see_all:false,export:true,campaigns:true,payments:false}
 // A new team keeps them, a new role does not.
 await call(owner,"set_access($1,$2,'manager','south')",[w,ids[manager]]);assert.deepEqual(await now(),{see_all:true,export:false,campaigns:true,payments:false})
 await call(owner,"set_access($1,$2,'agent','south')",[w,ids[manager]]);assert.deepEqual(await now(),normal)
 await right(manager,'see_all',true);await call(owner,'remove_agent($1,$2,false)',[w,ids[manager]]);assert.equal((await db.query('select from public.memberships where sees_all')).rows.length,0)
 }finally{await db.close()}
})
