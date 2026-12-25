import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {settings,startWorker,troubles} from '../server/worker.ts'
import {demoDatabase,people,showcase,operatorDemo} from '../server/demo.ts'
import {simulatorRound,tidy} from '../server/automation.ts'

const far='postgres://crm_worker.abc:secret-word@db.example.com:5432/postgres'
test('the worker refuses unsafe or unclear settings and never repeats them',()=>{
 const files=(name:string)=>name==='url'?far:'CERT'
 assert.equal(settings({DATABASE_URL_FILE:'url',DATABASE_CA_FILE:'ca'},files).ca,'CERT')
 const bad:[Record<string,string>,RegExp][]=[[{},/missing/],[{DATABASE_URL:'nonsense secret-word'},/not valid/],[{DATABASE_URL:far},/CA_FILE/],
  [{DATABASE_URL:far.replace('crm_worker','postgres'),DATABASE_CA_FILE:'ca'},/never the administrator/],[{DATABASE_URL:far.replace('crm_worker.abc','crm_workers'),DATABASE_CA_FILE:'ca'},/never the administrator/],
  [{DATABASE_URL:far,DATABASE_CA_FILE:'ca',PROVIDER_MODE:'meta'},/practice/],[{DATABASE_URL:far,DATABASE_CA_FILE:'ca',ENABLE_REAL_META:'true'},/practice/],[{DATABASE_URL:far,DATABASE_CA_FILE:'ca',HEALTH_PORT:'x'},/HEALTH_PORT/]]
 for(const [env,message] of bad)assert.throws(()=>settings(env,files),(e:Error)=>message.test(e.message)&&!e.message.includes('secret-word'))
})
test('health names every kind of trouble',()=>{
 const good={waiting:null,failed:0,backup:10,limits:true}
 assert.deepEqual(troubles(good,1,13),[]);assert.deepEqual(troubles(null,1,13),['worker']);assert.deepEqual(troubles(good,61,13),['worker'])
 assert.deepEqual(troubles({waiting:61,failed:2,backup:null,limits:false},1,13),['queue','failed-jobs','limits','backup']);assert.deepEqual(troubles({...good,backup:null},1,0),[])
 assert.deepEqual(troubles({...good,backup:14*3600},1,13),['backup'])
})
test('without a database the worker keeps trying, reports it and stops when asked',async()=>{
 const lines:object[]=[],worker=startWorker({url:'postgres://crm_worker:secret-word@127.0.0.1:1/x',port:0,pause:200,backupHours:0},l=>lines.push(l))
 await new Promise(done=>setTimeout(done,300))
 const at=worker.health.address();assert.ok(at&&typeof at==='object')
 const answer=await fetch(`http://127.0.0.1:${at.port}/healthz`);assert.equal(answer.status,503);assert.equal(await answer.text(),'worker')
 await worker.stop();assert.match(JSON.stringify(lines),/ECONNREFUSED/);assert.doesNotMatch(JSON.stringify(lines),/secret-word/)
})
test('the worker account can do every job, but not touch accounts, operators or the structure',async()=>{
 const demo=await demoDatabase(),{db}=demo;await operatorDemo(demo);await showcase(demo)
 await db.exec("update crm_fake.jobs set queued_at=clock_timestamp() where finished_at is null;update public.tenants set closed_at=clock_timestamp()-interval '31 days' where id<>'"+demo.workspace+"'")
 const before=(await db.query<{n:number}>('select count(*)::int n from public.tenants')).rows[0].n
 await db.exec('set role crm_worker')
 await db.exec('reset role; create schema crm_restore_incomplete; set role crm_worker')
 await assert.rejects(simulatorRound(db),/paused for restore review/)
 await db.exec('reset role; alter schema crm_restore_incomplete rename to crm_restore_hold; set role crm_worker')
 await assert.rejects(simulatorRound(db),/paused for restore review/)
 await assert.rejects(db.exec('drop schema crm_restore_hold'),{code:'42501'})
 await db.exec('reset role; drop schema crm_restore_hold restrict; set role crm_worker')
 for(let i=0;i<4;i++){await simulatorRound(db);await tidy(db)}
 await db.query("select crm_fake.report_service('worker')")
 const state=(await db.query<{v:{worker:number,failed:number,backup:number|null}}>('select crm_fake.service_state() v')).rows[0].v
 assert.ok(state.worker<5);assert.equal(state.failed,0);assert.equal(state.backup,null)
 for(const sql of ['select * from auth.users','select * from crm_fake.operators','insert into crm_fake.operators(user_id) select gen_random_uuid()','select * from public.recovery_codes','create table public.x(a int)','drop table public.leads','alter role crm_worker superuser'])
  await assert.rejects(db.query(sql),/denied|owner|permission/i,sql)
 await db.exec('reset role')
 assert.ok((await db.query<{n:number}>('select count(*)::int n from public.tenants')).rows[0].n<before)
 await db.close()
})

