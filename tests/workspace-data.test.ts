import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {tidy} from '../server/automation.ts'
import {dispatchReplies} from '../server/fake-provider.ts'

const {owner,manager,agent}=people
const count=async(db:Awaited<ReturnType<typeof demoDatabase>>['db'],sql:string,args:unknown[]=[])=>(await db.query<{n:number}>('select count(*)::int n from '+sql,args)).rows[0].n
test('old message text is removed on schedule, and nothing newer',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 const save=(who:string,zone:string,days:number)=>call(who,'save_workspace_settings($1,$2,$3)',[w,zone,days])
 const clean=async()=>(await db.query<{n:number}>('select crm_fake.clean_up(500) n')).rows[0].n
 try{
 for(const who of [manager,agent])await assert.rejects(save(who,'Asia/Dubai',30),{code:'42501'})
 await assert.rejects(save(owner,'Mars/Base',90),{code:'22023'});await assert.rejects(save(owner,'Asia/Dubai',7),{code:'23514'})
 assert.equal(await clean(),0)
 const thread=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w])
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,thread,randomUUID(),'Old queued reply'])
 await db.exec("update crm_fake.inbound set received_at=now()-interval '40 days' where body like '%BBA%';update crm_fake.outbound_intents set created_at=now()-interval '40 days'")
 // One message failed for good, and one is still waiting to be processed.
 await db.exec("update crm_fake.inbound set received_at=now()-interval '40 days' where body like '%MBA%' or body like '%documents%';update crm_fake.jobs j set finished_at=null,attempts=case when i.body like '%MBA%' then 5 else 0 end,failed_at=case when i.body like '%MBA%' then now() end from crm_fake.inbound i where i.id=j.inbound_id and (i.body like '%MBA%' or i.body like '%documents%')")
 // 40 days old is inside the default of 90 days.
 assert.equal(await clean(),0);await save(owner,'Asia/Dubai',30)
 // Failed messages are cleared too. A message still being processed and a reply still waiting to go out keep their text.
 assert.equal(await clean(),2);assert.equal(await count(db,"crm_fake.inbound where body='[removed]'"),2);assert.equal(await count(db,"crm_fake.inbound where body like '%documents%'"),1)
 await db.exec("update crm_fake.outbound_intents set state='cancelled'")
 assert.equal(await clean(),1);assert.equal(await clean(),0);assert.equal(await count(db,"crm_fake.outbound_intents where body='[removed]'"),1)
 }finally{await db.close()}
})
test('days and office hours follow the workspace time zone',async()=>{
 const {db,call,workspace:w}=await demoDatabase()
 type Report={zone:string,daily:{day:string,n:number}[]}
 try{
 const lead=await call(owner,"(select id from leads where name='Mira Example')")
 // 20:00 UTC two days ago is already the next day in India, but not in London (winter or summer).
 await db.query("update public.leads set created_at=(date_trunc('day',now() at time zone 'UTC')-interval '2 days'+interval '20 hours') at time zone 'UTC' where id=$1",[lead])
 const day=(await db.query<{d:string}>("select ((now() at time zone 'UTC')::date-2)::text d")).rows[0].d
 const on=async()=>{const r=await call<Report>(owner,'workspace_report($1,7)',[w]);return [r.zone,r.daily.find(x=>x.day.startsWith(day))?.n]}
 assert.deepEqual(await on(),['Asia/Kolkata',0])
 await call(owner,"save_workspace_settings($1,'Europe/London',90)",[w]);assert.deepEqual(await on(),['Europe/London',1])
 }finally{await db.close()}
})
test('closing stops everything, reopening restores the team, and deletion leaves nothing',async()=>{
 const {db,ids,call,workspace:w}=await demoDatabase()
 const close=(who:string,name='Demo Academy')=>call(who,'close_workspace($1,$2)',[w,name])
 const other=async()=>call(owner,"create_workspace('Second School')")
 const add=()=>call(owner,'capture_lead($1,$2,$3,null,null,null)',[w,randomUUID(),'New'])
 const closed={code:'55000'}
 try{
 const second=await other(),kept=await call(owner,'capture_lead($1,$2,$3,null,null,null)',[second,randomUUID(),'Stays'])
 const thread=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w]),mira=await call<string>(owner,"(select id from leads where name='Mira Example')")
 const key=await call<string>(owner,"create_api_key($1,'Form','{leads:write}',30)",[w]);await call(owner,"create_webhook($1,'https://hooks.example.com','{lead.created}')",[w])
 const flow=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,flow,'Flow',JSON.stringify({trigger:{type:'inbound'},steps:[{id:'a',type:'message',text:'Hi'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await call(owner,'record_consent($1,$2,$3,false,$4)',[w,mira,randomUUID(),'Asked by phone'])
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,thread,randomUUID(),'Waiting'])
 // A reply that was never confirmed holds one unit of the limit every workspace shares.
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Arjun Example')",[w]),randomUUID(),'/timeout'])
 await db.query("update crm_fake.outbound_intents set created_at=now()+interval '1 hour' where body='Waiting'")
 assert.equal((await dispatchReplies(db as never,1)).outcomes.unknown,1)
 const shared=async()=>(await db.query<{r:number,c:number}>("select sum(reserved)::int r,sum(committed)::int c from crm_fake.quota_windows where resource='outbound' and tenant_id is null")).rows[0]
 for(const who of [manager,agent])await assert.rejects(close(who),{code:'42501'})
 await assert.rejects(close(owner,'Wrong'),{code:'22023'})
 await close(owner);await close(owner)
 assert.equal(await count(db,"crm_fake.outbound_intents where state='queued'"),0);assert.equal(await count(db,"crm_fake.reservations where state='reserved'"),0)
 await assert.rejects(add(),closed);await assert.rejects(call(owner,'demo_reply($1,$2,$3,$4)',[w,thread,randomUUID(),'Hello']),closed)
 await assert.rejects(call(owner,"create_api_key($1,'Form','{leads:write}',30)",[w]),closed);await assert.rejects(call(owner,"create_webhook($1,'https://hooks.example.com','{lead.created}')",[w]),closed)
 await assert.rejects(call(owner,"invite_agent($1,'new@demo.test')",[w]),closed)
 const version=(await db.query<{version:number}>('select version from public.workflows')).rows[0].version
 await assert.rejects(call(owner,'switch_workflow($1,$2,$3,true)',[w,flow,version]),closed)
 assert.deepEqual(await call(owner,"api_add_lead($1,'x','X',null,null)",[key]),{error:'invalid_key'})
 await assert.rejects(call(agent,'demo_thread($1,$2)',[w,thread]),{code:'42501'})
 // The owner can still export, and a STOP is still recorded. Skipping the first page does not avoid the log.
 const exports=()=>count(db,"public.access_history where event='workspace data exported'")
 assert.equal((await call<unknown[]>(owner,'export_workspace($1,$2)',[w,'00000000-0000-0000-0000-000000000000'])).length,5);assert.equal(await exports(),1)
 const files=await call<{lead:{name:string}}[]>(owner,'export_workspace($1,null)',[w]);assert.equal(files.length,5);assert.ok(JSON.stringify(files).includes('BBA admissions'))
 assert.equal(await exports(),2);await call(owner,'export_workspace($1,$2)',[w,'00000000-0000-0000-0000-000000000000']);assert.equal(await exports(),2)
 await assert.rejects(call(agent,'export_workspace($1,null)',[w]),{code:'42501'})
 await db.query("select crm_fake.ingest(phone,gen_random_uuid(),contact,'opt_out','STOP',now()) from crm_fake.threads where id=$1",[thread]);await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()')
 await call(owner,'reopen_workspace($1)',[w])
 assert.equal((await call<{reply:string}>(agent,'demo_thread($1,$2)',[w,thread])).reply,'opted_out');await add()
 assert.equal(await count(db,'public.workflows where enabled'),0)
 // Deletion waits 30 days, then removes every row, and only this workspace.
 const remove=async()=>(await db.query<{v:string|null}>('select crm_fake.delete_closed() v')).rows[0].v
 await close(owner);assert.equal(await remove(),null)
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
 // Nothing is deleted while a unit is held. The clean-up round counts it as used first, so no shared capacity is lost.
 assert.equal(await remove(),null);assert.deepEqual(await shared(),{r:1,c:0})
 assert.equal((await tidy(db as never)).deleted,w);assert.deepEqual(await shared(),{r:0,c:1});assert.equal(await remove(),null)
 const {rows}=await db.query<{t:string}>("select format('%I.%I',n.nspname,c.relname) t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','crm_fake')")
 const left:string[]=[];for(const {t} of rows)if(await count(db,`${t} x where to_jsonb(x)::text like '%'||$1||'%'`,[w]))left.push(t)
 assert.deepEqual(left,['crm_fake.closed_workspaces'])
 assert.equal(await call(owner,'(select id from leads where tenant_id=$1)',[second]),kept);assert.equal(await count(db,'auth.users where id=$1',[ids[agent]]),1)
 }finally{await db.close()}
})
