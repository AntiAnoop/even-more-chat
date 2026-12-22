import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {randomUUID} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import {dispatchReplies} from '../server/fake-provider.ts'

test('members reply only within scope, once per request, with access rechecked at dispatch',async()=>{
 const db=new PGlite()
 const users=Array.from({length:6},()=>randomUUID())
 const [owner,agent,manager,analyst,other,outsider]=users
 const [phone,contact,phoneB,contactB]=Array.from({length:4},()=>randomUUID())
 const login=(id:string)=>db.exec(`reset role;set role authenticated;set app.uid='${id}'`)
 const admin=(sql:string)=>db.exec('reset role;'+sql)
 const value=async<T>(sql:string,args:unknown[]=[])=>(await db.query<{v:T}>('select '+sql+' v',args)).rows[0].v
 try{
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('aal',current_setting('app.aal',true))$$;
 create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
 grant usage on schema auth to authenticated;set app.aal='aal2';
 insert into auth.users values ${users.map((id,i)=>`('${id}','a${i}@example.com',now())`).join(',')};`)
 for(const file of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort())
   await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
 await login(owner)
 const w=await value<string>("create_workspace('Test')")
 for(const [i,role,team] of [[1,'agent','north'],[2,'manager','north'],[3,'analyst','north'],[4,'agent','south']] as const){
   const code=await value<string>(`invite_agent('${w}','a${i}@example.com')`)
   await login(users[i]);await value(`join_workspace('${code}')`)
   await login(owner);await value(`set_access('${w}','${users[i]}','${role}','${team}')`)
 }
 const lead=await value<string>(`create_lead('${w}','Enquiry','${agent}')`)
 await login(outsider)
 const wB=await value<string>("create_workspace('Separate tenant')")
 await admin(`insert into crm_fake.numbers(tenant_id,phone) values('${w}','${phone}'),('${wB}','${phoneB}');
 select crm_fake.ingest('${phone}',gen_random_uuid(),'${contact}','text','Synthetic enquiry',now());
 select crm_fake.ingest('${phoneB}',gen_random_uuid(),'${contactB}','text','Other tenant',now());
 select crm_fake.finish(workspace,job,token) from crm_fake.claim_next();
 select crm_fake.finish(workspace,job,token) from crm_fake.claim_next();
 update crm_fake.threads set lead_id='${lead}' where tenant_id='${w}';
 insert into crm_fake.capacity_policy values('outbound',now(),20,5);`)
 const t=await value<string>(`(select id from crm_fake.threads where tenant_id='${w}')`)
 const tB=await value<string>(`(select id from crm_fake.threads where tenant_id='${wB}')`)
 const send=(id:string,body='Hello',workspace=w,thread=t)=>value<string>('demo_reply($1,$2,$3,$4)',[workspace,thread,id,body])
 const read=()=>value<{reply:string,items:{id:string,body:string,direction:string,state:string|null}[]}>('demo_thread($1,$2)',[w,t])
 const state=async(id:string)=>(await read()).items.find(i=>i.id===id)?.state
 const denied={code:'42501'}

 // Reading and sending share one scope. Analysts, other teams and tenants get neither.
 for(const user of [analyst,other,outsider]){
   await login(user)
   await assert.rejects(read(),denied);await assert.rejects(send(randomUUID()),denied)
 }
 await login(owner)
 await assert.rejects(send(randomUUID(),'x',wB,tB),denied)
 await assert.rejects(send(randomUUID(),'x',w,tB),denied)
 await assert.rejects(db.query('select * from crm_fake.outbound_intents'),denied)
 await assert.rejects(value(`crm_fake.queue_reply('${w}','${t}','${randomUUID()}','x')`),denied)
 await db.exec("set app.aal='aal1'")
 await assert.rejects(read(),denied);await assert.rejects(send(randomUUID()),denied)
 await db.exec("set app.aal='aal2'")

 // Same request is one reply. A changed body or another author conflicts.
 const first=randomUUID()
 await login(agent)
 assert.equal(await send(first),'queued');assert.equal(await send(first),'queued')
 assert.equal(await send(first,'Changed'),'conflict')
 await assert.rejects(send(randomUUID(),'   '),{code:'22023'})
 assert.deepEqual((await read()).items.map(i=>[i.direction,i.body,i.state]),[['in','Synthetic enquiry',null],['out','Hello','queued']])
 await login(manager)
 assert.equal(await send(first),'conflict')
 const lost=randomUUID(),timeout=randomUUID(),reject=randomUUID()
 for(const [id,body] of [[lost,'/lost'],[timeout,'/timeout'],[reject,'/reject']])assert.equal(await send(id,body),'queued')
 await admin('')
 assert.deepEqual((await dispatchReplies(db)).outcomes,{sent:1,unknown:2,cancelled:1})
 assert.equal((await dispatchReplies(db)).reconciled,1)
 assert.deepEqual((await dispatchReplies(db)),{reconciled:0,outcomes:{}})
 await login(agent)
 assert.deepEqual(await Promise.all([first,lost,timeout,reject].map(state)),['sent','sent','unknown','cancelled'])
 assert.equal(await send(first),'sent')

 // Access lost after queueing cancels the reply and returns its unit.
 const late=randomUUID()
 assert.equal(await send(late),'queued')
 await login(owner)
 await value(`remove_agent('${w}','${agent}',false)`)
 await login(agent);await assert.rejects(send(late),denied);await assert.rejects(read(),denied)
 await admin('')
 assert.deepEqual((await dispatchReplies(db)).outcomes,{skipped:1})
 await login(owner)
 assert.equal(await state(late),'cancelled')
 assert.deepEqual((await db.query(`select * from demo_usage('${w}')`)).rows,[{resource:'outbound',committed:2,held:1}])

 // Two units remain of five. The third request reserves nothing and stores nothing.
 const extra=[randomUUID(),randomUUID(),randomUUID()]
 assert.deepEqual([await send(extra[0]),await send(extra[1]),await send(extra[2])],['queued','queued','tenant_limit'])
 assert.equal(await state(extra[2]),undefined)

 // An opt-out that is received but not yet processed blocks new and queued replies.
 await admin(`select crm_fake.ingest('${phone}',gen_random_uuid(),'${contact}','opt_out','Stop',now())`)
 await login(owner)
 assert.equal((await read()).reply,'opted_out')
 assert.equal(await send(randomUUID()),'blocked')
 await admin('')
 assert.deepEqual((await dispatchReplies(db)).outcomes,{skipped:2})
 await login(outsider)
 const viewB=()=>value<{reply:string}>('demo_thread($1,$2)',[wB,tB])
 assert.equal((await viewB()).reply,'open')
 await admin(`update crm_fake.threads set last_inbound=now()-interval '25 hours' where id='${tB}'`)
 await login(outsider)
 assert.equal((await viewB()).reply,'window_closed')
 assert.equal(await send(randomUUID(),'x',wB,tB),'blocked')
 }finally{await db.close()}
})