test('the worker account sends a plain reply in a chat without a lead',async()=>{
 const {db,call}=await demoDatabase(),o=people.owner,line=randomUUID()
 const w=await call(o,'create_workspace($1)',['Small shop']) as string
 await db.query('insert into crm_fake.numbers(tenant_id,phone) values($1,$2)',[w,line])
 await db.query("select crm_fake.ingest($1,$2,$3,'text','Hi',now())",[line,randomUUID(),randomUUID()])
 const round=async()=>{await db.exec('set role crm_worker');try{await simulatorRound(db)}finally{await db.exec('reset role')}}
 await round()
 const {chats}=await call(o,"chat_list($1,'open','',50,null,null)",[w]) as {chats:{thread_id:string}[]}
 assert.equal(await call(o,'demo_reply($1,$2,$3,$4)',[w,chats[0].thread_id,randomUUID(),'Hello']),'queued')
 await db.exec('create schema crm_restore_hold')
 await assert.rejects(round(),/paused for restore review/)
 assert.deepEqual((await db.query('select state,attempt from crm_fake.outbound_intents where tenant_id=$1',[w])).rows,[{state:'queued',attempt:null}])
 await db.exec('drop schema crm_restore_hold restrict')
 await round()
 const {items}=await call(o,'demo_thread($1,$2)',[w,chats[0].thread_id]) as {items:{direction:string,state:string}[]}
 assert.equal(items.find(x=>x.direction==='out')?.state,'sent')
 await db.close()
})

// A missing right shows only when that one job runs, so every function is read for calls the worker may not make.
test('every function the worker runs may call what it needs',async()=>{
 const {db}=await demoDatabase()
 const {rows}=await db.query<{name:string,src:string,definer:boolean,ok:boolean,fires:boolean}>(`select n.nspname||'.'||p.proname as name,p.prosrc as src,
   p.prosecdef as definer,p.prorettype='trigger'::regtype as fires,has_function_privilege('crm_worker',p.oid,'execute') as ok
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','crm_fake')`)
 const rules=(await db.query<{src:string}>(`select pg_get_constraintdef(oid) src from pg_constraint where contype='c'
   union all select pg_get_expr(adbin,adrelid) from pg_attrdef`)).rows.map(x=>x.src).join('\n')
 // Only pages call these, through functions with the owner's rights.
 const pages=['crm_fake.require_assigner','crm_fake.chat_rows','crm_fake.unit_row','crm_fake.may_record']
 const missing:string[]=[]
 for(const b of rows.filter(x=>!x.ok)){
  const calls=new RegExp('(^|[^a-z_.])'+b.name.replace('.','\\.')+'\\s*\\(')
  if(calls.test(rules))missing.push('a table rule -> '+b.name)
  for(const a of rows)if((a.ok||a.fires)&&!a.definer&&!pages.includes(a.name)&&calls.test(a.src))missing.push(a.name+' -> '+b.name)
 }
 assert.ok(rows.length>200);assert.deepEqual(missing,[])
 await db.close()
})
